'use strict';
// Snippy for phones: screens, the project being edited, saving, and the toolbar.

const APP_VERSION = window.SNIPPY_VERSION || 'dev';

const App = {
  p: null,
  sel: null, // { kind: 'clip' | 'text' | 'audio' | 'fx', id }
  player: null,
};

// ---------- busy window (long jobs)
// On the phone, long jobs carry on when Snippy is minimised: KeepAwake shows a notification with the
// progress and keeps the app (and its video decoding) running.
const Keep = (() => {
  const K = () => window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.KeepAwake;
  let on = false;      // the service is running
  let gen = 0;         // bumps with every start, so a late stop can't end a newer job
  let timer = null;
  let title = '';
  let last = 0;
  return {
    // Only for jobs that run a while: a quick one is done before the notification would be worth showing.
    start(t, text) {
      const k = K(); if (!k) return;
      const g = ++gen;
      title = t;
      clearTimeout(timer);
      timer = setTimeout(() => { if (g === gen) { on = true; k.start({ title: t, text }).catch(() => {}); } }, 1500);
    },
    update(p, text) {
      const k = K(); if (!k || !on) return;
      const now = Date.now(); if (now - last < 700) return; last = now;
      k.update({ progress: p == null ? -1 : p, text: text || '' }).catch(() => {});
    },
    async stop() {
      const k = K(); if (!k) return;
      clearTimeout(timer);
      const g = ++gen;
      if (!on) return;
      let away = false;
      try { away = !(await k.visible()).visible; } catch { /* assume on screen */ }
      if (g !== gen) return;
      on = false;
      k.stop({ done: away && !Busy.cancelled ? `${title}: done` : '' }).catch(() => {});
    },
  };
})();
const Busy = {
  cancelled: false,
  show(title, text = '', { cancel = true } = {}) {
    this.cancelled = false;
    Keep.start(title, text);
    $('#busyTitle').textContent = title;
    $('#busyText').textContent = text;
    $('#busyBar').style.width = '0%';
    $('#busyCancel').hidden = !cancel;
    $('#busy').hidden = false;
  },
  update(p, text) {
    if (p != null) $('#busyBar').style.width = `${Math.round(clamp(p, 0, 1) * 100)}%`;
    if (text != null) $('#busyText').textContent = text;
    Keep.update(p, text != null ? text : $('#busyText').textContent);
  },
  hide() { $('#busy').hidden = true; Keep.stop(); },
};
$('#busyCancel').addEventListener('click', () => { Busy.cancelled = true; $('#busyText').textContent = 'Stopping…'; });

// ---------- projects
let saveTimer = null;
function changed({ save = true, timeline = true } = {}) {
  if (!App.p) return;
  Ducker.prepare(App.p);
  if (App.player) App.player.changed();
  $('#edName').textContent = App.p.name;
  $('#edAspect').textContent = App.p.aspect;
  if (timeline && Timeline.ready) Timeline.render();
  Toolbar.render();
  requestAnimationFrame(() => Safe.draw());
  updateTime(App.player ? App.player.t : 0);
  if (save) { clearTimeout(saveTimer); saveTimer = setTimeout(saveProject, 600); Previews.start(); }
}
function commit() { if (App.p) History.snap(App.p); }

// Mute all: every clip's own sound off (or back on), keeping each clip's volume for later.
function setMuteClips(on) {
  const p = App.p;
  if (!p) return;
  commit();
  if (on) p.muteClips = true; else delete p.muteClips;
  changed();
  if (App.player) App.player.dirty = true;
  toast(on ? 'All clips muted' : 'Clip sound back on');
}

// Every file a project needs.
function mediaIn(p) {
  const ids = [...p.clips.flatMap((c) => [c.mediaId, c.revOf && c.revOf.mediaId]), ...p.audio.map((a) => a.mediaId), ...(p.overlays || []).map((o) => o.mediaId), ...p.clips.map((c) => c.cut && c.cut.photo), p.bg && p.bg.photo,
    ...(p.autoPicks || []), p.autoSong, p.autoPartId, ...(p.board ? p.board.scenes.flatMap((s) => s.takes) : [])];
  return [...new Set(ids)].filter((id) => id && Media.get(id));
}

