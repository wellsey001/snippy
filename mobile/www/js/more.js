'use strict';
// More tools: overlays and stickers, keyframes, speed curves, reverse, dipping, and the order of
// the clips (shuffle, sort by date, locks and new moments).

// ---------- overlays and stickers
const STICKERS = '😂 😍 🥰 😎 🤩 😭 😱 🤯 😴 🤪 😇 🥳 😡 🤔 🙈 👀 ❤️ 💜 💖 💔 💯 🔥 ✨ ⭐ 🌟 💥 💫 🎉 🎊 🎂 🎁 🎄 🎅 ⛄ ❄️ 🎃 👍 👎 👏 🙌 🙏 💪 👋 🤘 ✌️ 👉 👆 👇 ☝️ 🎵 🎶 🎤 🎸 📸 🎬 ⚽ 🏆 🥇 🚗 ✈️ 🏖️ ⛰️ 🌍 ☀️ 🌈 🌙 ⚡ 🌊 🍕 🍔 🍺 🍻 🥂 ☕ 🍦 🐶 🐱 🦊 🐵 🦄 👻 💀 👑 💎 💰 ✅ ❌ ❗ ❓ ➡️ ⬅️ ⬆️ ⬇️'.split(' ');

function addOver(o) {
  const p = App.p;
  commit();
  const start = Math.min(App.player.t, Math.max(0, videoLen(p) - 0.5));
  const x = { id: uid('o'), start, in: 0, out: Math.max(0.5, Math.min(3, videoLen(p) - start)), x: 0.5, y: 0.4, w: 0.4, rot: 0, opacity: 1, volume: 1, ...o };
  listFor(p, 'over').push(x);
  select('over', x.id);
  changed();
  return x;
}

Sheets.overlays = function overlays() {
  if (!App.p.clips.length) { toast('Add a clip first'); return; }
  openSheet('On top of your video', (b) => {
    const grid = h('div', { class: 'emoji-grid' });
    for (const e of STICKERS) grid.append(h('button', { class: 'emoji', 'aria-label': `Add ${e}`, onClick: () => { closeSheet(true); addOver({ emoji: e, w: 0.28, animIn: { id: 'pop', d: 0.35 } }); } }, e));
    b.append(h('button', { class: 'btn primary wide', onClick: async () => {
      const files = await pickFiles($('#pickMedia'));
      const ms = (await importFiles(files.slice(0, 5), 'Adding it')).filter((m) => m.kind !== 'audio');
      if (!ms.length) return;
      closeSheet(true);
      ms.forEach((m, i) => {
        const left = Math.max(0.5, videoLen(App.p) - App.player.t);
        addOver({ mediaId: m.id, out: m.kind === 'video' ? Math.min(m.duration, left) : Math.min(3, left), x: 0.5 + i * 0.05, y: 0.35 + i * 0.05 });
        if (m.kind === 'video') Media.strip(m).then(() => Timeline.render());
      });
      Previews.start();
    } }, h('span', { html: icon('image') }), 'Photo, video or logo'),
    h('p', { class: 'hint' }, 'Goes on top at the playhead. Drag it, pinch it and twist it on the picture. A PNG logo keeps its see-through background.'),
    field('Stickers', grid));
  }, { tall: true });
};

