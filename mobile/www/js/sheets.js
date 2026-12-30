'use strict';
// The bottom sheets: every tool opens one.

let sheetOnClose = null;
// Some sheets (AutoCut) make the tick mean "go", not just "close"
let sheetOnDone = null;
function openSheet(title, build, { tall = false, onClose = null, onDone = null } = {}) {
  closeSheet(true);
  $('#toast').hidden = true; // a message left over would sit on top
  $('#sheetTitle').textContent = title;
  const body = $('#sheetBody');
  body.textContent = '';
  body.scrollTop = 0;
  $('#sheet').classList.toggle('tall', tall);
  $('#sheet').hidden = false;
  sheetOnClose = onClose;
  sheetOnDone = onDone;
  $('#sheetDone').setAttribute('aria-label', onDone ? 'Make it' : 'Done');
  // Anything left out (null or false) is simply skipped.
  body.append = (...kids) => Element.prototype.append.call(body, ...kids.filter((k) => k != null && k !== false));
  build(body);
  hydrateIcons(body);
}
function closeSheet(silent) {
  if ($('#sheet').hidden) return;
  $('#sheet').hidden = true;
  const fn = sheetOnClose;
  sheetOnClose = null;
  sheetOnDone = null;
  if (fn && !silent) fn();
  if (App.player) App.player.hideText = null;
  if (App.p) changed();
}
$('#sheetDone').addEventListener('click', () => { if (sheetOnDone) sheetOnDone(); else closeSheet(); });
$('#sheetScrim').addEventListener('click', () => closeSheet());

// ---------- building blocks
function slider(label, { min, max, step = 0.01, value, format = (v) => v, onInput, log = false }) {
  const toPos = (v) => (log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min));
  const fromPos = (q) => (log ? min * (max / min) ** q : min + q * (max - min));
  const out = h('output', null, format(value));
  const input = h('input', { type: 'range', min: '0', max: '1000', step: '1', value: String(Math.round(toPos(value) * 1000)), 'aria-label': label });
  input.addEventListener('input', () => {
    let v = fromPos(Number(input.value) / 1000);
    v = Math.round(v / step) * step;
    out.textContent = format(v);
    onInput(v);
  });
  input.setValue = (v) => { input.value = String(Math.round(toPos(v) * 1000)); out.textContent = format(v); };
  const f = h('div', { class: 'field' }, h('span', null, label), h('div', { class: 'slider-row' }, input, out));
  f.input = input;
  return f;
}
function chips(options, current, onPick, label) {
  const row = h('div', { class: 'chips', role: 'group', 'aria-label': label || '' });
  for (const [id, name] of options) {
    row.append(h('button', { class: 'chip', 'aria-pressed': String(id === current), onClick: () => {
      for (const b of row.children) b.setAttribute('aria-pressed', 'false');
      row.children[options.findIndex((o) => o[0] === id)].setAttribute('aria-pressed', 'true');
      onPick(id);
    } }, name));
  }
  return row;
}
const field = (label, ...kids) => h('div', { class: 'field' }, h('span', null, label), ...kids);
const pct = (v) => `${Math.round(v * 100)}%`;