async function saveProject() {
  const p = App.p;
  if (!p) return;
  p.updated = Date.now();
  p.media = mediaIn(p);
  const first = p.clips[0] && Media.get(p.clips[0].mediaId);
  try {
    await Store.putProject({ id: p.id, name: p.name, aspect: p.aspect, updated: p.updated, thumb: first ? first.thumb : null, length: videoLen(p), data: p });
  } catch (err) { toast(`Couldn’t save: ${err.message}`); }
}

async function openProject(p) {
  Busy.show('Opening', p.name, { cancel: false });
  try {
    await Media.load(p.media && p.media.length ? p.media : [...p.clips.map((c) => c.mediaId), ...p.audio.map((a) => a.mediaId)]);
  } finally { Busy.hide(); }
  Previews.failed.clear();
  // Older saves may lack newer fields.
  for (const k of ['clips', 'texts', 'audio', 'effects', 'overlays', 'media']) if (!p[k]) p[k] = [];
  App.p = p;
  App.sel = null;
  History.reset();
  showScreen('editor');
  if (!App.player) App.player = new Player($('#stage'), updateTime);
  App.player.t = 0;
  App.player.setProject(p);
  Timeline.init();
  changed({ save: false });
  Previews.start();
  Versions.keep(p, 'When you opened it');
  // Timeline pictures, made in the background.
  for (const c of p.clips) {
    const m = Media.get(c.mediaId);
    if (m && m.kind === 'video' && (!m.strip || m.strip.length < 10)) Media.strip(m).then(() => Timeline.render());
  }
}

function showScreen(name) {
  $('#home').hidden = name !== 'home';
  $('#editor').hidden = name !== 'editor';
  if (name === 'home') { if (App.player) App.player.pause(); renderHome(); }
}

async function goHome() {
  closeSheet();
  if (App.p) { clearTimeout(saveTimer); await saveProject(); }
  App.p = null;
  showScreen('home');
}

function updateTime(t) {
  if (!App.p) return;
  $('#time').textContent = `${fmt(t, true)} / ${fmt(videoLen(App.p), true)}`;
  $('#play').innerHTML = icon(App.player && App.player.playing ? 'pause' : 'play', 26);
  $('#undo').disabled = !History.past.length;
  $('#redo').disabled = !History.future.length;
  if (Timeline.ready) Timeline.follow(t);
}

// ---------- adding media
function pickFiles(input) {
  return new Promise((resolve) => {
    input.value = '';
    const done = () => { input.removeEventListener('change', done); resolve([...input.files]); };
    input.addEventListener('change', done);
    input.click();
  });
}

