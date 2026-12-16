# Offline implementation foundation

These dependency-free helpers are opt-in research scaffolding for P3, P6 and P7 of the four-aspect plan. They do not start services, access datasets, train models or approve gates. Existing application behavior is unchanged.

- `windows.py` selects an as-of window from explicitly scoped synthetic observations and rejects hidden fault metadata. It is not the completed feature extractor or an authorization boundary.
- `chart.py` prepares scoped observed chart points and preserves gaps, without rendering or authenticating access.
- `replay.py` represents relative recorded-log timing without inventing UTC.
- `fixture_replay.py` provides bounded play/pause/speed/restart for generated synthetic coordinates; it does not ingest or claim to replay a real flight log.
- `readiness.py` reports dependencies and explicit gate assertions. It never verifies an assertion or grants approval.

Run `python -m unittest discover -s foundation/tests` from the repository root. The separate [toy triage engine](../ml-engine/README.md) now demonstrates offline training on hand-created examples. PostgreSQL/outbox/Kafka (P4), production model training, replay parsing and integrated evaluation remain unimplemented.
# Synthetic replay worker interface

`replay_worker.py` is an offline, fixture-only stdin/stdout JSON interface. It accepts
`schemaVersion: 1`, `sourceType: "synthetic"`, bounded generated `samples`, and
`elapsedMs`; it returns relative time, WGS84 degrees and fixture identifiers. Those
identifiers are not stored evidence references. Paths, recorded sources and `.ulg`
files are rejected. It is not yet connected to the incident service.

For an isolated test, build from the `foundation` directory with
`docker build -f Dockerfile.replay-worker -t lir-replay-worker:local .`, then run
the image with `docker run --rm -i --network none --read-only --cap-drop ALL
--security-opt no-new-privileges --pids-limit 32 --memory 128m --cpus 0.5
lir-replay-worker:local`. The caller must enforce an execution deadline and cap
stdout; the image alone does not establish network isolation. The worker has no
pyulog support and does not enable real-log ingestion. The Docker path requires
independent verification when a Docker daemon is available.

\n