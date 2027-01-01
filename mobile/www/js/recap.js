'use strict';
// Recap, the other half of Auto edit: a year, a month, a trip, in date order (the plan itself is shared/recap.js).

const Recap = {
  // A plain black picture the shape of the project, made once.
  async black(p) {
    const a = ASPECTS[p.aspect]; const name = `Black screen ${a.w}x${a.h}.png`;
    const have = [...Media.items.values()].find((m) => m.name === name); if (have) return have;
    const cv = document.createElement('canvas'); cv.width = a.w; cv.height = a.h; const g = cv.getContext('2d', { alpha: false }); g.fillStyle = '#000'; g.fillRect(0, 0, a.w, a.h);
    const m = await Media.add(new File([await new Promise((r) => { cv.toBlob(r, 'image/png'); })], name, { type: 'image/png' }));
    m.plain = true; await Store.putMedia(m);
    return m;
  },
  // Where the song kicks in.
  async drop(song, need) {
    const buf = await Media.audioBuffer(song); if (!buf) return 0;
    const x = Media.mono(buf, 8000); const n = 2000; const lv = [];
    for (let i = 0; i + n <= x.length; i += n) { let s = 0; for (let k = i; k < i + n; k++) s += x[k] * x[k]; lv.push(Math.sqrt(s / n)); }
    return SnippyRecap.dropAt(lv, 0.25, need);
  },

  async make(st, p) {
    const ms = st.picks.map(Media.get).filter(Boolean);
    Busy.show('Recap', 'Putting everything in date order\u2026'); Previews.hold(true);
    const check = () => { if (Busy.cancelled) throw new Error('cancelled'); };
    try {
      if (p) await Versions.keep(p, 'Before the recap');
      let beats = null; let bpm = 120; let from = 0;
      if (st.song) {
        Busy.update(0.03, 'Listening for where the song kicks in\u2026');
        const r = await Media.beats(st.song); if (r.beats && r.beats.length > 8) { beats = r.beats; bpm = r.bpm || bpm; }
        from = st.from != null ? st.from : await this.drop(st.song, Math.min(st.song.duration * 0.6, st.len || Math.min(60, ms.length * 0.6)));
      }
      const items = []; let nodate = 0; let missed = 0;
      for (const [i, m] of ms.entries()) {
        check();
        Busy.update(0.08 + (0.85 * i) / ms.length, `Looking at ${i + 1} of ${ms.length}\u2026`);
        const t = await Media.dateOf(m).catch(() => null); if (t == null) nodate++;
        let best = null;
        if (m.kind === 'video' && m.duration < 180) { try { const r = await Media.liveliness(m); best = SnippyRecap.bestIn(r.score, r.step, 0.7); } catch (e) { missed++; Log.add('recap: looking at', m.name, e); } }
        items.push({ id: m.id, kind: m.kind, duration: m.duration, t, best });
      }
      check();
      const { from: at, shots } = SnippyRecap.plan({ items, beats, bpm, from, song: st.song ? st.song.duration : 0, len: st.len, slack: st.from != null ? 0.12 : 0.3 });
      const q = p || newProject(st.aspect || '9:16');
      const black = await this.black(q);
      // The opening is as long as what's said over it.
      let intro = st.voice === 'record' ? 5 : 3.4; let said = null;
      if (st.voice === 'file' && st.sound) {
        const talk = await Media.speech(st.sound).catch(() => []);
        const a = talk.length ? Math.max(0, talk[0][0] - 0.15) : 0; let b = talk.length ? talk[0][1] : Math.min(6, st.sound.duration);
        for (const [s, e] of talk) if (s - b < 1.6 && e - a < 9) b = Math.max(b, e);
        said = { a, b: Math.min(st.sound.duration, b + 0.25) }; intro = Math.max(2, said.b - said.a + 0.3);
      }
      if (p) commit();
      const cut = (m, a, d) => ({ ...clipFor(m), in: a, out: m.kind === 'image' ? d : Math.min(m.duration, a + d) });
      const OUT = st.end ? 2.2 : 0;
      q.clips = [cut(black, 0, intro), ...shots.map((s) => {
        const m = Media.get(s.id); const c = cut(m, s.in, s.dur);
        if (m.kind === 'video' && c.out - c.in < s.dur - 0.02) c.speed = Math.max(0.25, (c.out - c.in) / s.dur);
        c.volume = st.song ? 0 : 0.6; return c;
      }), ...(OUT ? [cut(black, 0, OUT)] : [])];
      q.overlays = []; q.effects = []; q.texts = []; q.audio = []; q.endFade = 0;
      const total = videoLen(q);
      if (st.song) {
        // It creeps in quietly under the words, then kicks in on the first picture.
        const lead = Math.min(intro, at); const base = { mediaId: st.song.id, fadeIn: 0, fadeOut: 0, beats: beats || undefined, bpm };
        if (lead > 0.3) q.audio.push({ ...base, id: uid('a'), start: intro - lead, in: at - lead, out: at, volume: st.voice === 'none' ? 0.3 : 0.12, fadeIn: Math.min(1, lead / 2) });
        q.audio.push({ ...base, id: uid('a'), start: intro + CUT_LEAD, in: at, out: Math.min(st.song.duration, at + total - intro - CUT_LEAD), volume: 1, fadeOut: OUT || 1 });
      }
      if (said) q.audio.push({ id: uid('a'), mediaId: st.sound.id, start: 0.15, in: said.a, out: said.b, volume: 1, fadeIn: 0, fadeOut: 0.1, voice: true });
      const words = (text, start, dur, x) => q.texts.push({ id: uid('t'), kind: 'text', text, start, dur, size: 5.2, position: 'center', offsetY: 0, color: '#FFFFFF', font: 'default', anim: 'fade', out: 'none', loop: 'none', wordFx: 'none', hlColor: '#FFD84D', highlight: false, box: false, caps: false, align: 'center', ...x });
      if (st.line.trim()) words(st.line.trim(), 0.2, intro - 0.2, { anim: 'typewriter' });
      if (OUT) words(st.end, total - OUT + 0.3, OUT - 0.3);
      if (st.months) for (const m of SnippyRecap.months(shots, intro)) words(m.text, m.start, m.dur, { size: 4.2, position: 'bottom', offsetY: -0.06, anim: 'none' });
      q.autoPicks = ms.map((m) => m.id);
      if (!p) { q.name = st.name || 'Recap'; await Store.putProject({ id: q.id, name: q.name, aspect: q.aspect, updated: Date.now(), thumb: ms[0].thumb, data: { ...q, media: mediaIn(q) } }); await openProject(q); }
      const now = App.p;
      if (st.fill) fillFrame(true);
      select(null); App.player.seek(0); changed(); Busy.hide();
      const notes = [nodate ? `${nodate} had no date, so ${nodate === 1 ? 'it\u2019s' : 'they\u2019re'} at the end` : '', missed ? `${missed} couldn\u2019t be checked for its best moment` : ''].filter(Boolean).join('. ');
      toast(`${shots.length} shots, ${fmt(total)}.${notes ? ` ${notes}.` : ' Tap any shot to swap it with Replace.'}`, 5000);
      if (st.voice === 'record' && App.p === now) { App.player.seek(0.1); toast('Say your line after the countdown, then tap the button to stop.', 5000); Voice.record(true).catch((e) => { Voice.end(); toast(e.message, 5000); }); }
    } catch (e) {
      Busy.hide();
      if (e.message !== 'cancelled') { console.error('recap', e); toast(`Couldn\u2019t make the recap: ${e.message}`, 5000); }
    } finally { Previews.hold(false); }
  },
};

