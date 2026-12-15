# Part 2 Browser / E2E Test Suite

Tests the running Cockpit / Live Incident Response product from the user's point of view (Levels 1–3: UI, map, telemetry, video faults, socket faults, mobile responsiveness, and multi-user sync).

## Run against the live stack

```bash
# 1. Start the product stack (from flytbase-ahc-swe-qa-hackathon)
docker compose up -d

# 2. Run the browser E2E suite (from generator/)
COCKPIT_URL=http://localhost:4010 API_URL=http://localhost:4000 node e2e/cockpit-e2e.mjs
```

Reports and failure screenshots are saved to `generator/output/e2e-<timestamp>/`.

Install the project dependencies and a Playwright Chromium browser first (`npm install`, then `npx playwright install chromium`). The suite resets and starts the simulator, clears injected faults, issues takeoff and fault commands, and therefore must be run only against an isolated test stack. It has not yet been executed against a live stack. A passing status-label check does not independently establish video-frame freshness or complete incident-response coverage.
