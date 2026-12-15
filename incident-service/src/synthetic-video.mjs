import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Two bounded, prerecorded synthetic samples. No real camera or external URL is used. */
export async function createSyntheticVideoSamples({ run = execFileAsync } = {}) {
  const samples = new Map();
  for (const [id, filter] of [['drone-1', 'testsrc=size=160x90:rate=10'], ['drone-2', 'color=c=blue:size=160x90:rate=10']]) {
    try {
      const result = await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-filter_threads', '1', '-f', 'lavfi', '-i', filter, '-t', '4', '-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'], {
        timeout: 15000, maxBuffer: 2 * 1024 * 1024, windowsHide: true, encoding: 'buffer',
        env: { PATH: process.env.PATH ?? '', SYSTEMROOT: process.env.SYSTEMROOT ?? '', TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '' },
      });
      if (!Buffer.isBuffer(result.stdout) || result.stdout.length === 0 || result.stdout.length > 2 * 1024 * 1024) return null;
      samples.set(id, result.stdout);
    } catch { return null; }
  }
  return samples;
}