Sheets.recap = function recap(fromHome = false, carry = {}) {
  const p = fromHome ? null : App.p;
  const mine = p ? [...new Set([...(p.autoPicks || []), ...p.clips.map((c) => (c.revOf ? c.revOf.mediaId : c.mediaId))])].filter((id) => { const m = Media.get(id); return m && m.kind !== 'audio' && !m.plain; }) : [];
  const song = p ? p.audio.filter((a) => !a.voice).map((a) => Media.get(a.mediaId)).find(Boolean) || null : null;
  const st = { picks: carry.picks || mine, song: carry.song || (p && p.autoSong && Media.get(p.autoSong)) || song, from: null, of: 'year', about: SnippyRecap.about([]), line: '', name: '', voice: 'none', sound: null, len: 0, end: 'goodnight.', months: false, fill: true, aspect: '9:16' };
  if (App.player) App.player.pause();
  let make = () => {};
  const occ = () => SnippyRecap.occasions(st.about).find((o) => o.id === st.of);
  openSheet(carry.from === 'templates' ? 'Recap' : 'Auto edit', (b) => {
    const count = h('small'); const add = h('button', { class: 'song', onClick: async () => {
      const got = (await importFiles(await pickFiles($('#pickMedia')))).filter((m) => m.kind !== 'audio');
      st.picks = [...new Set([...st.picks, ...got.map((m) => m.id)])]; show(); guess();
    } }, h('span', { html: icon('image', 26) }), h('span', null, h('b', null, 'Photos and videos'), count));
    const songBtn = h('button', { class: 'song' }); const kick = h('div');
    const show = () => {
      const n = st.picks.length;
      count.textContent = n ? `${n} added \u00b7 tap to add more${n < 24 ? ' (around 35 works best)' : ''}` : 'Choose your favourites. Around 35 works best, or about 3 a month for a year.';
      songBtn.innerHTML = ''; songBtn.append(h('span', { html: icon('music', 26) }), h('span', null, h('b', null, st.song ? st.song.name : 'Choose a song'), h('small', null, st.song ? `${fmt(st.song.duration)} \u00b7 tap to change` : 'The cuts follow its beat')));
      kick.textContent = '';
      if (st.song && st.song.duration > 20) kick.append(field('The pictures start', chips([['auto', 'Where it kicks in'], ['pick', st.from != null ? `At ${fmt(st.from)}` : 'I\u2019ll choose']], st.from == null ? 'auto' : 'pick', async (v) => {
        if (v === 'auto') { st.from = null; show(); return; }
        const r = await Sheets.cropSong(st.song, { keep: true, init: st.from != null ? { a: st.from, b: st.song.duration } : null, title: 'Where should the pictures start?', hint: 'Drag the first handle to the big moment. Tap the song to listen.', whole: 'Find it for me', crop: 'Start here' });
        st.from = r && r !== 'whole' ? r.a : r === 'whole' ? null : st.from; show();
      })));
    };
    songBtn.addEventListener('click', async () => { const [m] = await importFiles(await pickFiles($('#pickAudio')), 'Adding your song'); if (m) { st.song = m; st.from = null; show(); } });
    show();
    const line = h('textarea', { class: 'input', rows: '3', maxlength: '120', 'aria-label': 'Opening line' }); line.addEventListener('input', () => { st.line = line.value; typed = true; });
    line.placeholder = 'and with that,\n\u2026\ncomes to an end';
    // The opening words follow what it's a recap of, until they're typed over.
    let typed = false; let chosen = false; const ofBox = h('div'); const endBox = h('div');
    const own = h('input', { class: 'input', type: 'text', maxlength: '60', value: st.end, 'aria-label': 'Closing words' }); own.addEventListener('input', () => { st.end = own.value.trim(); });
    const drawOf = () => {
      const o = occ();
      if (!typed) { st.line = o.line; line.value = o.line; }
      st.name = { year: `${st.about.year} recap`, month: st.about.month ? `${st.about.month} recap` : 'Month recap', season: `${st.about.year} season recap`, trip: 'Trip recap', party: 'Event recap', own: 'Recap' }[st.of];
      ofBox.textContent = ''; ofBox.append(chips(SnippyRecap.occasions(st.about).map((x) => [x.id, x.name]), st.of, (v) => { chosen = true; typed = false; st.of = v; drawOf(); if (v === 'own') line.focus(); }));
      endBox.textContent = ''; endBox.append(chips([['goodnight.', 'goodnight.'], [o.next, o.next], ['none', 'Nothing']], st.end || 'none', (v) => { st.end = v === 'none' ? '' : v; own.value = st.end; }));
    };
    drawOf();
    // A year's worth or a month's? Goes by when they were taken.
    const guess = async () => {
      const ids = st.picks.slice(0, 120); if (!ids.length) return;
      const ts = []; for (const id of ids) ts.push(await Media.dateOf(Media.get(id)).catch(() => null));
      if (!ofBox.isConnected) return;
      const was = occ().next; st.about = SnippyRecap.about(ts); if (!chosen) st.of = st.about.id;
      if (st.end === was) { st.end = occ().next; own.value = st.end; }
      drawOf();
    };
    setTimeout(guess, 50);
    const heard = h('p', { class: 'hint' });
    const say = () => { heard.textContent = st.voice === 'record' ? 'The microphone opens as soon as your recap is made.' : st.voice === 'file' && st.sound ? `Using ${st.sound.name}. Only the talking at its start is used.` : ''; heard.hidden = !heard.textContent; };
    say();
    const voices = h('div');
    const drawVoices = () => { voices.textContent = ''; voices.append(chips([['none', 'Just the words'], ['record', 'I\u2019ll say it'], ['file', 'A sound or video I have']], st.voice, async (v) => {
      if (v === 'file') { const [m] = await importFiles(await pickFiles($('#pickAudio')), 'Adding the voice'); if (m) { st.sound = m; st.voice = 'file'; } } else st.voice = v;
      drawVoices(); say();
    })); };
    drawVoices();
    const sw = (label, small, key) => { const x = h('input', { type: 'checkbox', class: 'switch', 'aria-label': label }); x.checked = st[key]; x.addEventListener('change', () => { st[key] = x.checked; }); return h('label', { class: 'switch-row' }, h('span', null, label, h('small', null, small)), x); };
    const go = () => {
      if (!st.picks.length) { toast('Add your photos and videos first'); return; }
      closeSheet(true); Recap.make(st, p);
    };
    make = go;
    if (carry.from !== 'templates') b.append(h('div', { class: 'beta-note', role: 'note' }, h('b', null, 'BETA'), h('span', null, 'Auto edit is still being worked on, so some results may need a tidy up. Undo always takes you back.')),
      autoKind('recap', () => Sheets.autocut(fromHome, null, { picks: st.picks, song: st.song })));
    b.append(h('p', { class: 'hint', style: { marginTop: '0' } }, 'A black screen with your words, then everything in date order, cut fast to the music, then goodnight.'),
      field('A recap of', ofBox), add, field('Music', songBtn), kick,
      field('Opening line', line),
      field('Voice at the start', voices, heard),
      field('Length', chips([['0', 'Everything once'], ['15', '15 s'], ['24', '24 s'], ['40', '40 s']], '0', (v) => { st.len = Number(v); })),
      h('details', { class: 'more-opts' }, h('summary', null, 'More options'),
        field('At the end', endBox, own),
        sw('Show the month', 'Small month names as it goes along', 'months'),
        sw('Fill the screen', 'Zooms in so there\u2019s no space round wide ones', 'fill')),
      h('button', { class: 'btn primary wide', style: { marginTop: '10px' }, onClick: go }, h('span', { html: icon('recap') }), 'Make my recap'),
      p && p.clips.length ? h('p', { class: 'hint' }, 'This replaces what\u2019s on your timeline. You can undo it.') : null);
  }, { tall: true, onDone: () => make() });
};
