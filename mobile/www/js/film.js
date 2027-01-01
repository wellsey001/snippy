'use strict';
// Filming in Snippy: a camera with a teleprompter, a storyboard of scenes with several takes each,
// and videos made from a template.

const Film = {
  on: false,
  opt: { speed: 1, size: 26, face: 'user', count: 3 },
  load() { try { Object.assign(this.opt, JSON.parse(localStorage.getItem('snippy.film') || '{}')); } catch { /* the usual */ } },
  keep() { try { localStorage.setItem('snippy.film', JSON.stringify(this.opt)); } catch { /* not kept */ } },
  native() { return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.KeepAwake; },

  // The script first, then the camera. For a new clip in the project that's open.
  sheet() {
    const p = App.p;
    App.player.pause();
    openSheet('Film with a script', (b) => {
      const t = h('textarea', { class: 'input', rows: '7', placeholder: 'Type or paste what you want to say. It scrolls next to the camera while you film.', 'aria-label': 'Script' });
      t.value = p.script || '';
      t.addEventListener('input', () => { p.script = t.value; });
      b.append(t, h('p', { class: 'hint' }, 'Leave it empty to just film. The clip goes straight onto your timeline.'),
        h('button', { class: 'btn primary wide', onClick: async () => {
          p.script = t.value; closeSheet(true);
          const m = await this.open({ script: p.script, title: '' });
          if (m && App.p === p) placeClip(m);
        } }, h('span', { html: icon('film') }), 'Open the camera'));
    });
  },

  // Opens the camera. Gives the filmed clip (already in the project's media), or null.
  open({ script = '', title = '' }) {
    if (!navigator.mediaDevices || !window.MediaRecorder) { toast('This phone can\u2019t film inside Snippy'); return Promise.resolve(null); }
    this.load();
    const o = this.opt;
    const wide = ASPECTS[App.p.aspect].w > ASPECTS[App.p.aspect].h;
    App.player.pause();
    return new Promise((resolve) => {
      let stream = null; let mr = null; let state = 'idle'; let chunks = []; let t0 = 0; let raf = 0; let y = 0; let last = 0; let shot = null; let lock = null; let gen = 0;
      const video = h('video', { class: 'film-cam', playsinline: '', muted: '' }); video.muted = true; video.autoplay = true;
      const play = h('video', { class: 'film-cam film-play', playsinline: '', controls: '' }); play.hidden = true;
      const words = h('div', { class: 'film-words' }); words.textContent = script.trim();
      const prompter = h('div', { class: 'film-prompt' }, words);
      prompter.hidden = !script.trim();
      const count = script.trim().split(/\s+/).length;
      const big = h('div', { class: 'film-count', 'aria-live': 'assertive' }); big.hidden = true;
      const time = h('span', { class: 'film-time' }, title || 'Ready');
      const rec = h('button', { class: 'film-rec', 'aria-label': 'Record', onClick: () => (state === 'idle' ? begin() : state === 'rec' ? stop() : state === 'count' ? cancelCount() : null) }, h('i'));
      const flip = h('button', { class: 'film-btn', 'aria-label': 'Switch camera', html: icon('flip', 24), onClick: () => { o.face = o.face === 'user' ? 'environment' : 'user'; this.keep(); camera(); } });
      const set = h('button', { class: 'film-btn', 'aria-label': 'Script speed and size', html: icon('text', 24), onClick: () => { tune.hidden = !tune.hidden; } });
      const tune = h('div', { class: 'film-tune' },
        slider('Scroll speed', { min: 0.3, max: 2.5, step: 0.1, value: o.speed, format: (v) => `${v.toFixed(1)}\u00d7`, onInput: (v) => { o.speed = v; this.keep(); } }),
        slider('Text size', { min: 16, max: 44, step: 1, value: o.size, format: (v) => String(v), onInput: (v) => { o.size = v; words.style.fontSize = `${v}px`; this.keep(); } }));
      tune.hidden = true; set.hidden = prompter.hidden;
      words.style.fontSize = `${o.size}px`;
      const bar = h('div', { class: 'film-bar' }, flip, rec, set);
      const after = h('div', { class: 'film-after' }, h('button', { class: 'btn', onClick: () => again() }, 'Film again'), h('button', { class: 'btn primary', onClick: () => use() }, 'Use this one'));
      after.hidden = true;
      const box = h('div', { class: `film${wide ? ' wide' : ''}`, role: 'dialog', 'aria-label': 'Camera' }, video, play, prompter, big,
        h('div', { class: 'film-top' }, h('button', { class: 'film-btn', 'aria-label': 'Close the camera', html: icon('close', 24), onClick: () => leave() }), time, h('span', { class: 'film-btn' })), tune, bar, after);
      document.body.append(box);
      this.on = true;
      const K = this.native();
      if (wide && K && K.turn) K.turn({ wide: true }).catch(() => {});
      if (navigator.wakeLock) navigator.wakeLock.request('screen').then((l) => { lock = l; }).catch(() => {});

      const camera = async () => {
        const g = ++gen;
        if (stream) for (const t of stream.getTracks()) t.stop();
        stream = null;
        try {
          const s = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: o.face, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
            audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true },
          });
          if (g !== gen || !this.on) { for (const t of s.getTracks()) t.stop(); return; }
          stream = s; video.srcObject = s; video.classList.toggle('mirror', o.face === 'user');
          await video.play().catch(() => {});
        } catch (e) {
          Log.add('camera', e);
          toast(e && e.name === 'NotAllowedError' ? 'Snippy needs the camera and microphone to film. Allow them in your phone\u2019s settings: Apps, Snippy, Permissions.' : 'The camera couldn\u2019t be opened. Another app may be using it.', 6000);
          leave();
        }
      };
      const scroll = (now) => {
        raf = requestAnimationFrame(scroll);
        const dt = Math.min(0.1, (now - last) / 1000); last = now;
        if (state === 'rec') {
          y += (dt * o.speed * words.offsetHeight) / Math.max(4, count / 2.4); // 1x is an ordinary talking pace
          y = Math.min(y, Math.max(0, words.offsetHeight - 10));
          words.style.transform = `translateY(${-y}px)`;
          time.textContent = fmt((performance.now() - t0) / 1000);
        }
      };
      // While filming, the script can be dragged to catch up or slow down.
      let drag = null;
      prompter.addEventListener('pointerdown', (e) => { drag = { y: e.clientY, from: y }; prompter.setPointerCapture(e.pointerId); });
      prompter.addEventListener('pointermove', (e) => { if (!drag) return; y = clamp(drag.from + drag.y - e.clientY, 0, Math.max(0, words.offsetHeight - 10)); words.style.transform = `translateY(${-y}px)`; });
      for (const ev of ['pointerup', 'pointercancel']) prompter.addEventListener(ev, () => { drag = null; });

      const kinds = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1,opus', 'video/mp4', 'video/webm;codecs=h264,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
      const begin = async () => {
        if (!stream) return;
        state = 'count'; tune.hidden = true; box.classList.add('busy');
        for (let n = o.count; n > 0; n--) { big.hidden = false; big.textContent = String(n); buzz(); await sleep(800); if (state !== 'count') return; }
        big.hidden = true;
        const type = kinds.find((k) => MediaRecorder.isTypeSupported(k));
        chunks = [];
        try {
          mr = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 14e6, audioBitsPerSecond: 160000 });
          mr.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
          mr.start(1000);
        } catch (e) { Log.add('film', e); toast('Filming couldn\u2019t start on this phone'); state = 'idle'; box.classList.remove('busy'); return; }
        state = 'rec'; t0 = performance.now(); y = 0;
        rec.classList.add('on'); rec.setAttribute('aria-label', 'Stop');
      };
      const cancelCount = () => { state = 'idle'; big.hidden = true; box.classList.remove('busy'); };
      const stop = async () => {
        if (state !== 'rec') return;
        state = 'saving';
        const done = new Promise((r) => { mr.onstop = r; });
        if (mr.state !== 'inactive') { mr.stop(); await done; }
        rec.classList.remove('on'); rec.setAttribute('aria-label', 'Record');
        const type = (mr.mimeType || 'video/mp4').split(';')[0];
        shot = new Blob(chunks, { type }); chunks = [];
        state = 'look';
        play.src = URL.createObjectURL(shot); play.hidden = false; video.hidden = true; prompter.hidden = true;
        bar.hidden = true; after.hidden = false; time.textContent = 'How was that?';
        play.play().catch(() => {});
      };
      const again = () => {
        URL.revokeObjectURL(play.src); play.removeAttribute('src'); play.load(); play.hidden = true; shot = null;
        video.hidden = false; prompter.hidden = !script.trim(); bar.hidden = false; after.hidden = true;
        y = 0; words.style.transform = ''; time.textContent = title || 'Ready'; box.classList.remove('busy'); state = 'idle';
      };
      const close = () => {
        this.on = false; gen++; cancelAnimationFrame(raf);
        if (stream) for (const t of stream.getTracks()) t.stop();
        if (play.src) URL.revokeObjectURL(play.src);
        if (lock) lock.release().catch(() => {});
        if (wide && K && K.turn) K.turn({ wide: false }).catch(() => {});
        box.remove(); this.leave = null;
      };
      const leave = async () => {
        if (state === 'rec') { await stop(); return; } // never throws away a take by accident
        state = 'closed'; close(); resolve(null);
      };
      const use = async () => {
        const blob = shot; state = 'closed'; close();
        Busy.show('Saving your clip', '', { cancel: false });
        try {
          const d = new Date();
          const n = `Filmed ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}.${String(d.getMinutes()).padStart(2, '0')}.${String(d.getSeconds()).padStart(2, '0')}`;
          const m = await Media.add(new File([blob], `${n}.${/webm/.test(blob.type) ? 'webm' : 'mp4'}`, { type: blob.type }));
          m.taken = Date.now(); await Store.putMedia(m);
          resolve(m);
        } catch (e) { console.error('film', e); toast(`The clip couldn\u2019t be saved: ${e.message}`, 5000); resolve(null); } finally { Busy.hide(); }
      };
      this.leave = leave;
      last = performance.now(); raf = requestAnimationFrame(scroll);
      camera();
    });
  },
};