Sheets.overLook = function overLook(o) {
  commit();
  openSheet('Overlay', (b) => {
    const u = () => clamp(App.player.t - o.start, 0, overLen(o));
    const now = placeAt(o, 'over', u());
    const set = (v) => { setPlace(o, 'over', u(), v); changed({ save: false }); };
    b.append(
      slider('Size', { min: 0.05, max: 1.5, step: 0.01, value: now.w, format: pct, onInput: (v) => set({ w: v }) }),
      slider('See-through', { min: 0.05, max: 1, step: 0.05, value: now.opacity, format: pct, onInput: (v) => set({ opacity: v }) }),
      o.emoji ? null : field('Shape', chips([['none', 'As it is'], ['soft', 'Rounded'], ['circle', 'Circle']], o.round || 'none', (v) => { if (v === 'none') delete o.round; else o.round = v; changed(); })),
      o.emoji ? null : field('Show', chips([['all', 'The whole picture'], ['only', 'Only the person']], o.cut ? 'only' : 'all', (v) => { if ((v === 'only') !== Boolean(o.cut)) { if (v === 'only') { o.cut = { mode: 'only' }; Sheets.personCheck(o); } else delete o.cut; changed(); } })),
      field('Place', chips([['tl', 'Top left'], ['tr', 'Top right'], ['c', 'Middle'], ['bl', 'Bottom left'], ['br', 'Bottom right']], '', (v) => {
        const m = o.mediaId && Media.get(o.mediaId);
        const { W, H } = App.player.renderer;
        const w = placeAt(o, 'over', u()).w;
        const hh = (w * W * (m ? m.height / m.width : 1)) / H;
        const mx = w / 2 + 0.04; const my = hh / 2 + 0.04 * (W / H);
        set({ x: v === 'c' ? 0.5 : v[1] === 'l' ? mx : 1 - mx, y: v === 'c' ? 0.5 : v[0] === 't' ? my : 1 - my });
        changed();
      })),
      field('Comes in', chips([['none', 'None'], ...SnippyAnims.IN.map((a) => [a.id, a.name])], (o.animIn && o.animIn.id) || 'none', (id) => { if (id === 'none') delete o.animIn; else o.animIn = { id, d: 0.4 }; changed(); App.player.seek(o.start); App.player.play(); setTimeout(() => App.player.pause(), 1300); })),
      field('Goes out', chips([['none', 'None'], ...SnippyAnims.OUT.map((a) => [a.id, a.name])], (o.animOut && o.animOut.id) || 'none', (id) => { if (id === 'none') delete o.animOut; else o.animOut = { id, d: 0.4 }; changed(); })),
    );
  }, { tall: true });
};

// ---------- keyframes
const Keys = {
  // Where the playhead is inside it (seconds from its start), or null when it's somewhere else.
  local(kind, it) {
    const u = App.player.t - startOf(App.p, kind, it);
    return u >= -0.02 && u <= lenOf(kind, it) + 0.02 ? clamp(u, 0, lenOf(kind, it)) : null;
  },
  toggle(kind, it) {
    const u = this.local(kind, it);
    if (u == null) { toast('Move the playhead over it first'); return; }
    commit();
    const near = (it.keys || []).find((k) => Math.abs(k.t - u) < 0.08);
    if (near) {
      const here = placeAt(it, kind, u);
      it.keys = it.keys.filter((k) => k !== near);
      if (!it.keys.length) { delete it.keys; Object.assign(it, here); }
      toast('Keyframe taken off');
    } else {
      it.keys = [...(it.keys || []), { t: Number(u.toFixed(3)), ...placeAt(it, kind, u) }].sort((a, b) => a.t - b.t);
      toast(it.keys.length === 1 ? 'Keyframe set. Now move the playhead, then drag or pinch the picture: it moves smoothly between the two.' : 'Keyframe added', it.keys.length === 1 ? 5500 : 2000);
    }
    buzz(12);
    changed();
  },
};

// ---------- speed curves
const CURVE_NAMES = [['none', 'Steady'], ...RAMP_PRESETS.map(([id, name]) => [id, name])];
function curveOf(c) { return hasRamp(c) ? (RAMP_PRESETS.find((r) => r[2].join() === c.ramp.join()) || ['custom'])[0] : 'none'; }
function drawCurve(cv, c) {
  const g = cv.getContext('2d');
  const W = cv.width; const H = cv.height;
  g.clearRect(0, 0, W, H);
  const y = (s) => H / 2 - (Math.log10(s)) * (H / 2 - 14);
  g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(0, y(1)); g.lineTo(W, y(1)); g.stroke();
  const pts = c.ramp || [1, 1];
  g.strokeStyle = '#d98bff'; g.lineWidth = 5; g.lineJoin = 'round';
  g.beginPath();
  pts.forEach((s, i) => { const x = 16 + (i * (W - 32)) / (pts.length - 1); if (i) g.lineTo(x, y(s)); else g.moveTo(x, y(s)); });
  g.stroke();
  g.fillStyle = '#fff';
  pts.forEach((s, i) => { g.beginPath(); g.arc(16 + (i * (W - 32)) / (pts.length - 1), y(s), 11, 0, 7); g.fill(); });
}

