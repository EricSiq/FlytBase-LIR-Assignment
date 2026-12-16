# Offline implementation foundation

These dependency-free helpers are opt-in research scaffolding for P3, P6 and P7 of the four-aspect plan. They do not start services, access datasets, train models or approve gates. Existing application behavior is unchanged.

- `windows.py` selects an as-of window from explicitly scoped synthetic observations and rejects hidden fault metadata. It is not the completed feature extractor or an authorization boundary.
- `chart.py` prepares scoped observed chart points and preserves gaps, without rendering or authenticating access.
- `replay.py` represents relative recorded-log timing without inventing UTC.
- `readiness.py` reports dependencies and explicit gate assertions. It never verifies an assertion or grants approval.

Run `python -m unittest discover -s foundation/tests` from the repository root. The separate [toy triage engine](../ml-engine/README.md) now demonstrates offline training on hand-created examples. PostgreSQL/outbox/Kafka (P4), production model training, replay parsing and integrated evaluation remain unimplemented.
