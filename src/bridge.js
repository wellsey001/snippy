'use strict';

// Moving a project between the phone and the desktop app: one .snippypack file with the project and
// all its videos, photos and sounds, and the translation between the two apps' project formats.
// Shared by both (window.SnippyBridge, or require).
//
// The file: "SNIPPYPACK1\n", the length of the details (4 bytes, big end first), the details as JSON
// { from: 'phone' | 'desktop', name, project, files: [{ id, name, kind, size }] }, then the files, one after another.

(function () {
  const MAGIC = 'SNIPPYPACK1\n';

  function header(meta) {
    const body = new TextEncoder().encode(JSON.stringify(meta));
    const out = new Uint8Array(MAGIC.length + 4 + body.length);
    for (let i = 0; i < MAGIC.length; i++) out[i] = MAGIC.charCodeAt(i);
    new DataView(out.buffer).setUint32(MAGIC.length, body.length);
    out.set(body, MAGIC.length + 4);
    return out;
  }
  // read(from, to) → Promise of bytes. Gives the details, with where each file starts and ends.
  async function open(read, size) {
    const h = await read(0, MAGIC.length + 4);
    if (h.length < MAGIC.length + 4 || String.fromCharCode(...h.subarray(0, MAGIC.length)) !== MAGIC) throw new Error('That isn\u2019t a Snippy project file');
    const len = ((h[MAGIC.length] << 24) | (h[MAGIC.length + 1] << 16) | (h[MAGIC.length + 2] << 8) | h[MAGIC.length + 3]) >>> 0;
    let at = MAGIC.length + 4 + len;
    if (at > size || len > 2e8) throw new Error('This project file is damaged');
    const meta = JSON.parse(new TextDecoder().decode(await read(MAGIC.length + 4, at)));
    for (const f of meta.files) { f.from = at; at += f.size; f.to = at; }
    if (at > size) throw new Error('This project file is incomplete. It may not have finished copying.');
    return meta;
  }

  const drop = (o) => { for (const k of Object.keys(o)) if (o[k] === undefined || o[k] === null) delete o[k]; return o; };
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const aspectOf = (a) => { const [w, h] = String(a || '9:16').split(':').map(Number); return w / h || 9 / 16; };
  const T_TO_DESK = { fade: 'cross', dip: 'dip', flash: 'flash', slide: 'push', zoom: 'zoom', wipe: 'wipe', whip: 'whip' };
  const T_TO_PHONE = { cross: 'fade', dip: 'dip', flash: 'flash', push: 'slide', zoom: 'zoom', wipe: 'wipe', softwipe: 'wipe', whip: 'whip', spin: 'zoom', squeeze: 'slide', slices: 'wipe' };
  // The phone's looks the desktop doesn't have, as the nearest colour settings.
  const LOOK_AS = { cool: { saturation: 1.1, brightness: 1.02 }, punch: { contrast: 1.25, saturation: 1.25 }, dream: { brightness: 1.1, contrast: 0.9, saturation: 1.2 } };
  const DESK_LOOKS = ['none', 'vivid', 'warm', 'vintage', 'faded', 'mono', 'noir'];
  const SHARED_ANIMS = ['animIn', 'animOut', 'animLoop'];

  // Phone project → desktop project. Returns { project, notes }.
  function toDesktop(p) {
    const notes = new Set();
    const aspect = ['9:16', '16:9', '1:1'].includes(p.aspect) ? p.aspect : '9:16';
    if (aspect !== p.aspect) notes.add('the shape is 9:16, as the desktop app has no 4:5');
    const ar = aspectOf(aspect);
    const clips = p.clips.map((c, i) => {
      let { mediaId } = c; let a = c.in; let b = c.out; let mode;
      if (c.revOf) { // back to the original footage, played backwards by the desktop app itself
        mediaId = c.revOf.mediaId; mode = 'reverse';
        b = c.revOf.out - c.in; a = Math.max(c.revOf.in, c.revOf.out - c.out);
      }
      if (c.cut || (p.texts || []).some((x) => x.behind)) notes.add('person effects and words behind people aren\u2019t on the desktop app yet (it can remove backgrounds)');
      const adj = c.adj || {};
      const as = LOOK_AS[c.look] || {};
      const o = drop({
        id: c.id, mediaId, in: a, out: b, mode, volume: Math.min(2, (c.volume ?? 1) * (c.clean ? c.cleanGain || 1 : 1)), denoise: c.clean || undefined, speed: c.ramp ? undefined : c.speed || 1, ramp: c.ramp,
        look: DESK_LOOKS.includes(c.look) ? c.look : 'none', fx: c.fx || undefined, fxK: c.fxK, lock: c.lock || undefined,
        zoom: c.zoom, posX: c.x, posY: c.y, rotate: c.rot,
        keys: c.keys && c.keys.length ? c.keys.map((k) => drop({ t: k.t, zoom: k.zoom, posX: k.x, posY: k.y, rotate: k.rot })) : undefined,
      });
      for (const [k, v] of [['brightness', (as.brightness || 1) + (adj.b || 0)], ['contrast', (as.contrast || 1) + (adj.c || 0)], ['saturation', (as.saturation || 1) + (adj.s || 0)]]) if (Math.abs(v - 1) > 0.001) o[k] = Number(v.toFixed(3));
      for (const k of SHARED_ANIMS) if (c[k]) o[k] = clone(c[k]);
      if (i && c.transition && T_TO_DESK[c.transitionType]) { o.transition = c.transition; o.transitionType = T_TO_DESK[c.transitionType]; }
      return o;
    });
    const overlays = []; const stickers = [];
    for (const o of p.overlays || []) {
      if (o.hide) {
        const e = o.hide; const tall = ar / (e.ar || 1.4); // the desktop measures the box's height
        stickers.push(drop({ id: o.id, effect: clone(e), start: o.start, dur: o.out - o.in, x: o.x, y: o.y, size: o.w * tall, rotate: o.rot || 0, anim: 'none',
          keys: o.keys && o.keys.length ? o.keys.map((k) => drop({ t: k.t, x: k.x, y: k.y, size: k.w == null ? undefined : k.w * tall, rotate: k.rot, lin: true })) : undefined }));
        continue;
      }
      if (o.emoji) {
        stickers.push(drop({ id: o.id, emoji: o.emoji, start: o.start, dur: o.out - o.in, x: o.x, y: o.y, size: o.w * 0.8 * ar, rotate: o.rot || 0, anim: o.animIn ? 'pop' : 'none',
          keys: o.keys && o.keys.length ? o.keys.map((k) => drop({ t: k.t, x: k.x, y: k.y, size: k.w == null ? undefined : k.w * 0.8 * ar, rotate: k.rot, lin: k.lin })) : undefined }));
        continue;
      }
      if (o.rot || (o.keys || []).some((k) => k.rot)) notes.add('overlays that were turned are straight');
      if (o.cut) notes.add('overlays that showed only the person show the whole picture');
      if (o.animIn || o.animOut) notes.add('overlays come and go without their animation');
      overlays.push(drop({ id: o.id, mediaId: o.mediaId, start: o.start, in: o.in, out: o.out, x: o.x, y: o.y, w: o.w, opacity: o.opacity ?? 1, volume: o.volume ?? 1,
        ...(o.round === 'circle' ? { shape: 'circle', cell: 1 } : o.round ? { shape: 'rounded' } : {}),
        keys: o.keys && o.keys.length ? o.keys.map((k) => drop({ t: k.t, x: k.x, y: k.y, w: k.w, opacity: k.opacity, lin: k.lin })) : undefined }));
    }
    // Overlapping overlays go on tracks of their own.
    const ends = [];
    for (const o of [...overlays].sort((x, y) => x.start - y.start)) {
      let k = ends.findIndex((e) => o.start >= e - 0.001);
      if (k < 0) { k = ends.length; ends.push(0); }
      ends[k] = o.start + o.out - o.in;
      if (k) o.lane = k;
    }
    const audio = p.audio.map((a) => {
      const { voice, clean, cleanGain, ...rest } = clone(a);
      return drop({ ...rest, volume: Math.min(2, (a.volume ?? 1) * (clean ? cleanGain || 1 : 1)), fadeIn: a.fadeIn || 0, fadeOut: a.fadeOut || 0, vo: voice || undefined, ...(p.duck && !voice ? { duck: true, duckTo: p.duckTo ?? 0.25 } : {}) });
    });
    if (p.endFade && clips.length) clips[clips.length - 1].endFade = p.endFade;
    return {
      project: drop({
        app: 'snippy', version: 1, bg: typeof p.bg === 'string' || !p.bg ? { mode: { black: 'none', white: 'color' }[p.bg] || 'blur', color: p.bg === 'white' ? '#ffffff' : undefined } : p.bg, aspect, clips, overlays, stickers, audio, texts: clone(p.texts || []),
        adjust: (p.effects || []).map((e) => drop({ id: e.id, start: e.start, dur: e.dur, look: 'none', effect: e.effect, fxK: e.k })), markers: [],
        tracks: p.muteClips ? { video: { mute: true } } : undefined,
      }),
      notes: [...notes],
    };
  }

  // Desktop project → phone project. isNew(effect id): whether the effects library has it.
  function toPhone(d, { name, isNew = () => true } = {}) {
    const notes = new Set();
    const ar = aspectOf(d.aspect);
    const has = (id) => id && id !== 'none';
    const clips = (d.clips || []).map((c, i) => {
      if (c.mode) notes.add('reversed and boomerang clips play forwards (tap Reverse to turn one round again)');
      if (c.stab || c.mask || c.curve || c.lut || c.cutout || c.denoise || c.touch) notes.add('masks, colour curves, steadying and noise removal aren\u2019t on the phone');
      const o = drop({
        id: c.id, mediaId: c.mediaId, in: c.in, out: c.out, speed: c.ramp ? undefined : c.speed || 1, ramp: c.ramp, volume: c.volume ?? 1,
        look: c.look || 'none', fx: has(c.fx) ? c.fx : undefined, fxK: c.fxK, lock: c.lock || undefined,
        zoom: c.zoom, x: c.posX, y: c.posY, rot: c.rotate,
        adj: { b: (c.brightness ?? 1) - 1, c: (c.contrast ?? 1) - 1, s: (c.saturation ?? 1) - 1 },
        keys: c.keys && c.keys.length ? c.keys.map((k) => drop({ t: k.t, zoom: k.zoom, x: k.posX, y: k.posY, rot: k.rotate })) : undefined,
      });
      for (const k of SHARED_ANIMS) if (c[k]) o[k] = clone(c[k]);
      if (i && c.transition > 0) {
        const t = c.transitionType || 'dip';
        if (t !== 'shake') { o.transition = c.transition; o.transitionType = T_TO_PHONE[t] || 'fade'; if (!T_TO_PHONE[t]) notes.add('a few transitions became the nearest one the phone has'); }
      }
      return o;
    });
    const over = [];
    for (const o of d.overlays || []) {
      over.push(drop({ id: o.id, mediaId: o.mediaId, start: o.start, in: o.in, out: o.out, x: o.x, y: o.y, w: o.w, rot: 0, opacity: o.opacity ?? 1, volume: o.volume ?? 1,
        round: o.shape === 'circle' ? 'circle' : o.shape && o.shape !== 'none' ? 'soft' : undefined,
        keys: o.keys && o.keys.length ? o.keys.map((k) => drop({ t: k.t, x: k.x, y: k.y, w: k.w, opacity: k.opacity, lin: k.lin })) : undefined }));
      if (o.chroma || o.key || o.cutout) notes.add('green-screen overlays show their background');
    }
    for (const s of d.stickers || []) {
      if (s.effect) {
        const tall = ar / (s.effect.ar || 1.4);
        over.push(drop({ id: s.id, hide: clone(s.effect), start: s.start, in: 0, out: s.dur, x: s.x, y: s.y, w: s.size / tall, rot: s.rotate || 0, opacity: 1, volume: 1,
          keys: s.keys && s.keys.length ? s.keys.map((k) => drop({ t: k.t, x: k.x, y: k.y, w: k.size == null ? undefined : k.size / tall, rot: k.rotate, lin: k.lin })) : undefined }));
        continue;
      }
      if (!s.emoji) { notes.add('animated stickers and GIFs are left out'); continue; }
      over.push(drop({ id: s.id, emoji: s.emoji, start: s.start, in: 0, out: s.dur, x: s.x, y: s.y, w: s.size / 0.8 / ar, rot: s.rotate || 0, opacity: 1,
        animIn: has(s.anim) ? { id: 'pop', d: 0.35 } : undefined,
        keys: s.keys && s.keys.length ? s.keys.map((k) => drop({ t: k.t, x: k.x, y: k.y, w: k.size == null ? undefined : k.size / 0.8 / ar, rot: k.rotate })) : undefined }));
    }
    const effects = [];
    for (const x of d.adjust || []) {
      if (x.effect && isNew(x.effect)) effects.push({ id: x.id, effect: x.effect, start: x.start, dur: x.dur, k: x.fxK ?? 0.7 });
      else notes.add('colour adjustment layers aren\u2019t on the phone');
    }
    const ducked = (d.audio || []).find((a) => a.duck);
    const audio = (d.audio || []).map((a) => {
      const { vo, voice, duck, duckTo, keys, fromClip, ...rest } = clone(a);
      if (has(voice)) notes.add('voice effects are left out');
      return drop({ ...rest, voice: vo || undefined });
    });
    return {
      project: drop({
        name: name || 'My video', aspect: d.aspect, bg: d.bg || { mode: 'none' }, clips, texts: clone(d.texts || []), audio, effects, overlays: over,
        endFade: clips.length && d.clips[d.clips.length - 1].endFade ? d.clips[d.clips.length - 1].endFade : undefined, duck: ducked ? true : undefined, duckTo: ducked ? ducked.duckTo : undefined, muteClips: d.tracks && d.tracks.video && d.tracks.video.mute ? true : undefined,
      }),
      notes: [...notes],
    };
  }

  const api = { MAGIC, header, open, toDesktop, toPhone };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.SnippyBridge = api;
}());