// A sample picture for previews: the clip's own, or the one under the playhead.
function samplePicture(c) {
  const p = App.p;
  let m = c && c.mediaId ? Media.get(c.mediaId) : null;
  if (!m && p) { const on = clipsAt(p, App.player.t); if (on.length) m = Media.get(on[0].clip.mediaId); }
  if (!m && p && p.clips[0]) m = Media.get(p.clips[0].mediaId);
  return m && m.thumb ? m.thumb : null;
}
let tileFx = null;
function drawFxTile(cv, img, e, k) {
  const g = cv.getContext('2d');
  const W = cv.width; const H = cv.height;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  if (img && img.naturalWidth) {
    const s = Math.max(W / img.naturalWidth, H / img.naturalHeight);
    g.drawImage(img, (W - img.naturalWidth * s) / 2, (H - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
  } else {
    const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#4f46e5'); gr.addColorStop(0.6, '#f472b6'); gr.addColorStop(1, '#fb923c');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
  }
  if (e.classic) {
    const f = classicFilter(e.id, 0.05) || (e.id === 'oldfilm' ? 'grayscale(1)' : '');
    if (f) { g.filter = f; g.drawImage(cv, 0, 0); g.filter = 'none'; }
    classicFx(g, e.id, W, H, 0);
    return;
  }
  if (!tileFx) tileFx = new FxRunner();
  if (!tileFx.ok) return;
  const out = tileFx.run(cv, [{ id: e.id, k: k ?? SnippyFx.DEFAULT_K, t: 0.9, dur: 3, env: e.beat ? 1 : 0, bc: 3 }]);
  g.drawImage(out, 0, 0);
}

const Sheets = {
  rename() {
    openSheet('Name', (b) => {
      const inp = h('input', { class: 'input', type: 'text', value: App.p.name, 'aria-label': 'Project name' });
      b.append(inp, h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', onClick: () => { App.p.name = inp.value.trim() || 'My video'; closeSheet(); } }, 'Save')));
      setTimeout(() => inp.focus(), 250);
    });
  },

  format() {
    const p = App.p;
    openSheet('Shape and background', (b) => {
      b.append(field('Shape', chips(Object.entries(ASPECTS).map(([id, a]) => [id, `${id}  ${a.name.split(',')[0]}`]), p.aspect, (id) => { commit(); p.aspect = id; if (p.clips.some((c) => c.filled)) fillFrame(true); App.player.setProject(p); changed(); })),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn', onClick: () => Sheets.backdrop() }, h('span', { html: icon('backdrop', 18) }), 'Change what\u2019s around the video')),
        field('Ending', chips([['0', 'Straight cut'], ['1', 'Fade to black']], String(p.endFade ? 1 : 0), (v) => { commit(); p.endFade = Number(v); changed(); })),
        field('Show what an app\u2019s buttons will cover', chips([['', 'Off'], ...Object.entries(SAFE_ZONES).map(([id, z]) => [id, z.name])], Safe.id || '', (id) => Safe.set(id))),
        h('p', { class: 'hint' }, 'Only a guide for you: it\u2019s never in the exported video.'));
    });
  },

  volume(it) {
    commit();
    const isClip = Boolean(it.in != null && !it.voice && App.p.clips.includes(it));
    openSheet(isClip ? 'Clip sound' : 'Volume', (b) => {
      const s = slider('Volume', { min: 0, max: 2, step: 0.05, value: it.volume ?? 1, format: pct, onInput: (v) => { it.volume = v; changed({ save: false }); } });
      b.append(s, chips([['0', 'Mute'], ['0.5', '50%'], ['1', '100%'], ['1.5', '150%']], String(it.volume ?? 1), (v) => { it.volume = Number(v); s.input.setValue(it.volume); changed(); }));
      if (isClip) b.append(h('div', { class: 'btn-row' }, h('button', { class: 'btn', onClick: () => { commit(); for (const c of App.p.clips) c.volume = 0; changed(); toast('All clips muted'); } }, 'Mute all clips')));
    });
  },

  fade(a) {
    commit();
    openSheet('Fade', (b) => {
      b.append(slider('Fade in', { min: 0, max: 5, step: 0.1, value: a.fadeIn || 0, format: (v) => `${v.toFixed(1)} s`, onInput: (v) => { a.fadeIn = v; changed({ save: false }); } }),
        slider('Fade out', { min: 0, max: 5, step: 0.1, value: a.fadeOut || 0, format: (v) => `${v.toFixed(1)} s`, onInput: (v) => { a.fadeOut = v; changed({ save: false }); } }));
    });
  },

  async beats(a) {
    const m = Media.get(a.mediaId);
    if (!a.beats) {
      Busy.show('Listening for the beat', m ? m.name : '', { cancel: false });
      try { const r = await Media.beats(m); a.beats = r.beats; a.bpm = r.bpm; } finally { Busy.hide(); }
      changed();
    }
    openSheet('Beats', (b) => {
      b.append(h('p', { class: 'hint' }, a.beats && a.beats.length ? `${Math.round(a.bpm)} beats a minute. The beats show as ticks on the music.` : 'No steady beat found in this sound.'));
      if (a.beats && a.beats.length) {
        b.append(h('button', { class: 'btn primary wide', onClick: () => { lineUpCuts(a); closeSheet(); } }, 'Line up my cuts with the beat'),
          h('p', { class: 'hint' }, 'Moves the end of each clip a little, so every cut lands on a beat.'));
      }
    });
  },

  transition(i) {
    const p = App.p;
    const c = p.clips[i];
    if (!c || i === 0) { toast('Pick the cut between two clips'); return; }
    commit();
    openSheet('Transition', (b) => {
      const grid = h('div', { class: 'chips' });
      const set = (type) => {
        c.transitionType = type;
        if (type === 'none') { delete c.transition; delete c.transitionType; } else c.transition = c.transition || 0.5;
        changed();
        App.player.seek(Math.max(0, clipStarts(p)[i] - 0.6));
        App.player.play();
        setTimeout(() => { if (App.player.playing) App.player.pause(); }, 1800);
      };
      b.append(field('Style', chips(TRANSITIONS, c.transitionType || 'none', set)),
        slider('Length', { min: 0.2, max: 1.5, step: 0.05, value: c.transition || 0.5, format: (v) => `${v.toFixed(2)} s`, onInput: (v) => { c.transition = v; changed({ save: false }); } }),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn', onClick: () => {
          commit();
          p.clips.forEach((x, j) => { if (j) { x.transitionType = c.transitionType; x.transition = c.transition; } });
          changed(); toast('Used on every cut');
        } }, 'Use on every cut')));
      grid.remove();
    });
  },

  filters(c) {
    const p = App.p;
    const target = c || (p.clips.length ? clipsAt(p, App.player.t).slice(-1)[0]?.clip : null);
    if (!target) { toast('Add a clip first'); return; }
    commit();
    const pic = samplePicture(target);
    openSheet(c ? 'Filters' : 'Filters (this clip)', (b) => {
      const grid = h('div', { class: 'grid' });
      for (const l of LOOKS) {
        const t = h('button', { class: 'tile', 'aria-pressed': String((target.look || 'none') === l.id), onClick: () => {
          target.look = l.id;
          for (const x of grid.children) x.setAttribute('aria-pressed', String(x === t));
          changed();
        } }, h('div', { class: 'pic' }, pic ? h('img', { src: pic, alt: '', style: { filter: l.css || 'none' } }) : null), l.name);
        grid.append(t);
      }
      const adj = target.adj || (target.adj = {});
      b.append(grid,
        slider('Brightness', { min: -0.5, max: 0.5, value: adj.b || 0, format: (v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`, onInput: (v) => { adj.b = v; changed({ save: false }); } }),
        slider('Contrast', { min: -0.5, max: 0.5, value: adj.c || 0, format: (v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`, onInput: (v) => { adj.c = v; changed({ save: false }); } }),
        slider('Saturation', { min: -1, max: 1, value: adj.s || 0, format: (v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`, onInput: (v) => { adj.s = v; changed({ save: false }); } }),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn', onClick: () => {
          commit(); for (const x of p.clips) { x.look = target.look; x.adj = { ...adj }; } changed(); toast('Used on every clip');
        } }, 'Use on every clip')));
    });
  },

  // Effects: with a clip selected they go on that clip; otherwise they're added to the timeline
  // at the playhead (3 seconds, drag the ends to change). `item`: an effect already on the timeline.
  effects(c, item) {
    const p = App.p;
    if (!p.clips.length) { toast('Add a clip first'); return; }
    commit();
    const picUrl = samplePicture(c);
    const img = new Image();
    if (picUrl) img.src = picUrl;
    let cat = 'all';
    let current = c ? c.fx : item ? item.effect : null;
    let added = item || null;
    openSheet(c ? 'Effects for this clip' : 'Effects', (b) => {
      const tabs = chips([['all', 'All'], ...SnippyFx.CATS.map(([id, n]) => [id, n.split(' & ')[0]])], cat, (id) => { cat = id; draw(); });
      const grid = h('div', { class: 'grid' });
      const strength = slider('Strength', { min: 0.1, max: 1, step: 0.05, value: (c ? c.fxK : added ? added.k : null) ?? SnippyFx.DEFAULT_K, format: pct, onInput: (v) => {
        if (c) c.fxK = v; else if (added) added.k = v;
        changed({ save: false });
      } });
      const pick = (e) => {
        current = e.id;
        if (c) { c.fx = e.id; if (SnippyFx.isNew(e.id)) c.fxK = c.fxK ?? SnippyFx.DEFAULT_K; }
        else if (added) added.effect = e.id;
        else {
          const start = App.player.t;
          const dur = Math.max(0.5, Math.min(3, videoLen(p) - start));
          added = { id: uid('e'), effect: e.id, start, dur, k: SnippyFx.DEFAULT_K };
          p.effects.push(added);
          if (!SnippyFx.isNew(e.id)) { p.effects.pop(); added = null; const on = clipsAt(p, start); if (on.length) on[0].clip.fx = e.id; toast('That effect goes on the clip itself'); }
        }
        strength.hidden = !SnippyFx.isNew(e.id);
        for (const x of grid.querySelectorAll('.tile')) x.setAttribute('aria-pressed', String(x.dataset.id === e.id));
        changed();
        if (!App.player.playing) { App.player.play(); setTimeout(() => App.player.pause(), 2000); }
      };
      const draw = () => {
        grid.textContent = '';
        if (c) grid.append(h('button', { class: 'tile', 'data-id': 'none', 'aria-pressed': String(!current), onClick: () => { c.fx = null; current = null; changed(); for (const x of grid.querySelectorAll('.tile')) x.setAttribute('aria-pressed', String(x.dataset.id === 'none')); } }, h('div', { class: 'pic', style: { display: 'grid', placeItems: 'center' } }, '⦸'), 'None'));
        for (const [catId, catName] of SnippyFx.CATS) {
          if (cat !== 'all' && cat !== catId) continue;
          grid.append(h('div', { class: 'cat-head' }, catName));
          for (const e of SnippyFx.ALL.filter((x) => x.cat === catId)) {
            if (!c && e.classic) continue;
            const cv = h('canvas', { width: '120', height: '120' });
            const tile = h('button', { class: 'tile', 'data-id': e.id, 'aria-pressed': String(current === e.id), onClick: () => pick(e) },
              h('div', { class: 'pic' }, cv, e.beat ? h('span', { class: 'note' }, '♪') : null), e.name);
            grid.append(tile);
            const go = () => drawFxTile(cv, img, e);
            if (img.complete) go(); else img.addEventListener('load', go, { once: true });
          }
        }
      };
      draw();
      strength.hidden = !SnippyFx.isNew(current);
      b.append(tabs, strength, grid);
      if (!c && !item) b.prepend(h('p', { class: 'hint' }, 'Adds the effect at the playhead for 3 seconds. Drag its ends on the timeline to cover more. To put one on a single clip, select the clip first.'));
    }, { tall: true });
  },

  music() {
    const p = App.p;
    openSheet('Music and sound', (b) => {
      b.append(h('button', { class: 'btn primary wide', onClick: async () => {
        const files = await pickFiles($('#pickAudio'));
        const ms = await cropSongs(await importFiles(files, 'Adding your music'));
        const m = ms[0];
        if (!m) return;
        commit();
        const start = p.audio.length ? App.player.t : 0;
        const len = Math.min(m.duration, Math.max(1, videoLen(p) - start));
        const a = { id: uid('a'), mediaId: m.id, start, in: 0, out: len, volume: 1, fadeIn: 0, fadeOut: Math.min(1.5, len / 4) };
        p.audio.push(a);
        closeSheet();
        changed();
        select('audio', a.id);
        Media.beats(m).then((r) => { a.beats = r.beats; a.bpm = r.bpm; changed(); if (r.beats && r.beats.length > 8) toast(`Found the beat: ${Math.round(r.bpm)} a minute. Tap Beats to line your cuts up with it.`, 4000); }).catch(() => {});
      } }, h('span', { html: icon('music') }), 'Choose music from your phone'),
      h('p', { class: 'hint' }, 'Pick a song or any sound (a video’s sound works too). Its beat is found by itself.'));
      if (p.clips.length) {
        b.append(h('div', { class: 'btn-row' }, h('button', { class: 'btn', onClick: () => { closeSheet(); setMuteClips(!p.muteClips); } }, h('span', { html: icon(p.muteClips ? 'volume' : 'mute') }), p.muteClips ? 'Turn clip sound back on' : 'Mute all clips')));
      }
    });
  },

  addText() {
    const p = App.p;
    if (!p.clips.length) { toast('Add a clip first'); return; }
    commit();
    const t = Math.min(App.player.t, Math.max(0, videoLen(p) - 0.5));
    const x = { id: uid('t'), kind: 'text', text: 'Your text', start: t, dur: Math.min(3, Math.max(0.5, videoLen(p) - t)), size: 7, position: 'center', offsetY: 0, color: '#FFFFFF', font: 'default', anim: 'pop', out: 'fade', loop: 'none', wordFx: 'none', hlColor: '#FFD84D', highlight: false, box: false, caps: false, align: 'center' };
    p.texts.push(x);
    select('text', x.id);
    changed();
    Sheets.text(x, 'edit', true);
  },

  text(x, focus = 'edit', fresh = false) {
    if (!fresh) commit();
    App.player.pause();
    App.player.seek(x.start + Math.min(0.6, x.dur / 2));
    openSheet(x.kind === 'caption' ? 'Caption' : 'Text', (b) => {
      const ta = h('textarea', { class: 'input', rows: '2', 'aria-label': 'Text' });
      ta.value = x.text;
      ta.addEventListener('input', () => { x.text = ta.value; delete x.words; changed({ save: false }); });
      const presetRow = chips(CAPTION_PRESETS.map((s) => [s.id, s.name]), x.preset || '', (id) => {
        const pr = CAPTION_PRESETS.find((s) => s.id === id);
        Object.assign(x, pr.set, { preset: id });
        changed();
      }, 'Styles');
      const colors = ['#FFFFFF', '#000000', '#FDE047', '#F472B6', '#C084FC', '#60A5FA', '#4ADE80', '#F87171', '#FB923C'];
      const sw = h('div', { class: 'swatches' });
      for (const col of colors) {
        sw.append(h('button', { class: 'swatch', style: { background: col }, 'aria-label': col, 'aria-pressed': String((x.color || '').toUpperCase() === col), onClick: (e) => {
          x.color = col; for (const s of sw.children) s.setAttribute('aria-pressed', String(s === e.currentTarget)); changed();
        } }));
      }
      const anim = h('div', null,
        field('Comes in', chips(TEXT_IN, x.anim || 'none', (v) => { x.anim = v; changed(); App.player.seek(x.start); App.player.play(); setTimeout(() => App.player.pause(), Math.min(2500, x.dur * 1000)); })),
        field('Goes out', chips(TEXT_OUT, x.out || 'none', (v) => { x.out = v; changed(); })),
        field('While showing', chips(TEXT_LOOP, x.loop || 'none', (v) => { x.loop = v; changed(); })));
      b.append(ta,
        field('Style', presetRow),
        field('Font', chips(TEXT_FONTS.map((f) => [f[0], f[1]]), x.font || 'default', (v) => { x.font = v; changed(); })),
        field('Colour', sw),
        slider('Size', { min: 2, max: 16, step: 0.1, value: x.size || 7, format: (v) => v.toFixed(1), onInput: (v) => { x.size = v; changed({ save: false }); } }),
        field('Place', chips([['top', 'Top'], ['center', 'Middle'], ['bottom', 'Bottom']], x.position || 'center', (v) => { x.position = v; x.offsetY = 0; changed(); })),
        h('label', { class: 'switch-row' }, h('span', null, 'Behind the person', h('small', null, 'The words go behind anyone in the picture')),
          (() => { const k = h('input', { type: 'checkbox', class: 'switch', 'aria-label': 'Behind the person' }); k.checked = Boolean(x.behind); k.addEventListener('change', () => {
            if (k.checked) x.behind = true; else delete x.behind; changed();
            const on = clipsAt(App.p, App.player.t); if (k.checked && on.length) Sheets.personCheck(on[on.length - 1].clip);
          }); return k; })()),
        field('Extras', chips([['box', 'Box behind'], ['caps', 'CAPITALS'], ['none', 'Plain']], x.box ? 'box' : x.caps ? 'caps' : 'none', (v) => { x.box = v === 'box'; x.caps = v === 'caps'; changed(); })),
        anim);
      if (focus === 'anim') setTimeout(() => anim.scrollIntoView({ block: 'start' }), 260);
      else if (fresh) setTimeout(() => { ta.focus(); ta.select(); }, 260);
    }, { tall: true });
  },

  captions() {
    const p = App.p;
    if (!p.clips.length) { toast('Add a clip first'); return; }
    let lang = 'auto';
    let style = 'boldbox';
    openSheet('Auto captions', (b) => {
      b.append(h('p', { class: 'hint' }, 'Snippy listens to your clips and writes captions for what’s said, timed to each word. It runs on your phone; the first time, it downloads the speech model (about 75 MB).'),
        field('Language', chips([['auto', 'Work it out'], ['en', 'English']], lang, (v) => { lang = v; })),
        field('Style', chips(CAPTION_PRESETS.map((s) => [s.id, s.name]), style, (v) => { style = v; })),
        h('button', { class: 'btn primary wide', onClick: () => { closeSheet(true); CaptionsAI.run({ lang, style }); } }, h('span', { html: icon('captions') }), 'Make captions'));
      if (p.texts.some((x) => x.kind === 'caption')) b.append(h('p', { class: 'hint' }, 'This replaces the captions you already have.'));
    });
  },

  exportSheet() {
    const p = App.p;
    if (!p.clips.length) { toast('Add a clip first'); return; }
    App.player.pause();
    let res = 1080; let fps = 30; let quality = 'standard';
    openSheet('Export', (b) => {
      b.append(field('Resolution', chips([['720', '720p'], ['1080', '1080p (best)']], String(res), (v) => { res = Number(v); })),
        field('Frame rate', chips([['30', '30 fps'], ['60', '60 fps']], String(fps), (v) => { fps = Number(v); })),
        field('Quality', chips([['small', 'Smaller file'], ['standard', 'Standard'], ['high', 'Best']], quality, (v) => { quality = v; })),
        h('p', { class: 'hint' }, `${fmt(videoLen(p))} long. Keep Snippy open until it finishes.`),
        h('button', { class: 'btn primary wide', onClick: () => { closeSheet(true); Exporter.run(p, { short: res, fps, quality }); } }, h('span', { html: icon('download') }), 'Export to my phone'));
    });
  },
};

// Moves each cut onto the nearest beat (within half a beat), keeping every clip at least 0.3 s.
function lineUpCuts(a) {
  const p = App.p;
  commit();
  const beats = timelineBeats(p).map((t) => t - 1 / 30); // a frame early looks right on the beat
  let moved = 0;
  for (let i = 0; i < p.clips.length - 1; i++) {
    const starts = clipStarts(p);
    const c = p.clips[i];
    const ov = overlapOf(p, i + 1);
    const cut = starts[i] + clipLen(c) - ov / 2;
    const near = beats.reduce((best, b) => (Math.abs(b - cut) < Math.abs(best - cut) ? b : best), Infinity);
    const d = near - cut;
    if (!Number.isFinite(d) || Math.abs(d) > 0.4 || Math.abs(d) < 0.005) continue;
    const m = Media.get(c.mediaId);
    if (c.lock) continue;
    const newOut = c.out + d * meanSpeed(c);
    const max = m && m.kind === 'video' ? m.duration : 600;
    if (newOut - c.in < 0.3 * meanSpeed(c) || newOut > max) continue;
    c.out = newOut;
    moved++;
  }
  changed();
  toast(moved ? `Moved ${moved} cut${moved === 1 ? '' : 's'} onto the beat` : 'Your cuts were already on the beat');
}

// Clip animations: how a clip comes in, goes out, and moves while it shows (shared/anims.js).
Sheets.animate = function animate(c) {
  const p = App.p;
  commit();
  const field = { in: 'animIn', out: 'animOut', loop: 'animLoop' };
  const show = (kind) => {
    const i = p.clips.indexOf(c);
    const s = clipStarts(p)[i];
    const L = clipLen(c);
    const from = kind === 'out' ? s + Math.max(0, L - 2) : s;
    const len = kind === 'loop' ? Math.min(3, L) : Math.min(2, L);
    App.player.seek(from + 0.001);
    App.player.play();
    clearTimeout(show.t);
    show.t = setTimeout(() => { if (App.player.playing) App.player.pause(); }, len * 1000);
  };
  openSheet('Animate', (b) => {
    const draw = () => {
      b.textContent = '';
      const m = Media.get(c.mediaId);
      b.append(h('p', { class: 'hint' }, m && m.kind === 'image' ? 'Bring your photo to life: a slow zoom or pan while it shows, and a way in and out.' : 'Zooms, slides, spins and shakes for this clip.'));
      for (const [kind, title] of [['in', 'Comes in'], ['out', 'Goes out'], ['loop', 'While showing']]) {
        const cur = (c[field[kind]] && c[field[kind]].id) || 'none';
        b.append(field_(title, chips([['none', 'None'], ...SnippyAnims.LISTS[kind].map((a) => [a.id, a.name])], cur, (id) => {
          if (id === 'none') delete c[field[kind]];
          else c[field[kind]] = { ...(c[field[kind]] || {}), id, ...(kind === 'loop' ? { k: (c.animLoop && c.animLoop.k) ?? SnippyAnims.DEFAULT_K } : { d: (c[field[kind]] && c[field[kind]].d) || SnippyAnims.DEFAULT_DUR }) };
          changed();
          if (id !== 'none') show(kind);
          draw();
        })));
        const a = c[field[kind]];
        if (a && kind !== 'loop') b.append(slider(kind === 'in' ? 'Coming in takes' : 'Going out takes', { min: 0.2, max: 2, step: 0.05, value: a.d || SnippyAnims.DEFAULT_DUR, format: (v) => `${v.toFixed(2)} s`, onInput: (v) => { a.d = v; changed({ save: false }); } }));
        if (a && kind === 'loop') b.append(slider('Strength', { min: 0.1, max: 1, step: 0.05, value: a.k ?? SnippyAnims.DEFAULT_K, format: pct, onInput: (v) => { a.k = v; changed({ save: false }); } }));
      }
      if (SnippyAnims.has(c) && p.clips.length > 1) {
        const copy = (x) => { for (const k of Object.values(field)) { if (c[k]) x[k] = { ...c[k] }; else delete x[k]; } };
        b.append(h('div', { class: 'btn-row' },
          h('button', { class: 'btn', onClick: () => { commit(); for (const x of p.clips) copy(x); changed(); toast('Used on every clip'); } }, 'Every clip'),
          h('button', { class: 'btn', onClick: () => { commit(); let n = 0; for (const x of p.clips) { const mm = Media.get(x.mediaId); if (mm && mm.kind === 'image') { copy(x); n++; } } changed(); toast(n ? `Used on ${n} photo${n === 1 ? '' : 's'}` : 'No photos in this video'); } }, 'Every photo')));
      }
    };
    draw();
  }, { tall: true });
};
const field_ = field;

// ---------- crop a song before it's added
// Its own screen over everything (so it can open from inside another sheet, like AutoCut's).
// Gives back the media to use: a cropped copy, the song as it is, or null if left out.
const CROP_MIN_LEN = 6; // shorter sounds are added as they are

// opts (for Auto edit): title, hint, whole and crop labels, init { a, b }, keep (the song stays as it is: a
// crop gives { a, b } back instead of a copy, and nothing is let go).
Sheets.cropSong = function cropSong(m, opts = {}) {
  return new Promise((resolve) => {
    const dur = m.duration;
    const st = { a: opts.init ? opts.init.a : 0, b: opts.init ? opts.init.b : dur, t: 0, playing: false, drag: null, peaks: null };
    const audio = new Audio();
    Media.url(m.id).then((u) => { audio.src = u; });
    const cv = h('canvas', { class: 'crop-wave', 'aria-label': 'The song. Drag the white handles to choose the part to use.' });
    const times = h('div', { class: 'crop-times' });
    const playBtn = h('button', { class: 'btn crop-play', 'aria-label': 'Play the part you picked', html: icon('play', 20) });
    const lenChips = h('div', { class: 'chips' }, [15, 30, 60].filter((n) => n < dur - 0.5).map((n) => h('button', { class: 'chip', onClick: () => { st.b = Math.min(dur, st.a + n); if (st.b - st.a < n) st.a = Math.max(0, st.b - n); sync(); if (st.playing) play(st.a); } }, `${n} s`)));
    const card = h('div', { class: 'crop-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Crop ${m.name}` },
      h('div', { class: 'crop-head' },
        h('button', { class: 'icon-btn', 'aria-label': opts.keep ? 'Cancel' : 'Don\u2019t add it', html: icon('close', 22), onClick: () => done(null) }),
        h('h3', null, opts.title || 'Crop the song'),
        h('span', { style: { width: '40px' } })),
      h('p', { class: 'hint crop-name' }, m.name),
      h('div', { class: 'crop-wrap' }, cv),
      h('div', { class: 'crop-row' }, times, playBtn),
      lenChips,
      opts.extra || null,
      h('p', { class: 'hint' }, opts.hint || 'Drag the handles to keep just the part you want. Tap the song to listen from there.'),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onClick: () => done('whole') }, opts.whole || 'Whole song'),
        h('button', { class: 'btn primary', onClick: () => done({ a: st.a, b: st.b }) }, h('span', { html: icon('cut', 18) }), opts.crop || 'Crop')));
    const box = h('div', { class: 'crop-screen' }, h('div', { class: 'sheet-scrim' }), card);
    document.body.append(box);
    $('#toast').hidden = true; // a message left over would sit on top of the choices
    hydrateIcons(box);

    const ctx = cv.getContext('2d');
    let W = 0; let H = 0; let dpr = 1;
    const size = () => {
      dpr = window.devicePixelRatio || 1;
      W = cv.clientWidth; H = cv.clientHeight;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      draw();
    };
    const xOf = (t) => (t / dur) * W;
    const tOf = (x) => clamp((x / W) * dur, 0, dur);
    function draw() {
      if (!W) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const cols = Math.floor(W / 3);
      const pk = st.peaks;
      for (let i = 0; i < cols; i++) {
        const t0 = (i / cols) * dur; const t1 = ((i + 1) / cols) * dur;
        const v = pk ? pk[Math.min(pk.length - 1, Math.floor((i / cols) * pk.length))] : 0.06;
        const hh = Math.max(3, v * (H - 18));
        ctx.fillStyle = t1 > st.a && t0 < st.b ? '#D98BFF' : 'rgba(255,255,255,.2)';
        ctx.fillRect(i * 3, (H - hh) / 2, 2, hh);
      }
      ctx.fillStyle = 'rgba(8,6,16,.5)';
      ctx.fillRect(0, 0, xOf(st.a), H);
      ctx.fillRect(xOf(st.b), 0, W - xOf(st.b), H);
      for (const t of [st.a, st.b]) {
        const x = clamp(xOf(t), 2, W - 2);
        ctx.fillStyle = '#fff';
        ctx.fillRect(x - 1.5, 0, 3, H);
        ctx.beginPath();
        ctx.roundRect(x - 8, H / 2 - 18, 16, 36, 6);
        ctx.fill();
        ctx.fillStyle = 'rgba(0,0,0,.35)';
        ctx.fillRect(x - 2.5, H / 2 - 7, 1.5, 14);
        ctx.fillRect(x + 1, H / 2 - 7, 1.5, 14);
      }
      ctx.fillStyle = '#FFD166';
      ctx.fillRect(clamp(xOf(st.t), 0, W - 2), 0, 2, H);
    }
    function sync() {
      st.a = clamp(st.a, 0, Math.max(0, dur - 1));
      st.b = clamp(st.b, st.a + 1, dur);
      times.innerHTML = '';
      times.append(h('b', null, `${fmt(st.a, true)} \u2013 ${fmt(st.b, true)}`), h('small', null, `${fmt(st.b - st.a, true)} long`));
      draw();
    }
    function play(from) {
      st.t = from;
      audio.currentTime = from;
      audio.play().then(() => { st.playing = true; playBtn.innerHTML = icon('pause', 20); }).catch(() => {});
    }
    function stop() { audio.pause(); st.playing = false; playBtn.innerHTML = icon('play', 20); draw(); }
    playBtn.addEventListener('click', () => (st.playing ? stop() : play(st.a)));
    let raf = 0;
    const tick = () => {
      if (st.playing) {
        st.t = audio.currentTime;
        if (st.t >= st.b || audio.ended) { stop(); st.t = st.a; }
        draw();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    const localX = (e) => e.clientX - cv.getBoundingClientRect().left;
    let downX = 0;
    cv.addEventListener('pointerdown', (e) => {
      const x = localX(e);
      downX = x;
      const da = Math.abs(x - xOf(st.a)); const db = Math.abs(x - xOf(st.b));
      st.drag = Math.min(da, db) <= 28 ? (da <= db ? 'a' : 'b') : 'tap';
      cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener('pointermove', (e) => {
      if (!st.drag || st.drag === 'tap') return;
      const t = tOf(localX(e));
      if (st.drag === 'a') st.a = Math.min(t, st.b - 1); else st.b = Math.max(t, st.a + 1);
      sync();
    });
    const up = (e) => {
      if (st.drag === 'tap' && Math.abs(localX(e) - downX) < 10) play(tOf(localX(e)));
      else if (st.drag === 'a' && st.playing) play(st.a);
      if (st.drag && st.drag !== 'tap') buzz();
      st.drag = null;
    };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', () => { st.drag = null; });
    window.addEventListener('resize', size);

    let finished = false;
    async function done(v) {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(raf);
      audio.pause();
      audio.removeAttribute('src');
      window.removeEventListener('resize', size);
      if (v && typeof v === 'object' && v.a <= 0.05 && v.b >= dur - 0.05) v = 'whole';
      if (opts.keep) { box.remove(); resolve(v); return; }
      if (v && typeof v === 'object') {
        Busy.show('Cropping', m.name, { cancel: false });
        try {
          const nm = await Media.cropped(m, v.a, v.b);
          await Media.forget(m.id);
          box.remove();
          resolve(nm);
        } catch (err) {
          toast(`Couldn\u2019t crop it, so all of it is used: ${err.message}`, 4000);
          box.remove();
          resolve(m);
        } finally { Busy.hide(); }
        return;
      }
      box.remove();
      if (!v) { await Media.forget(m.id); resolve(null); return; }
      resolve(m);
    }

    requestAnimationFrame(size);
    sync();
    // The waveform: the loudest bit of each sliver, scaled to the song's peak.
    Media.audioBuffer(m).then((buf) => {
      if (!buf || finished) return;
      const ch = buf.getChannelData(0);
      const n = 400; const per = Math.max(1, Math.floor(ch.length / n));
      const pk = new Float32Array(n);
      let top = 1e-4;
      for (let i = 0; i < n; i++) {
        let mx = 0;
        for (let j = i * per; j < Math.min(ch.length, (i + 1) * per); j += 8) mx = Math.max(mx, Math.abs(ch[j]));
        pk[i] = mx; top = Math.max(top, mx);
      }
      st.peaks = pk.map((x) => Math.sqrt(x / top));
      draw();
    }).catch(() => {});
  });
};

// Offers to crop each song in a batch just imported. Returns the media to use, in order.
async function cropSongs(ms) {
  const out = [];
  for (const m of ms) {
    if (m.kind !== 'audio' || !(m.duration >= CROP_MIN_LEN)) { out.push(m); continue; }
    const r = await Sheets.cropSong(m);
    if (r) out.push(r);
  }
  return out;
}

// ---------- choose the part of a longer video to use (Replace keeps the shot's length)
// A window of fixed length slides along the new video. Gives back where it starts, or null.
// need: seconds of the new video to use; shown: how long the shot is on screen (they differ with speed).
Sheets.pickPart = function pickPart(m, need, init = 0, shown = need) {
  return new Promise((resolve) => {
    const dur = m.duration;
    const st = { a: clamp(init, 0, Math.max(0, dur - need)), drag: null, grab: 0, playing: false };
    const vid = h('video', { class: 'part-video', playsinline: true, muted: true, preload: 'auto' });
    vid.muted = true;
    Media.url(m.id).then((u) => { vid.src = u; vid.addEventListener('loadedmetadata', () => { vid.currentTime = st.a; }, { once: true }); });
    const strip = h('div', { class: 'part-strip' });
    const win = h('div', { class: 'part-window' }, h('span', { class: 'part-len' }, `${fmt(shown, true)}`));
    strip.append(win);
    const times = h('div', { class: 'crop-times' });
    const playBtn = h('button', { class: 'btn crop-play', 'aria-label': 'Play this part', html: icon('play', 20) });
    const card = h('div', { class: 'crop-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Choose the part to use' },
      h('div', { class: 'crop-head' },
        h('button', { class: 'icon-btn', 'aria-label': 'Cancel', html: icon('close', 22), onClick: () => done(null) }),
        h('h3', null, 'Choose the part'),
        h('span', { style: { width: '40px' } })),
      h('p', { class: 'hint crop-name' }, m.name),
      vid,
      h('div', { class: 'crop-wrap' }, strip),
      h('div', { class: 'crop-row' }, times, playBtn),
      h('p', { class: 'hint' }, `The shot stays ${fmt(shown, true)} long. Slide the box to the part of the new video you want.`),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onClick: () => done(null) }, 'Cancel'),
        h('button', { class: 'btn primary', onClick: () => done(st.a) }, h('span', { html: icon('swap', 18) }), 'Replace')));
    const box = h('div', { class: 'crop-screen' }, h('div', { class: 'sheet-scrim' }), card);
    document.body.append(box);
    $('#toast').hidden = true;
    hydrateIcons(box);

    // The filmstrip behind the box.
    const fill = (frames) => {
      for (const el of [...strip.querySelectorAll('i')]) el.remove();
      frames.forEach((src) => strip.insertBefore(h('i', { style: { backgroundImage: `url(${src})` } }), win));
    };
    fill(m.strip && m.strip.length ? m.strip : m.thumb ? [m.thumb] : []);
    Media.strip(m).then((f) => { if (f && f.length) fill(f); }).catch(() => {});

    function sync(seek = true) {
      st.a = clamp(st.a, 0, Math.max(0, dur - need));
      win.style.left = `${(st.a / dur) * 100}%`;
      win.style.width = `${Math.min(100, (need / dur) * 100)}%`;
      times.innerHTML = '';
      times.append(h('b', null, `${fmt(st.a, true)} \u2013 ${fmt(st.a + need, true)}`), h('small', null, `of ${fmt(dur, true)}`));
      if (seek && vid.readyState >= 1 && !st.playing) vid.currentTime = st.a;
    }
    function play() { vid.currentTime = st.a; vid.play().then(() => { st.playing = true; playBtn.innerHTML = icon('pause', 20); }).catch(() => {}); }
    function stop() { vid.pause(); st.playing = false; playBtn.innerHTML = icon('play', 20); }
    playBtn.addEventListener('click', () => (st.playing ? stop() : play()));
    vid.addEventListener('timeupdate', () => { if (st.playing && vid.currentTime >= st.a + need) { stop(); vid.currentTime = st.a; } });

    const xToT = (cx) => { const r = strip.getBoundingClientRect(); return ((cx - r.left) / r.width) * dur; };
    strip.addEventListener('pointerdown', (e) => {
      const t = xToT(e.clientX);
      // Grab the box where it was touched; touching outside it moves it there first.
      if (t < st.a || t > st.a + need) { st.a = t - need / 2; sync(); }
      st.drag = true; st.grab = t - st.a;
      if (st.playing) stop();
      strip.setPointerCapture(e.pointerId);
    });
    strip.addEventListener('pointermove', (e) => { if (!st.drag) return; st.a = xToT(e.clientX) - st.grab; sync(); });
    const up = () => { if (st.drag) buzz(); st.drag = null; };
    strip.addEventListener('pointerup', up);
    strip.addEventListener('pointercancel', up);

    function done(v) {
      vid.pause(); vid.removeAttribute('src'); vid.load();
      box.remove();
      resolve(v);
    }
    sync(false);
  });
};