// Puts a clip in after the one under the playhead.
function placeClip(m) {
  const p = App.p;
  commit();
  let at = p.clips.length;
  if (p.clips.length) { const on = clipsAt(p, App.player.t); if (on.length) at = on[on.length - 1].i + 1; }
  const c = clipFor(m);
  p.clips.splice(at, 0, c);
  select('clip', c.id);
  changed();
  App.player.seek(clipStarts(p)[at] + 0.01);
  if (m.kind === 'video') Media.strip(m).then(() => Timeline.render());
}

// ---------- storyboard: the video planned as scenes, each with its takes
const BOARD_STARTS = {
  Blank: [['', '']],
  Talking: [['Hook', 'Say the most surprising part first, in one sentence.'], ['Who you are', ''], ['Point 1', ''], ['Point 2', ''], ['Point 3', ''], ['Ending', 'Say what to do next: follow, comment, or try it.']],
  'How to': [['What we\u2019re making', 'Show the finished thing.'], ['What you need', ''], ['Step 1', ''], ['Step 2', ''], ['Step 3', ''], ['The result', '']],
  'Day out': [['Setting off', ''], ['Arriving', ''], ['The best bit', ''], ['Food', ''], ['Heading home', '']],
  Review: [['The verdict in one line', ''], ['What it is', ''], ['What\u2019s good', ''], ['What\u2019s not', ''], ['Worth it?', '']],
};
const Board = {
  scene: (title = '', script = '') => ({ id: uid('s'), title, script, takes: [], pick: null }),
  save() { clearTimeout(this.t); this.t = setTimeout(saveProject, 300); },

  open(at = 0) {
    const p = App.p;
    App.player.pause();
    if (!p.board) {
      openSheet('Storyboard', (b) => {
        b.append(h('p', { class: 'hint' }, 'Plan your video as a list of scenes. Film each one, as many times as you like, pick the best takes, and Snippy puts them together.'),
          field('Start with', h('div', { class: 'chips' }, ...Object.keys(BOARD_STARTS).map((k) => h('button', { class: 'chip', onClick: () => { p.board = { scenes: BOARD_STARTS[k].map((x) => this.scene(...x)) }; this.save(); this.open(); } }, k)))));
      });
      return;
    }
    const scenes = p.board.scenes;
    openSheet('Storyboard', (b) => {
      const list = h('div', { class: 'board' });
      const draw = () => {
        list.textContent = '';
        scenes.forEach((s, i) => {
          const name = h('input', { class: 'input', type: 'text', value: s.title, placeholder: `Scene ${i + 1}`, 'aria-label': `Name of scene ${i + 1}` });
          name.addEventListener('input', () => { s.title = name.value; this.save(); });
          const script = h('textarea', { class: 'input', rows: '2', placeholder: 'What happens, or what you\u2019ll say (it scrolls while you film)', 'aria-label': `Script for scene ${i + 1}` });
          script.value = s.script;
          script.addEventListener('input', () => { s.script = script.value; this.save(); });
          const takes = h('div', { class: 'takes' }, ...s.takes.map((id, k) => {
            const m = Media.get(id); if (!m) return null;
            return h('button', { class: 'take', 'aria-pressed': String(s.pick === id), 'aria-label': `Take ${k + 1}${s.pick === id ? ', picked' : ''}`, style: { backgroundImage: m.thumb ? `url(${m.thumb})` : 'none' }, onClick: () => this.compare(s, i, k) }, h('small', null, `${k + 1}`));
          }).filter(Boolean),
          h('button', { class: 'take add', 'aria-label': `Film scene ${i + 1}`, onClick: () => this.film(s, i) }, h('span', { html: icon('film', 22) }), h('small', null, 'Film')),
          h('button', { class: 'take add', 'aria-label': `Add a clip to scene ${i + 1}`, onClick: () => this.addTo(s) }, h('span', { html: icon('plus', 22) }), h('small', null, 'Add')));
          const move = (d) => { const j = i + d; if (j < 0 || j >= scenes.length) return; scenes.splice(i, 1); scenes.splice(j, 0, s); this.save(); draw(); };
          list.append(h('div', { class: 'scene' }, h('div', { class: 'scene-top' }, h('b', { class: s.pick ? 'got' : '' }, String(i + 1)), name,
            h('button', { class: 'icon-btn', 'aria-label': `Move scene ${i + 1} up`, disabled: i === 0 || undefined, html: icon('up', 18), onClick: () => move(-1) }),
            h('button', { class: 'icon-btn', 'aria-label': `Remove scene ${i + 1}`, html: icon('trash', 18), onClick: () => {
              scenes.splice(i, 1); this.save(); draw();
              toast(s.takes.length ? 'Scene removed. Its takes stay on the timeline if you\u2019ve built the video.' : 'Scene removed');
            } })), script, takes));
        });
        const got = scenes.filter((s) => s.pick && Media.get(s.pick)).length;
        go.disabled = !got;
        count.textContent = got ? `${got} of ${scenes.length} scene${scenes.length === 1 ? '' : 's'} ready` : 'Film or add a clip for a scene to begin';
      };
      const count = h('p', { class: 'hint' });
      const go = h('button', { class: 'btn primary wide', onClick: () => { closeSheet(true); this.build(); } }, h('span', { html: icon('board') }), 'Put the video together');
      draw();
      b.append(list, h('button', { class: 'btn wide', onClick: () => { scenes.push(this.scene()); this.save(); draw(); } }, h('span', { html: icon('plus', 18) }), 'Add a scene'), count, go);
      if (at) requestAnimationFrame(() => { if (list.children[at]) list.children[at].scrollIntoView({ block: 'center' }); });
    }, { tall: true });
  },

  add(s, m) { s.takes.push(m.id); s.pick = m.id; this.save(); },
  async film(s, i) {
    closeSheet(true);
    const m = await Film.open({ script: s.script, title: s.title || `Scene ${i + 1}` });
    if (m) this.add(s, m);
    this.open(i);
  },
  async addTo(s) {
    const ms = (await importFiles(await pickFiles($('#pickMedia')))).filter((m) => m.kind !== 'audio');
    for (const m of ms) this.add(s, m);
    if (ms.length) { s.pick = ms[0].id; this.open(App.p.board.scenes.indexOf(s)); }
  },

  // The takes of a scene, one at a time, to choose between.
  compare(s, i, k) {
    openSheet(`${s.title || `Scene ${i + 1}`}: take ${k + 1} of ${s.takes.length}`, (b) => {
      const m = Media.get(s.takes[k]);
      const el = m.kind === 'image' ? h('img', { class: 'take-big', alt: '' }) : h('video', { class: 'take-big', playsinline: '', controls: '', loop: '' });
      Media.previewUrl(m.id).then((u) => { el.src = u; if (el.play) el.play().catch(() => {}); });
      const n = s.takes.length;
      b.append(el,
        n > 1 ? h('div', { class: 'btn-row' }, h('button', { class: 'btn', onClick: () => this.compare(s, i, (k + n - 1) % n) }, 'Previous take'), h('button', { class: 'btn', onClick: () => this.compare(s, i, (k + 1) % n) }, 'Next take')) : null,
        h('button', { class: 'btn primary wide', onClick: () => { s.pick = m.id; this.save(); this.open(i); } }, s.pick === m.id ? 'Keep using this take' : 'Use this take'),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn', onClick: () => this.open(i) }, 'Back'),
          h('button', { class: 'btn', style: { color: '#fca5a5' }, onClick: () => { s.takes.splice(k, 1); if (s.pick === m.id) s.pick = s.takes[s.takes.length - 1] || null; this.save(); if (s.takes.length) this.compare(s, i, Math.min(k, s.takes.length - 1)); else this.open(); } }, 'Delete take')));
    }, { tall: true });
  },

  // The picked takes, in order. Scenes already on the timeline keep their edits unless another take was picked.
  async build() {
    const p = App.p;
    await Versions.keep(p, 'Before the storyboard');
    const picks = p.board.scenes.filter((s) => s.pick && Media.get(s.pick));
    if (!picks.length) return;
    Busy.show('Putting it together', '', { cancel: false });
    try {
      const made = [];
      for (const s of picks) {
        const have = p.clips.filter((c) => c.scene === s.id);
        if (have.length && have.every((c) => c.mediaId === s.pick || (c.revOf && c.revOf.mediaId === s.pick) || c.sceneTake === s.pick)) { made.push(...have); continue; }
        const m = Media.get(s.pick);
        const c = { ...clipFor(m), scene: s.id, sceneTake: s.pick };
        // The wait before the first word and after the last one is trimmed off.
        if (m.kind === 'video') {
          const talk = await Media.speech(m).catch(() => []);
          if (talk.length) { const a = Math.max(0, talk[0][0] - 0.25); const b = Math.min(m.duration, talk[talk.length - 1][1] + 0.35); if (b - a > 0.8) { c.in = a; c.out = b; } }
        }
        made.push(c);
      }
      const others = p.clips.filter((c) => !c.scene);
      commit();
      p.clips = [...made, ...others];
      if (p.clips[0]) { delete p.clips[0].transition; delete p.clips[0].transitionType; }
      select(null); App.player.seek(0); changed();
      for (const c of made) { const m = Media.get(c.mediaId); if (m.kind === 'video') Media.strip(m).then(() => Timeline.render()); }
      toast(`${picks.length} scene${picks.length === 1 ? '' : 's'} put together${others.length ? '. Your other clips come after them' : ''}.`, 3500);
    } finally { Busy.hide(); }
  },
};