async function importFiles(files, title = 'Adding your clips') {
  const out = []; const failed = [];
  if (!files.length) return out;
  Busy.show(title, '', { cancel: false });
  try {
    for (let i = 0; i < files.length; i++) {
      Busy.update(i / files.length, `${i + 1} of ${files.length}: ${files[i].name}`);
      try { out.push(await Media.add(files[i])); } catch (err) { failed.push(err); }
    }
  } finally { Busy.hide(); }
  // Anything that wouldn't open: says what it is, and offers to turn it into something that will.
  if (failed.length) out.push(...await Convert.offer(failed));
  // In the order they were picked, converted ones included.
  const at = (m) => { const i = files.findIndex((f) => f === (Convert.from.get(m) || null) || f.name === m.name); return i < 0 ? files.length : i; };
  return out.map((m, i) => [at(m), i, m]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
}

function clipFor(m) {
  return { id: uid('c'), mediaId: m.id, in: 0, out: m.kind === 'image' ? 3 : m.duration, speed: 1, volume: 1, look: 'none' };
}

async function addClips() {
  const files = await pickFiles($('#pickMedia'));
  const ms = (await importFiles(files)).filter((m) => m.kind !== 'audio');
  if (!ms.length || !App.p) return;
  commit();
  // After the clip under the playhead (or at the end).
  const p = App.p;
  let at = p.clips.length;
  if (p.clips.length && App.player) {
    const on = clipsAt(p, App.player.t);
    if (on.length) at = on[on.length - 1].i + 1;
  }
  p.clips.splice(at, 0, ...ms.map(clipFor));
  changed();
  for (const m of ms) if (m.kind === 'video') Media.strip(m).then(() => Timeline.render());
  toast(ms.length === 1 ? 'Added 1 clip' : `Added ${ms.length} clips`);
}

async function newProjectFlow(aspect) {
  const p = newProject(aspect);
  const files = await pickFiles($('#pickMedia'));
  const ms = (await importFiles(files)).filter((m) => m.kind !== 'audio');
  if (!ms.length) return;
  p.clips = ms.map(clipFor);
  p.media = ms.map((m) => m.id);
  await Store.putProject({ id: p.id, name: p.name, aspect: p.aspect, updated: Date.now(), thumb: ms[0].thumb, data: p });
  await openProject(p);
}

// Photos and clips shared from Glimpse or any other app: straight into a new video.
async function takeShared() {
  const S = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SharedIn;
  if (!S) return;
  const { files, autocut, title } = await S.take();
  if (!files || !files.length) return;
  const got = [];
  for (const f of files) {
    try {
      const r = await fetch(window.Capacitor.convertFileSrc(f.path));
      if (r.ok) got.push(new File([await r.blob()], f.name, { type: f.type, lastModified: Date.now() }));
    } catch { /* that one couldn't be read */ }
  }
  S.done().catch(() => {});
  if (!got.length) { toast('Those files couldn\u2019t be opened'); return; }
  const ms = (await importFiles(got)).filter((m) => m.kind !== 'audio');
  if (!ms.length) return;
  // Sent with "AutoCut, please" ('Member Berries): straight into AutoCut, ready for a song.
  if (autocut) {
    Sheets.autocut(true, { media: ms, style: 'Memories', prompt: `in order${title ? `, add the title "${title}"` : ''}` });
    return;
  }
  const wide = ms[0].width > ms[0].height;
  const p = newProject(wide ? '16:9' : '9:16');
  p.clips = ms.map(clipFor);
  p.media = ms.map((m) => m.id);
  await Store.putProject({ id: p.id, name: p.name, aspect: p.aspect, updated: Date.now(), thumb: ms[0].thumb, data: p });
  await openProject(p);
}

// ---------- home
async function renderHome() {
  $('#version').textContent = `v${APP_VERSION}`;
  const row = $('#aspectRow');
  row.textContent = '';
  for (const [id, a] of Object.entries(ASPECTS)) {
    const big = 40;
    const w = a.w >= a.h ? big : Math.round((big * a.w) / a.h);
    const hh = a.h >= a.w ? big : Math.round((big * a.h) / a.w);
    row.append(h('button', { class: 'aspect-card', onClick: () => newProjectFlow(id) },
      h('span', { class: 'shape', style: { width: `${w}px`, height: `${hh}px` } }), h('b', null, id), h('small', null, a.name)));
  }
  const list = $('#projects');
  list.textContent = '';
  const ps = await Store.projects().catch(() => []);
  $('#noProjects').hidden = ps.length > 0;
  for (const pr of ps) {
    const card = h('div', { class: 'project' },
      h('button', { class: 'thumb', style: { backgroundImage: pr.thumb ? `url(${pr.thumb})` : 'none' }, 'aria-label': `Open ${pr.name}`, onClick: () => openProject(pr.data) }),
      h('div', { class: 'meta' }, h('b', null, pr.name), h('small', null, `${pr.aspect} · ${fmt(pr.length || 0)} · ${new Date(pr.updated).toLocaleDateString()}`)),
      h('button', { class: 'menu', 'aria-label': `More for ${pr.name}`, html: icon('more', 18), onClick: () => projectMenu(pr) }));
    list.append(card);
  }
}

function projectMenu(pr) {
  openSheet(pr.name, (body) => {
    const name = h('input', { class: 'input', type: 'text', value: pr.name, 'aria-label': 'Name' });
    body.append(h('label', { class: 'field' }, h('span', null, 'Name'), name),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onClick: async () => { pr.data.name = name.value.trim() || pr.name; pr.name = pr.data.name; await Store.putProject(pr); closeSheet(); renderHome(); } }, 'Rename'),
        h('button', { class: 'btn', onClick: async () => { const d = JSON.parse(JSON.stringify(pr.data)); d.id = uid('p'); d.name = `${pr.name} (copy)`; await Store.putProject({ ...pr, id: d.id, name: d.name, updated: Date.now(), data: d }); closeSheet(); renderHome(); } }, 'Duplicate')),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn', onClick: () => { closeSheet(true); Transfer.send(pr.data); } }, h('span', { html: icon('share', 18) }), 'Send to my PC')),
      h('p', { class: 'hint' }, 'Makes one file with the project and everything in it. Open it on your PC with Open in Snippy.'),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn', style: { color: '#fca5a5' }, onClick: async () => {
        await Store.deleteProject(pr.id); await Store.tidy().catch(() => {}); closeSheet(); renderHome(); toast('Project deleted');
      } }, 'Delete project')));
  });
}

