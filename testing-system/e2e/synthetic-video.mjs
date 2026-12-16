import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkPlaywrightAvailability, chromiumLaunchOptions } from './two-browser-slice.mjs';
import { evaluateVideoFeedCase } from '../src/oracle-slice.mjs';

/** Isolated, synthetic media probe. It does not exercise incident-product video. */
export async function runSyntheticVideoProbe({ pwModuleUrl } = {}) {
  const check = await checkPlaywrightAvailability(pwModuleUrl);
  if (!check.available) return { status: 'BLOCKED', reason: 'chromium-unavailable' };
  const dir = mkdtempSync(join(tmpdir(), 'lir-video-fixture-'));
  let server;
  let browser;
  try {
    const videos = {};
    for (const [name, source] of [['moving', 'testsrc=size=160x90:rate=10'], ['static', 'color=c=blue:size=160x90:rate=10']]) {
      const file = join(dir, `${name}.mp4`);
      const ff = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-filter_threads', '1', '-f', 'lavfi', '-i', source, '-t', '6', '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-y', file], { timeout: 15000, stdio: 'ignore', windowsHide: true });
      if (ff.error || ff.status !== 0) return { status: 'BLOCKED', reason: 'synthetic-ffmpeg-unavailable' };
      videos[name] = readFileSync(file);
    }
    const token = randomBytes(16).toString('hex');
    const html = '<!doctype html><html><body><video id="v" muted playsinline></video></body></html>';
    server = createServer((req, res) => {
      if (req.method !== 'GET') { res.writeHead(405).end(); return; }
      if (req.url === `/${token}/`) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(html); return; }
      const match = new RegExp(`^/${token}/(moving|static)\\.mp4$`).exec(req.url ?? '');
      if (!match) { res.writeHead(404).end(); return; }
      const data = videos[match[1]];
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': data.length, 'cache-control': 'no-store' });
      res.end(data);
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    try { browser = await check.pw.chromium.launch(chromiumLaunchOptions()); }
    catch { return { status: 'BLOCKED', reason: 'chromium-launch-failed' }; }
    const page = await browser.newPage();
    const origin = `http://127.0.0.1:${server.address().port}/${token}`;
    await page.goto(`${origin}/`);
    const results = {};
    for (const name of ['moving', 'static']) {
      const frames = await page.evaluate(async ({ src }) => {
        const v = document.querySelector('#v');
        v.src = src;
        await v.play();
        await new Promise((resolve) => setTimeout(resolve, 800));
        const beforeAt = performance.now();
        const before = v.getVideoPlaybackQuality?.().totalVideoFrames;
        await new Promise((resolve) => setTimeout(resolve, 1200));
        const after = v.getVideoPlaybackQuality?.().totalVideoFrames;
        const afterAt = performance.now();
        v.pause();
        await new Promise((resolve) => setTimeout(resolve, 300));
        const frozenBeforeAt = performance.now();
        const frozenBefore = v.getVideoPlaybackQuality?.().totalVideoFrames;
        await new Promise((resolve) => setTimeout(resolve, 1200));
        const frozenAfter = v.getVideoPlaybackQuality?.().totalVideoFrames;
        const frozenAfterAt = performance.now();
        return { before, after, frozenBefore, frozenAfter, progressWindowMs: afterAt - beforeAt, frozenWindowMs: frozenAfterAt - frozenBeforeAt };
      }, { src: `${origin}/${name}.mp4` });
      const base = { mediaSourceAvailable: true, expectedFeedId: name, observedFeedId: name, statusBadge: 'live' };
      results[name] = { frames, progressing: evaluateVideoFeedCase({ ...base, decodedFramesBefore: frames.before, decodedFramesAfter: frames.after, observationWindowMs: frames.progressWindowMs }).verdict, pausedDisplayedLive: evaluateVideoFeedCase({ ...base, decodedFramesBefore: frames.frozenBefore, decodedFramesAfter: frames.frozenAfter, observationWindowMs: frames.frozenWindowMs }).verdict };
    }
    return { status: 'OK', results, scope: 'synthetic-local-fixture-only' };
  } catch {
    return { status: 'INCONCLUSIVE', reason: 'video-fixture-execution-failed' };
  } finally {
    if (browser) await browser.close();
    if (server?.listening) await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
}
