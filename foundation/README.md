# Synthetic replay and offline helpers

`replay_worker.py` accepts bounded synthetic JSON on stdin and returns relative-time WGS84 points. The incident service launches it in a restricted Docker container using `lir-replay-worker:local`. Points are discrete and missing data is not interpolated. The worker does not parse .ulg files or establish UTC.

Build the image from the repository root

```powershell
docker build -f foundation/Dockerfile.replay-worker -t lir-replay-worker:local foundation
python -B -m unittest discover -s foundation/tests -v
```

The launcher enforces resource limits and checks the response. The worker image alone does not establish isolation. `windows.py`, `chart.py`, `replay.py`, `fixture_replay.py` and `readiness.py` also provide offline research helpers; caller assertions do not establish authorization or approval.