// ---------- selection and the toolbar
function select(kind, id) {
  App.sel = kind ? { kind, id } : null;
  if (Timeline.ready) Timeline.render();
  Toolbar.render();
  stageHint();
}
function selected() {
  const s = App.sel;
  const p = App.p;
  if (!s || !p) return null;
  const list = listFor(p, s.kind);
  return list ? list.find((x) => x.id === s.id) || null : null;
}
function stageHint() {
  const s = App.sel;
  const hint = $('#stageHint');
  const msg = s && s.kind === 'clip' ? 'Pinch to zoom, drag to move, twist to turn' : s && s.kind === 'text' ? 'Drag to move the text, pinch to resize' : s && s.kind === 'over' ? 'Drag to move it, pinch to resize, twist to turn' : '';
  hint.hidden = !msg;
  hint.textContent = msg;
  clearTimeout(stageHint.t);
  if (msg) stageHint.t = setTimeout(() => { hint.hidden = true; }, 2600);
}

const Toolbar = {
  render() {
    const bar = $('#toolbar');
    if (!bar || !App.p) return;
    bar.textContent = '';
    bar.append = (...kids) => Element.prototype.append.call(bar, ...kids.filter(Boolean)); // tools that don't apply are skipped
    const tool = (ic, label, fn, cls = '') => h('button', { class: `tool ${cls}`, onClick: () => { buzz(); fn(); } }, h('span', { html: icon(ic) }), label);
    const s = App.sel;
    const it = selected();
    if (!s || !it) {
      bar.append(
        tool('plus', 'Add clips', addClips),
        tool('film', 'Film', () => Film.sheet()),
        tool('music', 'Music', () => Sheets.music()),
        tool('wand', 'Auto edit', () => Sheets.autocut(), 'hot'),
        tool('shuffle', 'Shuffle', () => Order.shuffle()),
        tool('sort', 'Sort', () => Order.sheet()),
        tool('text', 'Text', () => Sheets.addText()),
        tool('layers', 'Overlay', () => Sheets.overlays()),
        tool('hide', 'Blur box', () => Sheets.hideAdd()),
        tool('mic', 'Voiceover', () => Voice.start()),
        tool('captions', 'Captions', () => (App.p.texts.some((x) => x.kind === 'caption') ? Sheets.captionList() : Sheets.captions())),
        tool('fixsound', 'Fix sound', () => SoundFix.sheet()),
        tool('pauses', 'Cut pauses', () => Pauses.sheet()),
        tool('sparkle', 'Effects', () => Sheets.effects(null)),
        tool('filter', 'Filters', () => Sheets.filters(null)),
        tool('tpl', 'Templates', () => Sheets.templates()),
        tool('board', 'Storyboard', () => Board.open()),
        tool('backdrop', 'Background', () => Sheets.backdrop()),
        tool('canvas', 'Format', () => Sheets.format()),
        tool('history', 'Versions', () => Versions.sheet()),
      );
      return;
    }
    bar.append(tool('back', '', () => select(null), 'back'), h('span', { class: 'sep' }));
    if (s.kind === 'clip') {
      const m = Media.get(it.mediaId);
      bar.append(
        tool('split', 'Split', () => Edit.split()),
        tool('swap', 'Replace', () => Edit.replace(it)),
        tool(it.lock ? 'unlock' : 'lock', it.lock ? 'Unlock' : 'Lock', () => Order.lock(it), it.lock ? 'hot' : ''),
        m && m.kind === 'video' ? tool('speed', 'Speed', () => Sheets.speed(it)) : null,
        m && m.kind === 'video' ? tool('volume', 'Volume', () => Sheets.volume(it)) : null,
        m && m.kind === 'video' ? tool('freeze', 'Freeze', () => freezeFrame(it)) : null,
        m && m.kind === 'video' ? tool('pauses', 'Cut pauses', () => Pauses.sheet(it)) : null,
        m && m.kind === 'video' ? tool('rewind', 'Reverse', () => reverseClip(it), it.revOf ? 'hot' : '') : null,
        tool('key', 'Keyframe', () => Keys.toggle('clip', it), it.keys ? 'hot' : ''),
        tool('person', 'Person', () => Sheets.person(it), it.cut ? 'hot' : ''),
        tool('filter', 'Filters', () => Sheets.filters(it)),
        tool('sparkle', 'Effects', () => Sheets.effects(it)),
        tool('wand', 'Animate', () => Sheets.animate(it)),
        tool('transition', 'Transition', () => Sheets.transition(App.p.clips.indexOf(it) || 1)),
        tool('reset', 'Reset fit', () => { commit(); delete it.zoom; delete it.x; delete it.y; delete it.rot; delete it.keys; changed(); }),
        tool('left', 'Move left', () => Edit.move(it, -1)),
        tool('right', 'Move right', () => Edit.move(it, 1)),
        tool('copy', 'Duplicate', () => Edit.duplicate()),
        tool('trash', 'Delete', () => Edit.remove(), 'danger'),
      );
    } else if (s.kind === 'text') {
      bar.append(
        tool('edit', 'Edit', () => Sheets.text(it)),
        tool('sparkle', 'Animate', () => Sheets.text(it, 'anim')),
        tool('split', 'Split', () => Edit.split()),
        tool('copy', 'Duplicate', () => Edit.duplicate()),
        tool('trash', 'Delete', () => Edit.remove(), 'danger'),
      );
    } else if (s.kind === 'audio') {
      bar.append(
        tool('volume', 'Volume', () => Sheets.volume(it)),
        tool('fade', 'Fade', () => Sheets.fade(it)),
        tool('dip', 'Dip', () => Sheets.dip(), App.p.duck ? 'hot' : ''),
        it.voice ? null : tool('beat', 'Beats', () => Sheets.beats(it)),
        tool('split', 'Split', () => Edit.split()),
        tool('copy', 'Duplicate', () => Edit.duplicate()),
        tool('trash', 'Delete', () => Edit.remove(), 'danger'),
      );
    } else if (s.kind === 'over') {
      const m = it.mediaId && Media.get(it.mediaId);
      bar.append(
        it.hide ? tool('edit', 'Look', () => Sheets.hideLook(it)) : tool('edit', 'Look', () => Sheets.overLook(it)),
        tool('follow', 'Follow', () => Follow.sheet(it), it.keys && it.keys.some((k) => k.lin) ? 'hot' : ''),
        tool('key', 'Keyframe', () => Keys.toggle('over', it), it.keys ? 'hot' : ''),
        m && m.kind === 'video' ? tool('volume', 'Volume', () => Sheets.volume(it)) : null,
        tool('split', 'Split', () => Edit.split()),
        tool('copy', 'Duplicate', () => Edit.duplicate()),
        tool('trash', 'Delete', () => Edit.remove(), 'danger'),
      );
    } else if (s.kind === 'fx') {
      bar.append(
        tool('sparkle', 'Change', () => Sheets.effects(null, it)),
        tool('split', 'Split', () => Edit.split()),
        tool('copy', 'Duplicate', () => Edit.duplicate()),
        tool('trash', 'Delete', () => Edit.remove(), 'danger'),
      );
    }
  },
};

