# Isolated synthetic drone demonstration

The optional incident-service synthetic fleet uses the copied simulator `World` from `generator/runtime`. It launches one owned local child; it does not connect to a user-supplied simulator, expose flight controls, or access the protected starter folder. Both drone telemetry and the separate synthetic sample video are disabled by default. Enable video only alongside synthetic drones.

From the workspace root, start an isolated local service with:

```powershell
node --input-type=module -e "import {createIncidentServer} from './incident-service/src/server.mjs'; const s=createIncidentServer({INCIDENT_ENABLE_SYNTHETIC_DRONES:'true',INCIDENT_ENABLE_SYNTHETIC_VIDEO:'true'}); const a=await s.start(); console.log('http://'+a.host+':'+a.port); process.on('SIGINT',async()=>{await s.close();process.exit(0)});"
```

Create an incident through the local API and join it with an authorized invitation. Do not share invite or participant tokens. The `testing-system/tests/synthetic-drone.test.mjs` file demonstrates an automated two-participant setup.

The fleet is synthetic and shared across active incidents in this local prototype; it is not an incident-to-device authorization model. The source publishes position, battery and flight status with source identity, per-topic sequence and local timestamps. The service forwards transient snapshots only to authenticated active-incident participants. It does not persist a complete telemetry history or connect to the Socket.IO backend. When enabled and FFmpeg is available, the service creates two short, prerecorded synthetic sample clips in memory. They are fetched only with an authorized active-incident token and labeled by selected synthetic drone ID; they are not cameras or live views. Viewer or source disconnection makes the last displayed position disconnected. Clock bounds, dynamic-fleet lifecycle, incident-specific device permissions and production isolation are not established. Decoder progress measures playback of the local sample only; it does not prove upstream drone-video freshness.

The adapter depends on `generator/runtime/node_modules/tsx`; install the copied runtime's dependencies using the existing generator setup if absent. Missing dependencies leave the source disconnected rather than converting missing data to live. Run `node --test incident-service/tests/drone-source.test.mjs` and, with Chromium installed, `node --test testing-system/tests/synthetic-drone.test.mjs` from the workspace root.
