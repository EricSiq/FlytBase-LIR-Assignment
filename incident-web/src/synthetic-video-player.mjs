const MAX_SAMPLE_BYTES = 2 * 1024 * 1024;

/** A decoder observation, not evidence that an upstream drone camera is live. */
export function classifyFrameProgress({ connected, hidden, paused, readyState, previous, current }) {
  if (!connected) return 'disconnected';
  if (hidden) return 'unknown-page-hidden';
  if (paused) return 'paused';
  if (!Number.isInteger(readyState) || readyState < 2) return 'buffering';
  if (!Number.isSafeInteger(previous) || previous < 0 || !Number.isSafeInteger(current) || current < 0 || current < previous) return 'unknown';
  return current > previous ? 'advancing' : 'no-progress-observed';
}

/** Keeps a media element outside the frequently re-rendered incident view. */
export function createSyntheticVideoPlayer({ panel, video, status, fetchImpl = fetch, documentRef = document } = {}) {
  let key = null;
  let objectUrl = null;
  let request = null;
  let generation = 0;
  let previousFrames = null;
  let connected = false;
  let pausedByDisconnect = false;
  let unavailable = false;

  function release() {
    generation += 1;
    request?.abort();
    request = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
    previousFrames = null;
    key = null;
    unavailable = false;
    pausedByDisconnect = false;
    delete panel.dataset.feedId;
  }
  function updateStatus() {
    if (panel.hidden) return;
    const current = video.getVideoPlaybackQuality?.().totalVideoFrames;
    const progress = unavailable ? 'unavailable' : !key ? 'unavailable' : request && connected ? 'loading' : classifyFrameProgress({
      connected, hidden: documentRef.hidden, paused: video.paused, readyState: video.readyState, previous: previousFrames, current,
    });
    if (Number.isSafeInteger(current) && current >= 0) previousFrames = current;
    panel.dataset.progress = progress;
    status.textContent = `Synthetic sample decoder: ${progress.replaceAll('-', ' ')}. This is not a live camera.`;
  }
  let timer = null;

  async function load(incidentId, droneId, token, version) {
    const ac = new AbortController();
    request = ac;
    try {
      const res = await fetchImpl(`/v1/incidents/${encodeURIComponent(incidentId)}/synthetic-video/${encodeURIComponent(droneId)}`, {
        headers: { authorization: `Bearer ${token}` }, signal: ac.signal,
      });
      const length = Number(res.headers.get('content-length'));
      if (!res.ok || res.headers.get('x-synthetic-drone-id') !== droneId || res.headers.get('content-type') !== 'video/mp4'
        || !Number.isSafeInteger(length) || length < 1 || length > MAX_SAMPLE_BYTES) throw new Error('sample-unavailable');
      const blob = await res.blob();
      if (version !== generation) return;
      if (blob.size !== length) throw new Error('sample-unavailable');
      objectUrl = URL.createObjectURL(blob);
      video.src = objectUrl;
      panel.dataset.feedId = droneId;
      unavailable = false;
      if (connected) await video.play().catch(() => {});
      else pausedByDisconnect = true;
    } catch {
      if (version === generation) unavailable = true;
    } finally {
      if (version === generation) { request = null; updateStatus(); }
    }
  }

  return {
    sync(view, token) {
      panel.hidden = view.joinStatus !== 'joined';
      if (panel.hidden) { if (timer) clearInterval(timer); timer = null; if (key) release(); return; }
      if (!timer) timer = setInterval(updateStatus, 1000);
      const fleet = view.droneTelemetry;
      const devices = Array.isArray(fleet?.devices) ? fleet.devices : [];
      const selected = view.selectedDroneId ? devices.find((d) => d.deviceId === view.selectedDroneId) : devices[0];
      const nextConnected = view.connectionStatus === 'connected' && fleet?.status === 'connected';
      if (!nextConnected && connected && !video.paused) { pausedByDisconnect = true; video.pause(); }
      connected = nextConnected;
      if (!selected || !token) { if (key) release(); updateStatus(); return; }
      const nextKey = `${view.incidentId}:${selected.deviceId}`;
      if (nextKey !== key) {
        release();
        key = nextKey;
        if (connected) void load(view.incidentId, selected.deviceId, token, generation);
      } else if (connected && !objectUrl && !request && !unavailable) {
        void load(view.incidentId, selected.deviceId, token, generation);
      } else if (connected && pausedByDisconnect && objectUrl) {
        pausedByDisconnect = false;
        void video.play().catch(() => {});
      }
      updateStatus();
    },
    close() { if (timer) clearInterval(timer); timer = null; release(); panel.hidden = true; },
  };
}
