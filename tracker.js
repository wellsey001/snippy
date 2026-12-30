'use strict';

// Motion tracking: follows a box you draw on the video from frame to frame, so a sticker, text
// or overlay can move with it. FFmpeg hands over small grey frames; each frame the box's picture
// is looked for near where it was (allowing for it getting a little bigger or smaller), and
// slowly updated so it keeps up with gradual changes. Free of Electron so it can be tested alone.

const { spawn } = require('child_process');
const { trackFrames, thinPath, zncc } = require('./src/track-core');

const WORK_W = 320; // frames are tracked at this width: plenty for following things, and quick

// Grey frames straight from FFmpeg, one at a time.
async function* ffmpegFrames(ffmpeg, src, a, b, fps, W, H, onProc) {
  const p = spawn(ffmpeg, ['-v', 'error', '-ss', a.toFixed(3), '-to', b.toFixed(3), '-i', src,
    '-vf', `fps=${fps},scale=${W}:${H},format=gray`, '-f', 'rawvideo', '-'], { windowsHide: true });
  if (onProc) onProc(p);
  const size = W * H;
  let pending = Buffer.alloc(0);
  let err = '';
  p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
  const done = new Promise((resolve) => p.on('close', resolve));
  try {
    for await (const chunk of p.stdout) {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      while (pending.length >= size) {
        yield new Uint8Array(pending.subarray(0, size));
        pending = pending.subarray(size);
      }
    }
    const code = await done;
    if (code !== 0 && code !== null) throw new Error(err.trim().split('\n').pop() || `FFmpeg stopped (${code})`);
  } finally {
    if (p.exitCode === null) p.kill();
  }
}

// Tracks box (shares of the source picture) from source time a to b.
// Returns { points: [{ t, x, y, s }], lost, lostAt }.
async function trackRegion({ ffmpeg, src, a, b, box, srcW, srcH, fps = 15, onProgress, isCancelled }) {
  const W = WORK_W;
  const H = Math.max(2, Math.round((WORK_W * (srcH || 9)) / (srcW || 16) / 2) * 2);
  const total = Math.max(1, Math.round((b - a) * fps));
  let proc = null;
  const frames = ffmpegFrames(ffmpeg, src, a, b, fps, W, H, (p) => { proc = p; });
  try {
    const r = await trackFrames(frames, W, H, box, {
      isCancelled,
      onFrame: (n) => { if (onProgress && n % 3 === 0) onProgress(Math.min(1, n / total)); },
    });
    const points = r.points.map((p) => ({ t: Number((a + p.i / fps).toFixed(4)), x: Number(p.x.toFixed(5)), y: Number(p.y.toFixed(5)), s: Number(p.s.toFixed(4)) }));
    return { points, lost: r.lost, lostAt: r.lost && points.length ? points[points.length - 1].t : null };
  } finally {
    if (proc && proc.exitCode === null) proc.kill();
  }
}

module.exports = { trackFrames, trackRegion, thinPath, zncc, WORK_W };
