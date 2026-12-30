'use strict';
// The project being edited and the rules of its timeline.
//
// project = {
//   id, name, aspect ('9:16' | '16:9' | '1:1' | '4:5'), bg ('blur' | 'black' | 'white'),
//   media: [ids],
//   clips:   [{ id, mediaId, in, out, speed, volume, look, adj: {b, c, s}, fx, fxK, zoom, x, y, rot, transition, transitionType }],
//   texts:   [{ id, text, start, dur, size, position, offsetY, color, font, anim, out, loop, wordFx, hlColor, highlight, box, caps, words, kind }],
//   audio:   [{ id, mediaId, start, in, out, volume, fadeIn, fadeOut }],
//   effects: [{ id, effect, start, dur, k }],
//   overlays: [{ id, mediaId | emoji | hide (a blur box: { type, shape, amount, feather, ar }), start, in, out, x, y (centre, shares of the frame), w (share of its width), rot, opacity, volume }],
//   duck, duckTo (music dips under talking)
// }
// clips and overlays may have keys: [{ t (from its start), and its place at that moment }], and lock.
// A clip's ramp is its speed at evenly spaced points through it (the same as the desktop app's).

const ASPECTS = {
  '9:16': { name: 'TikTok, Reels, Shorts', w: 9, h: 16 },
  '16:9': { name: 'YouTube', w: 16, h: 9 },
  '1:1': { name: 'Square', w: 1, h: 1 },
  '4:5': { name: 'Instagram post', w: 4, h: 5 },
};

// Frame size for a project at a given "short side" (540 for the preview, 1080 for a full export).
function frameSize(aspect, short) {
  const a = ASPECTS[aspect] || ASPECTS['9:16'];
  const r = a.w / a.h;
  const even = (n) => Math.round(n / 2) * 2;
  return r <= 1 ? { W: short, H: even(short / r) } : { W: even(short * r), H: short };
}

const LOOKS = [
  { id: 'none', name: 'Original', css: '' },
  { id: 'vivid', name: 'Vivid', css: 'saturate(1.4) contrast(1.1)' },
  { id: 'warm', name: 'Warm', css: 'sepia(0.25) saturate(1.15) brightness(1.03)' },
  { id: 'cool', name: 'Cool', css: 'hue-rotate(-12deg) saturate(1.1) brightness(1.02)' },
  { id: 'vintage', name: 'Vintage', css: 'sepia(0.45) contrast(0.9) brightness(1.05) saturate(0.85)' },
  { id: 'faded', name: 'Faded', css: 'contrast(0.82) brightness(1.08) saturate(0.8)' },
  { id: 'punch', name: 'Punch', css: 'contrast(1.25) saturate(1.25)' },
  { id: 'dream', name: 'Dreamy', css: 'brightness(1.1) contrast(0.9) saturate(1.2) blur(0.4px)' },
  { id: 'mono', name: 'Mono', css: 'grayscale(1)' },
  { id: 'noir', name: 'Noir', css: 'grayscale(1) contrast(1.35) brightness(0.95)' },
];

const TRANSITIONS = [
  ['none', 'None'], ['fade', 'Fade'], ['dip', 'Dip to black'], ['flash', 'Flash'], ['slide', 'Slide'],
  ['zoom', 'Zoom'], ['wipe', 'Wipe'], ['whip', 'Whip'],
];

function newProject(aspect = '9:16') {
  return { id: uid('p'), name: 'My video', aspect, bg: 'blur', media: [], clips: [], texts: [], audio: [], effects: [], overlays: [], created: Date.now(), updated: Date.now() };
}

// Speed curves: the same maths as the desktop app (shared/plans.js).
const hasRamp = (c) => Boolean(c.ramp && c.ramp.length > 1 && c.out > c.in);
const rampCache = new Map();
function rampOf(c) {
  if (!hasRamp(c)) return null;
  const key = `${c.ramp.join()}|${(c.out - c.in).toFixed(5)}`;
  if (!rampCache.has(key)) { if (rampCache.size > 300) rampCache.clear(); rampCache.set(key, rampSegs(c.ramp, c.out - c.in)); }
  return rampCache.get(key);
}
const clipLen = (c) => { const r = rampOf(c); return Math.max(0.05, r ? rampLength(r) : (c.out - c.in) / (c.speed || 1)); };
// Seconds into the file at clip time u, the speed there, and back again.
const srcAt = (c, u) => { const r = rampOf(c); return c.in + (r ? rampSrcAt(r, u) : u * (c.speed || 1)); };
const speedAt = (c, u) => { const r = rampOf(c); return r ? rampSpeedAt(r, u) : c.speed || 1; };
const timeAtSrc = (c, src) => { const r = rampOf(c); return r ? rampTimeAt(r, clamp(src - c.in, 0, c.out - c.in)) : (src - c.in) / (c.speed || 1); };
// Its overall speed: footage used ÷ time on screen.
const meanSpeed = (c) => (c.out - c.in) / clipLen(c);