// A new project that starts with the storyboard.
async function newBoard() {
  openSheet('Plan a video', (b) => {
    b.append(h('p', { class: 'hint' }, 'Write a list of scenes, film them with your script on screen, and Snippy puts the best takes together.'),
      field('Shape', h('div', { class: 'chips' }, ...Object.keys(ASPECTS).map((a) => h('button', { class: 'chip', onClick: async () => {
        closeSheet(true);
        const p = newProject(a);
        await Store.putProject({ id: p.id, name: p.name, aspect: p.aspect, updated: Date.now(), thumb: null, data: p });
        await openProject(p);
        Board.open();
      } }, a)))));
  });
}

// ---------- templates: the same ready-made styles as the desktop app
Sheets.templates = function templates() {
  const p = App.p;
  const visual = [...new Set([...p.clips.map((c) => (c.revOf ? c.revOf.mediaId : c.mediaId)), ...(p.autoPicks || [])])].map(Media.get).filter((m) => m && m.kind !== 'audio' && !m.plain);
  if (!visual.length) { toast('Add your videos and photos first'); return; }
  const song = p.audio.map((a) => !a.voice && Media.get(a.mediaId)).find(Boolean) || null;
  const st = { id: 'quick', title: '', len: song ? 30 : 0 };
  openSheet('Templates', (b) => {
    const grid = h('div', { class: 'tpl-grid' });
    for (const t of VIDEO_TEMPLATES) {
      grid.append(h('button', { class: 'tpl', 'aria-pressed': String(t.id === st.id), onClick: (e) => { if (t.recap) { Sheets.recap(false, { from: 'templates' }); return; } st.id = t.id; for (const x of grid.children) x.setAttribute('aria-pressed', 'false'); e.currentTarget.setAttribute('aria-pressed', 'true'); } },
        h('span', { style: { background: t.swatch } }), h('b', null, t.name), h('small', null, t.desc)));
    }
    const title = h('input', { class: 'input', type: 'text', maxlength: '60', placeholder: 'Optional', 'aria-label': 'Title' });
    title.addEventListener('input', () => { st.title = title.value; });
    b.append(grid, field('Title at the start', title),
      field('Length', chips([...(song ? [['999', 'Fit the song']] : [['0', 'Fit my clips']]), ['15', '15 s'], ['30', '30 s'], ['60', '1 min']], String(st.len), (v) => { st.len = Number(v); })),
      h('button', { class: 'btn primary wide', onClick: () => { closeSheet(true); fromTemplate(VIDEO_TEMPLATES.find((t) => t.id === st.id), visual, song, st); } }, h('span', { html: icon('wand') }), 'Make my video'),
      h('p', { class: 'hint' }, `Uses your ${visual.length} clip${visual.length === 1 ? '' : 's'} in order${song ? `, cut to ${song.name}` : '. Add music first to cut to its beat'}. It replaces what\u2019s on your timeline; undo brings it back.`));
  }, { tall: true });
};
async function fromTemplate(tpl, ms, song, { title, len }) {
  const p = App.p;
  App.player.pause();
  Busy.show(tpl.name, song ? 'Listening for the beat\u2026' : '', { cancel: false });
  try {
    await Versions.keep(p, `Before the ${tpl.name} template`);
    let beats = null; let bpm = tpl.bpm;
    if (song) { const r = await Media.beats(song); if (r.beats.length > 4) { beats = r.beats; bpm = r.bpm || bpm; } }
    if (App.p !== p) return;
    const first = beats ? beats[0] : 0;
    // Without a song, every clip gets a turn.
    const per = (60 / bpm) * tpl.pattern.reduce((a, b) => a + b, 0) / tpl.pattern.length;
    let max = len || clamp(ms.length * per * 1.05 + 0.1, 5, 90);
    if (song) max = Math.min(max, Math.max(5, song.duration - first));
    let slots = templateSlots({ beats: beats && beats.map((x) => x - first), bpm, pattern: tpl.pattern, maxLen: max });
    if (!slots.length) slots = [Math.min(max, 4)];
    const trans = slots.map((d, i) => { if (!i) return [null, 0]; const [type, tl] = tpl.trans[(i - 1) % tpl.trans.length]; return type ? [type, Math.min(tl, slots[i - 1] * 0.4, d * 0.4)] : [null, 0]; });
    const uses = new Map(); const all = slots.map((_, i) => ms[i % ms.length]);
    const clips = slots.map((d, i) => {
      const m = all[i]; const k = uses.get(m.id) || 0; uses.set(m.id, k + 1);
      const c = clipFor(m); if (tpl.look !== 'none') c.look = tpl.look; if (tpl.fx) c.fx = tpl.fx;
      if (m.kind === 'image') { c.in = 0; c.out = d; return c; }
      // Too short for its place, with the transitions either side: all of it, slowed down to fill it.
      const need = d + trans[i][1] / 2 + (trans[i + 1] ? trans[i + 1][1] / 2 : 0);
      if (m.duration < need + 0.02) { c.in = 0; c.out = m.duration; c.speed = Math.max(0.2, m.duration / need); c.full = true; return c; }
      const n = all.filter((x) => x === m).length; const room = Math.max(0, m.duration - d);
      c.in = n > 1 ? (room * k) / (n - 1) : Math.min(room, m.duration * 0.15); c.out = Math.min(m.duration, c.in + d);
      return c;
    });
    const T = { cross: 'fade', push: 'slide', glitch: 'flash', spin: 'zoom' };
    clips.forEach((c, i) => {
      if (!i) return;
      const [type, ov] = trans[i]; if (!type) return;
      const half = ov / 2;
      c.transition = Number(ov.toFixed(3)); c.transitionType = T[type] || type;
      // Centred on the beat: the clip before runs on by half of it, and this one starts half of it early.
      const prev = clips[i - 1]; const pm = Media.get(prev.mediaId); const cm = Media.get(c.mediaId);
      if (pm.kind === 'image') prev.out += half; else if (!prev.full) { const over = Math.max(0, prev.out + half * prev.speed - pm.duration); prev.in = Math.max(0, prev.in - over); prev.out = Math.min(pm.duration, prev.out + half * prev.speed); }
      if (cm.kind === 'image') c.out += half; else if (!c.full) { const q = half * c.speed; const short = Math.max(0, q - c.in); c.in = Math.max(0, c.in - q); c.out = Math.min(cm.duration, c.out + short); }
    });
    clips.forEach((c, i) => {
      delete c.full;
      const d = clipLen(c); const still = { x: 0, y: 0, rot: 0 };
      if (tpl.move === 'punch') c.keys = [{ t: 0, zoom: 1.18, ...still }, { t: Math.min(0.35, d / 2), zoom: 1, ...still }];
      else if (tpl.move === 'drift' || tpl.move === 'kenburns') {
        const z0 = i % 2 ? 1.14 : 1; const z1 = i % 2 ? 1 : 1.14; const px = tpl.move === 'kenburns' ? (i % 3 - 1) * 0.5 : 0;
        c.keys = [{ t: 0, zoom: z0, ...still, x: ((z0 - 1) * px) / 2 }, { t: Number(d.toFixed(3)), zoom: z1, ...still, x: (-(z1 - 1) * px) / 2 }];
      }
    });
    commit();
    p.autoPicks = ms.map((m) => m.id);
    p.clips = clips; p.texts = []; p.effects = []; p.overlays = [];
    p.audio = [];
    const total = videoLen(p);
    if (song) {
      const lead = beats ? Math.min(first, CUT_LEAD) : 0;
      p.audio.push({ id: uid('a'), mediaId: song.id, start: beats ? Number((CUT_LEAD - lead).toFixed(3)) : 0, in: first - lead, out: Math.min(song.duration, first - lead + total), volume: 0.85, fadeIn: 0, fadeOut: Math.min(2, total / 4), beats: beats || undefined, bpm });
      for (const c of clips) c.volume = 0.25;
    }
    if (title.trim()) p.texts.push({ id: uid('t'), kind: 'text', text: title.trim(), start: 0, dur: Math.min(3, total, slots[0] + (slots[1] || 0) + (slots[2] || 0)), size: 10, position: 'center', offsetY: 0, color: '#FFFFFF', font: 'default', anim: tpl.titleAnim, out: 'fade', loop: 'none', wordFx: 'none', hlColor: '#FFD84D', highlight: false, box: false, caps: false, align: 'center' });
    if (tpl.stickers) {
      const s = clipStarts(p); const E = ['\u{1F525}', '\u{1F4A5}', '\u26A1'];
      clips.forEach((c, i) => { if (i % 4 === 2) p.overlays.push({ id: uid('o'), emoji: E[(i >> 2) % 3], start: s[i], in: 0, out: Math.min(1.2, clipLen(c)), x: i % 8 === 2 ? 0.3 : 0.7, y: 0.3, w: 0.26, rot: i % 8 === 2 ? -8 : 8, opacity: 1, volume: 1, animIn: { id: 'pop', d: 0.25 } }); });
    }
    select(null); App.player.seek(0); changed();
    toast(`${tpl.name}: ${clips.length} shots${song ? ' on the beat' : ''}. Not right? Try another template, or undo.`, 4000);
  } catch (e) { console.error('template', e); toast(`That didn\u2019t work: ${e.message}`); } finally { Busy.hide(); }
}