Sheets.speed = function speed(c) {
  commit();
  openSheet('Speed', (b) => {
    const draw = () => {
      b.textContent = '';
      const len = h('p', { class: 'hint' });
      const say = () => { len.textContent = `${fmt(c.out - c.in, true)} of footage, showing for ${fmt(clipLen(c), true)}.`; };
      const go = () => { say(); changed({ save: false }); };
      const show = () => { App.player.seek(startOf(App.p, 'clip', c) + 0.01); App.player.play(); clearTimeout(show.t); show.t = setTimeout(() => { if (App.player.playing) App.player.pause(); }, Math.min(5, clipLen(c)) * 1000); };
      b.append(field('Speed curve', chips(CURVE_NAMES, curveOf(c), (id) => {
        const r = RAMP_PRESETS.find((x) => x[0] === id);
        if (r) { c.ramp = r[2].slice(); delete c.speed; } else { delete c.ramp; c.speed = c.speed || 1; }
        changed(); draw(); if (r) show();
      })));
      if (hasRamp(c)) {
        const cv = h('canvas', { class: 'curve', width: '680', height: '240', 'aria-label': 'Speed curve: drag a dot up to go faster, down to go slower' });
        drawCurve(cv, c);
        let i = -1;
        const at = (e) => { const r = cv.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * 680, ((e.clientY - r.top) / r.height) * 240]; };
        cv.addEventListener('pointerdown', (e) => { const [x] = at(e); i = clamp(Math.round(((x - 16) * (c.ramp.length - 1)) / 648), 0, c.ramp.length - 1); cv.setPointerCapture(e.pointerId); });
        cv.addEventListener('pointermove', (e) => {
          if (i < 0) return;
          const v = clamp(10 ** ((120 - at(e)[1]) / 106), RAMP_MIN, 6);
          c.ramp[i] = Math.abs(Math.log10(v)) < 0.04 ? 1 : Number(v.toFixed(2));
          drawCurve(cv, c); go();
        });
        const up = () => { if (i >= 0) { i = -1; changed(); show(); } };
        cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
        b.append(cv, h('p', { class: 'hint' }, 'Left to right is the clip. Drag a dot up for faster, down for slow motion.'));
      } else {
        const s = slider('Speed', { min: 0.25, max: 4, step: 0.05, value: c.speed || 1, log: true, format: (v) => `${v.toFixed(2).replace(/\.?0+$/, '')}\u00d7`, onInput: (v) => { c.speed = v; go(); } });
        b.append(s, chips([['0.5', '0.5\u00d7'], ['1', '1\u00d7'], ['1.5', '1.5\u00d7'], ['2', '2\u00d7'], ['3', '3\u00d7']], String(c.speed || 1), (v) => { c.speed = Number(v); s.input.setValue(c.speed); say(); changed(); }));
      }
      say();
      b.append(len);
      hydrateIcons(b);
    };
    draw();
  }, { tall: true });
};

// ---------- reverse
async function reverseClip(c) {
  const m = Media.get(c.mediaId);
  if (!m) return;
  // Already backwards: back to the original.
  if (c.revOf && Media.get(c.revOf.mediaId)) {
    commit();
    const L = c.revOf.out - c.revOf.in;
    // What was trimmed off the backwards copy stays off.
    const a = c.revOf.in + Math.max(0, L - c.out); const b = c.revOf.out - c.in;
    Object.assign(c, { mediaId: c.revOf.mediaId, in: a, out: Math.max(a + 0.1, b) });
    delete c.revOf;
    changed();
    toast('Playing forwards again');
    return;
  }
  if (c.out - c.in > 60) { toast('Reverse works on up to a minute at a time. Split or trim the clip first.', 4000); return; }
  App.player.pause();
  Previews.hold(true);
  if (App.player.renderer) App.player.renderer.release([], performance.now(), true);
  Busy.show('Reversing', m.name);
  try {
    const nm = await Previews.reversed(m, c.in, c.out, (q) => Busy.update(q, `${Math.round(q * 100)}%`));
    commit();
    c.revOf = { mediaId: m.id, in: c.in, out: c.out };
    c.mediaId = nm.id; c.in = 0; c.out = Math.min(nm.duration, c.revOf.out - c.revOf.in);
    Busy.hide();
    changed();
    Media.strip(nm).then(() => Timeline.render());
    toast('Reversed. Tap Reverse again to put it back.');
  } catch (e) {
    Busy.hide();
    if (e.message !== 'cancelled') toast(`Couldn\u2019t reverse it: ${e.message}`, 5000);
    if (App.player) App.player.changed();
  } finally { Previews.hold(false); }
}