// ---------- keyframes: where a clip or overlay is at chosen moments, moving smoothly between them
const KEY_PROPS = { clip: { zoom: 1, x: 0, y: 0, rot: 0 }, over: { x: 0.5, y: 0.5, w: 0.4, rot: 0, opacity: 1 } };
function placeAt(it, kind, u) {
  const out = {};
  const defs = KEY_PROPS[kind];
  for (const k in defs) out[k] = it[k] ?? defs[k];
  const K = it.keys;
  if (!K || !K.length) return out;
  let i = 0;
  while (i < K.length - 1 && u >= K[i + 1].t) i++;
  const a = K[i]; const b = K[i + 1];
  const q0 = b && u > a.t ? Math.min(1, (u - a.t) / Math.max(0.001, b.t - a.t)) : 0;
  const q = a.lin || it.hide ? q0 : kfEase(q0); // paths that follow something move steadily between their points
  for (const k in defs) { const va = a[k] ?? out[k]; out[k] = q ? va + ((b[k] ?? out[k]) - va) * q : va; }
  return out;
}
// Changes its place at clip time u: into the keyframe there (made if needed) once it has keyframes.
function setPlace(it, kind, u, vals) {
  if (!it.keys || !it.keys.length) { Object.assign(it, vals); return; }
  const near = it.keys.find((k) => Math.abs(k.t - u) < 0.06);
  if (near) Object.assign(near, vals);
  else { it.keys.push({ t: Number(u.toFixed(3)), ...placeAt(it, kind, u), ...vals }); it.keys.sort((a, b) => a.t - b.t); }
}
const overLen = (o) => Math.max(0.05, o.out - o.in);
const lenOf = (kind, x) => (kind === 'clip' ? clipLen(x) : kind === 'audio' || kind === 'over' ? x.out - x.in : x.dur);
const listFor = (p, kind) => ({ clip: p.clips, text: p.texts, audio: p.audio, fx: p.effects, over: p.overlays || (p.overlays = []) })[kind];
const startOf = (p, kind, x) => (kind === 'clip' ? clipStarts(p)[p.clips.indexOf(x)] || 0 : x.start);

// How much clip i overlaps the one before it (its transition), kept to half of either clip.
function overlapOf(p, i) {
  const c = p.clips[i];
  if (!i || !c || !c.transition || !c.transitionType || c.transitionType === 'none') return 0;
  return Math.min(c.transition, clipLen(c) / 2, clipLen(p.clips[i - 1]) / 2);
}

function clipStarts(p) {
  const s = [];
  let t = 0;
  p.clips.forEach((c, i) => { t -= overlapOf(p, i); s.push(Math.max(0, t)); t += clipLen(c); });
  return s;
}

function totalLen(p) {
  const s = clipStarts(p);
  let end = p.clips.length ? s[s.length - 1] + clipLen(p.clips[p.clips.length - 1]) : 0;
  for (const x of p.texts) end = Math.max(end, x.start + x.dur);
  return end;
}
// The video's length is set by the clips (texts and music past the end are cut off).
function videoLen(p) {
  const s = clipStarts(p);
  return p.clips.length ? s[s.length - 1] + clipLen(p.clips[p.clips.length - 1]) : 0;
}

// The clips showing at time t: [{ i, clip, start, u (clip time), src (source time) }], at most two.
function clipsAt(p, t, starts = clipStarts(p)) {
  const out = [];
  for (let i = 0; i < p.clips.length; i++) {
    const c = p.clips[i];
    const s = starts[i];
    const L = clipLen(c);
    if (t >= s - 1e-6 && t < s + L) {
      const u = t - s;
      out.push({ i, clip: c, start: s, u, src: srcAt(c, u) });
    }
  }
  if (!out.length && p.clips.length && t >= videoLen(p) - 1e-6) {
    const i = p.clips.length - 1;
    const c = p.clips[i];
    const L = clipLen(c);
    out.push({ i, clip: c, start: starts[i], u: L - 0.001, src: c.out - 0.001 });
  }
  return out.slice(-2);
}

// Beats on the timeline, from songs whose beat was found.
function timelineBeats(p) {
  const out = [];
  for (const a of p.audio) {
    if (!a.beats) continue;
    for (const b of a.beats) if (b >= a.in && b <= a.out) out.push(a.start + (b - a.in));
  }
  return out.sort((x, y) => x - y);
}

// ---------- undo and redo
const History = {
  past: [],
  future: [],
  snap(p) { this.past.push(JSON.stringify(p)); if (this.past.length > 80) this.past.shift(); this.future = []; },
  undo(p) { if (!this.past.length) return null; this.future.push(JSON.stringify(p)); return JSON.parse(this.past.pop()); },
  redo(p) { if (!this.future.length) return null; this.past.push(JSON.stringify(p)); return JSON.parse(this.future.pop()); },
  reset() { this.past = []; this.future = []; },
};