// ---------- editing commands
const Edit = {
  // Swaps the clip's video or photo for another, keeping its place, length and everything done to it
  // (effects, look, speed, zoom, animation, transition). A video starts from the same point if it's
  // long enough, otherwise from its start; if it's shorter than the shot, the shot gets shorter.
  async replace(c) {
    const p = App.p;
    const files = await pickFiles($('#pickMedia'));
    if (!files.length) return;
    const [m] = (await importFiles(files.slice(0, 1), 'Adding the new clip')).filter((x) => x.kind !== 'audio');
    if (!m) { toast('That file can\u2019t replace a clip: pick a video or photo'); return; }
    const old = Media.get(c.mediaId);
    const need = c.out - c.in; // source seconds the shot uses
    const shown = clipLen(c); // how long it's on screen
    // A longer video: choose which part of it, the length staying the same.
    let from = null;
    if (m.kind === 'video' && m.duration > need + 0.05) {
      from = await Sheets.pickPart(m, need, c.in + need <= m.duration ? c.in : 0, shown);
      if (from == null) return;
    }
    commit();
    c.mediaId = m.id;
    let shorter = false;
    if (m.kind === 'image') { c.in = 0; c.out = shown * (c.speed || 1); } // the speed stays, for when a video goes back in
    else if (m.duration >= need) { c.in = from != null ? from : 0; c.out = c.in + need; }
    else { c.in = 0; c.out = m.duration; shorter = true; }
    if (p.problemMedia && old && p.problemMedia === old.id) delete p.problemMedia;
    if (m.kind === 'video') Media.strip(m).then(() => Timeline.render());
    changed();
    toast(shorter ? `Replaced. The new clip is shorter, so the shot is now ${fmt(clipLen(c), true)} long.` : `Replaced ${old ? old.name : 'the clip'} with ${m.name}, keeping its length and effects`, 4000);
  },

  split() {
    const p = App.p;
    const t = App.player.t;
    const s = App.sel;
    commit();
    if (!s || s.kind === 'clip') {
      const on = clipsAt(p, t);
      const hit = s ? on.find((x) => x.clip.id === s.id) || on[on.length - 1] : on[on.length - 1];
      if (!hit || hit.u < 0.1 || clipLen(hit.clip) - hit.u < 0.1) { History.past.pop(); toast('Move the playhead into the middle of a clip to split it'); return; }
      if (hasRamp(hit.clip)) { History.past.pop(); toast('Set the speed curve to Steady to split this clip'); return; }
      const a = hit.clip;
      const mid = placeAt(a, 'clip', hit.u);
      const b = { ...JSON.parse(JSON.stringify(a)), id: uid('c'), in: hit.src };
      delete b.transition; delete b.transitionType;
      a.out = hit.src;
      // Both halves keep moving the way they were.
      if (a.keys) {
        b.keys = [{ t: 0, ...mid }, ...a.keys.filter((k) => k.t > hit.u + 0.05).map((k) => ({ ...k, t: k.t - hit.u }))];
        a.keys = [...a.keys.filter((k) => k.t < hit.u - 0.05), { t: hit.u, ...mid }];
      }
      if (a.animOut) { b.animOut = a.animOut; delete a.animOut; }
      delete b.animIn;
      p.clips.splice(hit.i + 1, 0, b);
      select('clip', b.id);
    } else {
      const it = selected();
      const local = t - it.start;
      const trims = s.kind === 'audio' || s.kind === 'over';
      const len = trims ? it.out - it.in : it.dur;
      if (local < 0.1 || len - local < 0.1) { History.past.pop(); toast('Move the playhead over it to split it there'); return; }
      const b = { ...JSON.parse(JSON.stringify(it)), id: uid('x'), start: t };
      if (s.kind === 'over' && it.keys) {
        const mid = placeAt(it, 'over', local);
        b.keys = [{ t: 0, ...mid }, ...it.keys.filter((k) => k.t > local + 0.05).map((k) => ({ ...k, t: k.t - local }))];
        it.keys = [...it.keys.filter((k) => k.t < local - 0.05), { t: local, ...mid }];
      }
      if (s.kind === 'over') { delete b.animIn; delete it.animOut; }
      if (trims) { b.in = it.in + local; it.out = it.in + local; if (s.kind === 'audio') { it.fadeOut = 0; b.fadeIn = 0; } } else { b.dur = it.dur - local; it.dur = local; }
      listFor(p, s.kind).push(b);
      select(s.kind, b.id);
    }
    changed();
    buzz(15);
  },
  remove() {
    const p = App.p;
    const s = App.sel;
    if (!s) return;
    commit();
    const list = listFor(p, s.kind);
    const i = list.findIndex((x) => x.id === s.id);
    if (i >= 0) list.splice(i, 1);
    if (s.kind === 'clip' && p.clips[0]) { delete p.clips[0].transition; delete p.clips[0].transitionType; }
    select(null);
    changed();
  },
  duplicate() {
    const p = App.p;
    const s = App.sel;
    const it = selected();
    if (!it) return;
    commit();
    const b = { ...JSON.parse(JSON.stringify(it)), id: uid('x') };
    if (s.kind === 'clip') { delete b.lock; p.clips.splice(p.clips.indexOf(it) + 1, 0, b); } else {
      const len = lenOf(s.kind, it);
      b.start = it.start + len;
      listFor(p, s.kind).push(b);
    }
    select(s.kind, b.id);
    changed();
  },
  move(c, dir) {
    const p = App.p;
    const i = p.clips.indexOf(c);
    const j = i + dir;
    if (j < 0 || j >= p.clips.length) return;
    commit();
    p.clips.splice(i, 1);
    p.clips.splice(j, 0, c);
    if (p.clips[0]) { delete p.clips[0].transition; delete p.clips[0].transitionType; }
    changed();
    App.player.seek(clipStarts(p)[j] + 0.01);
  },
};

