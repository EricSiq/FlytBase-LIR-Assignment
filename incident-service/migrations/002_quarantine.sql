-- Store only a digest and bounded transport metadata, never message bytes.
CREATE TABLE IF NOT EXISTS lir_demo_quarantine (
  consumer_id text NOT NULL,
  topic text NOT NULL,
  partition_id integer NOT NULL,
  message_offset bigint NOT NULL,
  reason text NOT NULL,
  payload_sha256 text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer_id, topic, partition_id, message_offset)
);
