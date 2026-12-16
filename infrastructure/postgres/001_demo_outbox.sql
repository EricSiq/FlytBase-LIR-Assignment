-- Isolated demo prototype. This schema is not connected to incident-service yet.
BEGIN;
CREATE TABLE IF NOT EXISTS demo_incidents (
  incident_id text PRIMARY KEY,
  next_seq bigint NOT NULL DEFAULT 0 CHECK (next_seq >= 0)
);
CREATE TABLE IF NOT EXISTS demo_events (
  incident_id text NOT NULL REFERENCES demo_incidents(incident_id),
  incident_seq bigint NOT NULL CHECK (incident_seq > 0),
  event_id text NOT NULL,
  event_type text NOT NULL,
  metadata jsonb NOT NULL,
  PRIMARY KEY (incident_id, incident_seq),
  UNIQUE (incident_id, event_id)
);
CREATE TABLE IF NOT EXISTS demo_outbox (
  incident_id text NOT NULL,
  incident_seq bigint NOT NULL,
  event_id text NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  PRIMARY KEY (incident_id, incident_seq),
  FOREIGN KEY (incident_id, incident_seq) REFERENCES demo_events(incident_id, incident_seq)
);
CREATE TABLE IF NOT EXISTS demo_processed_events (
  consumer_id text NOT NULL,
  incident_id text NOT NULL,
  incident_seq bigint NOT NULL,
  PRIMARY KEY (consumer_id, incident_id, incident_seq),
  FOREIGN KEY (incident_id, incident_seq) REFERENCES demo_events(incident_id, incident_seq)
);
CREATE TABLE IF NOT EXISTS demo_delivery_queue (
  incident_id text NOT NULL,
  incident_seq bigint NOT NULL,
  payload jsonb NOT NULL,
  PRIMARY KEY (incident_id, incident_seq),
  FOREIGN KEY (incident_id, incident_seq) REFERENCES demo_outbox(incident_id, incident_seq)
);

-- Per-incident row lock serializes sequence allocation through commit/rollback.
-- Metadata is deliberately allowlisted to avoid leaking tokens and raw content.
CREATE OR REPLACE FUNCTION demo_append_event(p_incident text, p_event text, p_type text, p_metadata jsonb)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE allocated bigint; existing demo_events%ROWTYPE;
BEGIN
  IF p_incident IS NULL OR p_event IS NULL OR p_type IS NULL OR p_incident !~ '^[A-Za-z0-9._-]{1,64}$' OR p_event !~ '^[A-Za-z0-9._-]{1,64}$' OR p_type NOT IN ('marker_added', 'message_added', 'finding_recorded', 'review_recorded') OR jsonb_typeof(p_metadata) IS DISTINCT FROM 'object' OR p_metadata - ARRAY['sourceType', 'evidenceRef'] <> '{}'::jsonb OR (p_metadata ? 'sourceType' AND (jsonb_typeof(p_metadata->'sourceType') <> 'string' OR p_metadata->>'sourceType' NOT IN ('synthetic', 'recorded', 'live'))) OR (p_metadata ? 'evidenceRef' AND (jsonb_typeof(p_metadata->'evidenceRef') <> 'string' OR p_metadata->>'evidenceRef' !~ '^[A-Za-z0-9._-]{1,64}$')) OR octet_length(p_metadata::text) > 2048 THEN
    RAISE EXCEPTION 'invalid-demo-event';
  END IF;
  SELECT next_seq INTO allocated FROM demo_incidents WHERE incident_id = p_incident FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'incident-not-found'; END IF;
  SELECT * INTO existing FROM demo_events WHERE incident_id = p_incident AND event_id = p_event;
  IF FOUND THEN
    IF existing.event_type <> p_type OR existing.metadata <> p_metadata THEN RAISE EXCEPTION 'event-id-conflict'; END IF;
    RETURN existing.incident_seq;
  END IF;
  UPDATE demo_incidents SET next_seq = next_seq + 1 WHERE incident_id = p_incident RETURNING next_seq INTO allocated;
  INSERT INTO demo_events VALUES (p_incident, allocated, p_event, p_type, p_metadata);
  INSERT INTO demo_outbox VALUES (p_incident, allocated, p_event, p_type, jsonb_build_object('schemaVersion', 1, 'incidentId', p_incident, 'incidentSeq', allocated, 'eventId', p_event, 'eventType', p_type, 'metadata', p_metadata));
  RETURN allocated;
END $$;

-- Local durable relay prototype, not Kafka or a substitute for broker recovery tests.
-- The incident advisory lock keeps concurrent relay calls ordered per incident.
CREATE OR REPLACE FUNCTION demo_relay_one(p_incident text)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE item demo_outbox%ROWTYPE;
BEGIN
  IF p_incident IS NULL OR p_incident !~ '^[A-Za-z0-9._-]{1,64}$' THEN RAISE EXCEPTION 'invalid-incident'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_incident, 0));
  SELECT o.* INTO item FROM demo_outbox o
    WHERE o.incident_id = p_incident
      AND NOT EXISTS (SELECT 1 FROM demo_delivery_queue q WHERE q.incident_id = o.incident_id AND q.incident_seq = o.incident_seq)
    ORDER BY o.incident_seq LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO demo_delivery_queue VALUES (item.incident_id, item.incident_seq, item.payload);
  RETURN item.incident_seq;
END $$;

-- The caller's durable side effect must be in the same transaction as this claim.
CREATE OR REPLACE FUNCTION demo_claim_event(p_consumer text, p_incident text, p_seq bigint)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE inserted integer;
BEGIN
  IF p_consumer IS NULL OR p_consumer !~ '^[A-Za-z0-9._-]{1,64}$' THEN RAISE EXCEPTION 'invalid-consumer'; END IF;
  IF NOT EXISTS (SELECT 1 FROM demo_delivery_queue WHERE incident_id = p_incident AND incident_seq = p_seq) THEN RAISE EXCEPTION 'event-not-delivered'; END IF;
  INSERT INTO demo_processed_events VALUES (p_consumer, p_incident, p_seq) ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  RETURN inserted = 1;
END $$;
COMMIT;