// ---------- touch on the preview: move, zoom and turn the selected clip or text
(function stageGestures() {
  const el = $('.stage-wrap');
  const pts = new Map();
  let start = null;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const ang = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
  // The selected thing as it looks right now (part-way between keyframes, maybe).
  const grab = () => {
    const it = selected();
    if (!it) return null;
    const k = App.sel.kind;
    const o = JSON.parse(JSON.stringify(it));
    return k === 'clip' || k === 'over' ? { ...o, ...placeAt(it, k, clamp(App.player.t - startOf(App.p, k, it), 0, lenOf(k, it))) } : o;
  };
  el.addEventListener('pointerdown', (e) => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    el.setPointerCapture(e.pointerId);
    const canvas = $('.preview-canvas');
    start = { moved: false, it: grab(), pts: new Map([...pts].map(([k, v]) => [k, { ...v }])), rect: canvas ? canvas.getBoundingClientRect() : null, snapped: false };
  });
  el.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId) || !start) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const it = selected();
    const s = App.sel;
    if (!it || !start.it || !start.rect || !s || !['clip', 'text', 'over'].includes(s.kind)) return;
    const P = [...pts.values()];
    const S = [...start.pts.values()];
    if (!S.length) return;
    const moved = Math.hypot(P[0].x - S[0].x, P[0].y - S[0].y);
    if (!start.moved && moved < 6 && P.length < 2) return;
    if (!start.moved) { start.moved = true; commit(); App.player.pause(); }
    const R = start.rect;
    const put = (v) => setPlace(it, s.kind, clamp(App.player.t - startOf(App.p, s.kind, it), 0, lenOf(s.kind, it)), v);
    const turn = (A, B) => {
      const r = Math.round(((start.it.rot || 0) + ((ang(A[0], A[1]) - ang(B[0], B[1])) * 180) / Math.PI) * 10) / 10;
      return Math.abs(r % 90) < 3 || Math.abs(r % 90) > 87 ? Math.round(r / 90) * 90 : r; // settles on straight
    };
    if (s.kind === 'clip') {
      if (P.length >= 2 && S.length >= 2) {
        const k = dist(P[0], P[1]) / Math.max(10, dist(S[0], S[1]));
        put({ zoom: clamp((start.it.zoom || 1) * k, 0.2, 6), rot: turn(P, S) });
      } else {
        const x = (start.it.x || 0) + (P[0].x - S[0].x) / R.width;
        const y = (start.it.y || 0) + (P[0].y - S[0].y) / R.height;
        put({ x: Math.abs(x) < 0.015 ? 0 : x, y: Math.abs(y) < 0.015 ? 0 : y });
      }
    } else if (s.kind === 'over') {
      if (P.length >= 2 && S.length >= 2) {
        put({ w: clamp(start.it.w * (dist(P[0], P[1]) / Math.max(10, dist(S[0], S[1]))), 0.04, 3), rot: turn(P, S) });
      } else {
        const x = clamp(start.it.x + (P[0].x - S[0].x) / R.width, -0.3, 1.3);
        const y = clamp(start.it.y + (P[0].y - S[0].y) / R.height, -0.3, 1.3);
        put({ x: Math.abs(x - 0.5) < 0.015 ? 0.5 : x, y: Math.abs(y - 0.5) < 0.015 ? 0.5 : y });
      }
    } else if (s.kind === 'text') {
      if (P.length >= 2 && S.length >= 2) {
        it.size = clamp((start.it.size || 6) * (dist(P[0], P[1]) / Math.max(10, dist(S[0], S[1]))), 2, 20);
      } else {
        it.offsetY = clamp((start.it.offsetY || 0) + (P[0].y - S[0].y) / R.height, -0.9, 0.9);
      }
    }
    changed({ timeline: false });
  });
  const end = (e) => {
    pts.delete(e.pointerId);
    if (!pts.size) {
      if (start && !start.moved && App.p) App.player.toggle();
      start = null;
    } else if (start) {
      start.pts = new Map([...pts].map(([k, v]) => [k, { ...v }]));
      start.it = grab() || start.it;
    }
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}());

