-- Opt-in normalized domain store. Never imports the legacy snapshot automatically.
CREATE TABLE lir_domain_incidents (
  incident_id text PRIMARY KEY,
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0),
  next_event_seq bigint NOT NULL DEFAULT 1 CHECK (next_event_seq > 0),
  document jsonb NOT NULL
);
CREATE TABLE lir_domain_events (
  incident_id text NOT NULL REFERENCES lir_domain_incidents(incident_id),
  seq bigint NOT NULL CHECK (seq > 0),
  event_id text NOT NULL,
  document jsonb NOT NULL,
  PRIMARY KEY (incident_id, seq)
);
CREATE TABLE lir_domain_findings (
  position bigint GENERATED ALWAYS AS IDENTITY,
  incident_id text NOT NULL REFERENCES lir_domain_incidents(incident_id),
  finding_id text NOT NULL,
  document jsonb NOT NULL,
  PRIMARY KEY (incident_id, finding_id)
);
CREATE TABLE lir_domain_reviews (
  position bigint GENERATED ALWAYS AS IDENTITY,
  incident_id text NOT NULL,
  finding_id text NOT NULL,
  review_id text NOT NULL,
  document jsonb NOT NULL,
  PRIMARY KEY (incident_id, finding_id, review_id),
  UNIQUE (incident_id, review_id),
  FOREIGN KEY (incident_id, finding_id) REFERENCES lir_domain_findings(incident_id, finding_id)
);