// ---------- music dipping
Sheets.dip = function dip() {
  const p = App.p;
  commit();
  openSheet('Dip under talking', (b) => {
    const x = h('input', { type: 'checkbox', role: 'switch' });
    x.checked = Boolean(p.duck);
    const lvl = slider('Music while talking', { min: 0.05, max: 0.8, step: 0.05, value: p.duckTo ?? 0.25, format: pct, onInput: (v) => { p.duckTo = v; changed({ save: false }); } });
    lvl.hidden = !p.duck;
    x.addEventListener('change', async () => {
      p.duck = x.checked;
      lvl.hidden = !p.duck;
      changed();
      if (!p.duck) return;
      Busy.show('Listening for talking', '', { cancel: false });
      await Ducker.prepare(p);
      Busy.hide();
      toast(Ducker.ranges.length ? `The music dips ${Ducker.ranges.length} time${Ducker.ranges.length === 1 ? '' : 's'}` : 'No talking found yet. Voiceovers and clips with their sound on count.', 3500);
    });
    b.append(h('label', { class: 'switch-row' }, h('span', null, 'Turn the music down when someone talks', h('small', null, 'Voiceovers, and clips that keep their own sound')), x), lvl);
  });
};

// ---------- the order of the clips (the rules are shared with the desktop app: shared/arrange.js)
const Order = {
  // Makes a clip last s seconds, keeping the middle of what it shows. False if it can't.
  fit(c, s) {
    const m = Media.get(c.mediaId);
    if (!m || hasRamp(c)) return false;
    const need = s * (c.speed || 1);
    if (m.kind === 'image') { c.in = 0; c.out = need; return true; }
    if (m.duration < need - 0.01) return false;
    c.in = clamp((c.in + c.out) / 2 - need / 2, 0, Math.max(0, m.duration - need));
    c.out = Math.min(m.duration, c.in + need);
    return true;
  },
  ready() {
    const p = App.p;
    if (p.clips.filter((c) => !c.lock).length >= 2) return true;
    toast(p.clips.some((c) => c.lock) ? 'Unlock at least two clips first' : 'Add at least two videos or photos first');
    return false;
  },
  apply(sortFree) {
    const p = App.p;
    App.player.pause();
    const starts = clipStarts(p);
    const cuts = starts.slice(1).map((t, i) => t + overlapOf(p, i + 1) / 2);
    commit();
    p.clips = SnippyArrange.reorder(p.clips, sortFree, { keepRhythm: SnippyArrange.onBeat(cuts, timelineBeats(p)), len: clipLen, fit: Order.fit });
    App.sel = null;
    App.player.seek(0);
    changed();
  },
  shuffle() {
    if (!this.ready()) return;
    this.apply((free) => SnippyArrange.shuffled(free));
    const n = App.p.clips.filter((c) => c.lock).length;
    toast(`Shuffled${n ? `, with ${n} locked clip${n === 1 ? '' : 's'} left in place` : ''}. Tap it again for another order.`);
  },
  async byDate(newest) {
    if (!this.ready()) return;
    const dates = new Map();
    for (const id of new Set(App.p.clips.map((c) => c.mediaId))) dates.set(id, await Media.dateOf(Media.get(id)));
    const unknown = [...dates.values()].filter((t) => t == null).length;
    if (unknown === dates.size) { toast('None of these files say when they were taken, so they can\u2019t be sorted by date', 4500); return; }
    this.apply((free) => SnippyArrange.byDate(free, dates, newest));
    toast(`Sorted by date, ${newest ? 'newest' : 'oldest'} first${unknown ? `. ${unknown} had no date, so ${unknown === 1 ? 'it\u2019s' : 'they\u2019re'} at the end` : ''}`, unknown ? 4500 : 2600);
  },
  lock(c) {
    commit();
    if (c.lock) delete c.lock; else c.lock = true;
    changed();
    toast(c.lock ? 'Locked. Shuffle, Sort and Auto edit leave it as it is.' : 'Unlocked');
  },
  sheet() {
    if (!App.p.clips.length) { toast('Add a clip first'); return; }
    const locked = App.p.clips.filter((c) => c.lock).length;
    openSheet('Sort your clips', (b) => {
      const row = (ic, title, sub, fn) => h('button', { class: 'song', onClick: () => { closeSheet(true); fn(); } }, h('span', { html: icon(ic, 24) }), h('span', null, h('b', null, title), h('small', null, sub)));
      b.append(row('sort', 'By date, oldest first', 'In the order they were taken', () => this.byDate(false)),
        row('sort', 'By date, newest first', 'Latest at the start', () => this.byDate(true)),
        row('shuffle', 'Shuffle', 'A random order', () => this.shuffle()),
        row('wand', 'New moments, same cuts', locked ? 'Swaps what the unlocked clips show' : 'Keeps the timing and swaps what each clip shows', async () => { if (await this.newMoments()) toast('Same cuts, new moments. Lock the clips you like, then try again for the rest.', 4000); }),
        locked ? row('lock', `Unlock all (${locked})`, 'So everything can change again', () => { commit(); for (const c of App.p.clips) delete c.lock; changed(); toast('All clips unlocked'); }) : null);
    });
  },
  // Same song, same cuts, other bits of the footage in the clips that aren't locked. True if it worked.
  async newMoments() {
    const p = App.p;
    const fixed = (c) => c.lock || c.revOf || hasRamp(c);
    if (!p.clips.some((c) => !fixed(c))) { toast('Every clip is locked. Unlock the ones you want changed.'); return false; }
    App.player.pause();
    const ids = [...new Set([...(p.autoPicks || []), ...p.clips.filter((c) => !c.revOf).map((c) => c.mediaId)])];
    const ms = ids.map(Media.get).filter((m) => m && m.kind !== 'audio' && !m.plain);
    Previews.hold(true);
    Busy.show('New moments', 'Watching your clips\u2026');
    try {
      const sources = [];
      for (let i = 0; i < ms.length; i++) {
        if (Busy.cancelled) return false;
        Busy.update(i / ms.length, `Watching ${i + 1} of ${ms.length}`);
        const m = ms[i];
        let a;
        try { a = await Media.liveliness(m, (q) => Busy.update((i + q) / ms.length)); } catch { a = { step: 0.5, score: new Array(Math.max(1, Math.floor(m.duration / 0.5))).fill(0.5) }; }
        sources.push({ id: m.id, step: a.step, score: a.score.map((v) => v + (Math.random() - 0.5) * 1.6) });
      }
      const got = SnippyArrange.newMoments(p.clips.map((c) => (fixed(c) && !c.lock ? { ...c, lock: true } : c)), sources, (c) => c.out - c.in, pickHighlights);
      commit();
      // So clips that drop out of the cut can come back next time.
      p.autoPicks = ids;
      p.clips.forEach((c, i) => {
        const g = got[i];
        const m = g && Media.get(g.id);
        const need = c.out - c.in;
        if (!m || (m.kind === 'video' && m.duration < need)) return;
        c.mediaId = m.id;
        c.in = m.kind === 'image' ? 0 : clamp(g.a, 0, m.duration - need);
        c.out = c.in + need;
      });
      App.sel = null;
      App.player.seek(0);
      changed();
      return true;
    } finally { Busy.hide(); Previews.hold(false); }
  },
};