// ---------- wiring
function hydrateIcons(root = document) {
  for (const i of $$('i[data-icon]', root)) { i.outerHTML = icon(i.dataset.icon, i.closest('.play-btn') ? 26 : 22); }
}

$('#play').addEventListener('click', () => { App.player.toggle(); updateTime(App.player.t); });
$('#undo').addEventListener('click', () => { const p = History.undo(App.p); if (p) { App.p = p; App.player.setProject(p); select(null); changed(); } });
$('#redo').addEventListener('click', () => { const p = History.redo(App.p); if (p) { App.p = p; App.player.setProject(p); select(null); changed(); } });
$('#edBack').addEventListener('click', goHome);
$('#edExport').addEventListener('click', () => Sheets.exportSheet());
$('#edAspect').addEventListener('click', () => Sheets.format());
$('#edName').addEventListener('click', () => Sheets.rename());
$('#homeAutoCut').addEventListener('click', () => Sheets.autocut(true));
$('#homeBoard').addEventListener('click', newBoard);

// The phone's back button: close what's open, then go home, then leave.
(function backButton() {
  const AppPlugin = nativePlugin('App');
  if (!AppPlugin) return;
  AppPlugin.addListener('backButton', () => {
    if (!$('#busy').hidden) return;
    if (Convert.close) { Convert.close(); return; }
    if (Voice.box) return;
    if (Film.on) { if (Film.leave) Film.leave(); return; }
    if (!$('#sheet').hidden) { closeSheet(); return; }
    if (App.sel) { select(null); return; }
    if (!$('#editor').hidden) { goHome(); return; }
    AppPlugin.exitApp();
  });
}());

