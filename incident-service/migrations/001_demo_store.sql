-- Local isolated demo schema. This is still a synchronous snapshot store.
CREATE TABLE IF NOT EXISTS lir_demo_state (id integer PRIMARY KEY CHECK (id = 1), revision bigint NOT NULL, state jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS lir_demo_outbox (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, incident_id text NOT NULL, category text NOT NULL, object_key text NOT NULL, payload jsonb NOT NULL, UNIQUE (incident_id, category, object_key));
ALTER TABLE lir_demo_outbox ADD COLUMN IF NOT EXISTS published_at timestamptz;
CREATE TABLE IF NOT EXISTS lir_demo_consumed (consumer_id text NOT NULL, outbox_id bigint NOT NULL, processed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (consumer_id, outbox_id));
CREATE TABLE IF NOT EXISTS lir_demo_audit (consumer_id text NOT NULL, outbox_id bigint NOT NULL, incident_id text NOT NULL, payload jsonb NOT NULL, PRIMARY KEY (consumer_id, outbox_id));
INSERT INTO lir_demo_state VALUES (1, 0, '{"incidents":{}}') ON CONFLICT DO NOTHING;