$('#homeSettings').addEventListener('click', () => {
  openSheet('Settings', (body) => {
    const box = h('input', { type: 'checkbox', role: 'switch' });
    try { box.checked = localStorage.getItem('snippy.opening') !== 'false'; } catch { box.checked = true; }
    box.addEventListener('change', () => { try { localStorage.setItem('snippy.opening', String(box.checked)); } catch { /* not kept */ } });
    const lite = h('input', { type: 'checkbox', role: 'switch' });
    lite.checked = Previews.on();
    lite.addEventListener('change', () => { try { localStorage.setItem('snippy.lightPreview', String(lite.checked)); } catch { /* not kept */ } Previews.start(); });
    body.append(h('label', { class: 'switch-row' }, h('span', null, 'Opening animation', h('small', null, 'Plays when you open Snippy')), box),
      h('label', { class: 'switch-row' }, h('span', null, 'Smooth previews', h('small', null, 'Makes a small copy of big videos while you edit. Exports still use the full-quality originals.')), lite),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn', onClick: () => Log.sheet() }, h('span', { html: icon('flag', 18) }), 'Report a problem'), h('button', { class: 'btn', onClick: () => Convert.list() }, 'Which files work?')));
    const season = h('div', { 'data-seasonal-setting': '', style: 'margin-top:14px' });
    body.append(season);
    if (window.Seasonal) window.Seasonal.settings();
  });
});

// Android shows its own still picture of the logo while the app loads. It stays until this page has been
// drawn, with the logo in exactly the same place, so the animation carries straight on from it.
const Opening = {
  native() { return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.KeepAwake; },
  async show() {
    const K = this.native();
    if (!K || !K.drawn) return;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    try { const r = await K.drawn(); if (r && Number.isFinite(r.shift)) localStorage.setItem('snippy.splashShift', String(r.shift)); } catch { /* nothing to line up */ }
  },
};
if (!document.documentElement.classList.contains('no-splash')) Opening.show();

(async function start() {
  hydrateIcons();
  const cut = Log.unfinished();
  Log.add(`started ${APP_VERSION}`);
  if (cut) setTimeout(() => toast(`${cut.name} was cut short last time. If it keeps happening: Settings, Report a problem.`, 6000), 2600);
  const t0 = performance.now();
  await renderHome();
  $('#home').hidden = false;
  const wait = document.documentElement.classList.contains('no-splash') ? 0 : Math.max(0, 1800 - (performance.now() - t0));
  Opening.show();
  setTimeout(() => { $('#splash').classList.add('gone'); setTimeout(() => $('#splash').remove(), 400); }, wait);
  const shared = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SharedIn;
  if (shared) shared.addListener('files', () => { takeShared().catch((e) => toast(e.message || 'Those files couldn\u2019t be opened')); });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}());
