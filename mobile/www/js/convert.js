'use strict';
// Files that won't open: what they are, why, and turning them into ones that will. The phone itself does
// the converting (Converter.java): it can read more than the page Snippy runs in, such as HEIC photos.

const Convert = {
  from: new WeakMap(), // converted item -> the file it was made from
  TINY_HEIC: 'AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAAXxtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAABoAABAAAAAAAAACoAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAA5waXRtAAAAAAABAAAA/GlwcnAAAADcaXBjbwAAAHVodmNDAQNwAAAAkAAAAAAAHvAA/P34+AAADwNgAAEAGEABDAH//wNwAAADAJAAAAMAAAMAHroCQGEAAQApQgEBA3AAAAMAkAAAAwAAAwAeoCCBBZbqrprm4CGgwIAAAAyAAAADAIRiAAEABkQBwXPBiQAAABNjb2xybmNseAABAA0ABoAAAAAUaXNwZQAAAAAAAABAAAAAQAAAAChjbGFwAAAAEAAAAAEAAAAQAAAAAf///9AAAAAC////0AAAAAIAAAAQcGl4aQAAAAADCAgIAAAAGGlwbWEAAAAAAAAAAQABBYECAwWEAAAAMm1kYXQAAAAmKAGvGSFeQkDvXaW//wsz/OpX9vW3ymSgppcE14iZCwOBgI2RnTg=',
  native: () => nativePlugin('Convert'),
  read: (file) => async (a, b) => new Uint8Array(await file.slice(a, b).arrayBuffer()),

  // errs: errors from Media.add. Shows them in one list and gives back whatever gets converted and added.
  async offer(errs) {
    const list = [];
    for (const e of errs) {
      const file = e.file;
      if (e.code === 'space') { list.push({ file, name: 'Not enough space', to: null, why: 'Your phone is too full to add it. Free some space and try again.' }); continue; }
      let k;
      try { k = await SnippyFiles.look({ name: file.name, type: file.type, size: file.size, read: this.read(file) }); } catch (x) {
        Log.add('look:', file.name, x);
        k = { name: 'Can\u2019t be read', kind: 'video', to: null, why: 'If it\u2019s stored online, such as in Google Photos, download it to your phone first.' };
      }
      Log.add('can\u2019t open:', file.name, k.name, k.to || 'no conversion');
      list.push({ file, ...k });
    }
    return this.ask(list);
  },

  ask(list) {
    const can = this.native() ? list.filter((x) => x.to && !x.tried) : [];
    const n = list.length;
    return new Promise((resolve) => {
      const close = (v) => { box.remove(); this.close = null; resolve(v); };
      const advice = (x) => {
        if (can.includes(x)) return [/^(HEIC|AVIF|HEVC|MPEG-4|H\.263|H\.264|AV1|VP9|JPG|PNG|WebP)/.test(x.name) ? 'Can be converted' : 'Might convert', ` to ${x.to}.`, ''];
        if (!x.to) return ['Can\u2019t be used.', ` ${x.why}`, 'no'];
        return [x.tried ? 'Your phone couldn\u2019t convert it.' : 'Needs converting.', ` Save it as ${x.to === 'MP4' ? 'an MP4 (H.264)' : x.to === 'JPG' ? 'a JPG' : 'an MP3 or M4A'}. Snippy on your PC can do that: Smart tools, Convert files.`, 'no'];
      };
      const box = h('div', { class: 'crop-screen', role: 'dialog', 'aria-label': 'Files that can\u2019t be opened' }, h('div', { class: 'crop-card' },
        h('div', { class: 'crop-head' }, h('h3', null, n === 1 ? '1 file can\u2019t be opened as it is' : `${n} files can\u2019t be opened as they are`)),
        h('div', { class: 'bad-list' }, ...list.map((x) => { const [a, b, c] = advice(x); return h('div', { class: 'bad-file' }, h('b', null, x.file.name), h('span', null, `${x.name}. `, h('em', { class: c }, a), b)); })),
        can.length ? h('p', { class: 'hint' }, 'Snippy makes a copy it can use. Your originals stay as they are.') : null,
        h('div', { class: 'btn-row' },
          h('button', { class: can.length ? 'btn' : 'btn primary', onClick: () => close([]) }, can.length ? (n === 1 ? 'Leave it out' : 'Leave them out') : 'OK'),
          can.length ? h('button', { class: 'btn primary', onClick: async () => { box.remove(); this.close = null; resolve(await this.run(list, can)); } }, can.length === 1 ? 'Convert and add' : `Convert ${can.length} and add`) : null)));
      this.close = () => close([]);
      document.body.append(box);
    });
  },

  async run(list, can) {
    const P = this.native(); const FS = nativePlugin('Filesystem'); const made = []; let at = 0;
    Busy.show('Converting', ''); Previews.hold(true);
    const on = await P.addListener('progress', (e) => Busy.update((at + 0.3 + 0.6 * (e.percent / 100)) / can.length));
    // Cancel stops the one in hand too.
    const watch = setInterval(() => { if (Busy.cancelled) P.stop().catch(() => {}); }, 300);
    try {
      for (const x of can) {
        if (Busy.cancelled) break;
        const say = `${at + 1} of ${can.length}: ${x.file.name}`; Busy.update(at / can.length, say);
        const path = `convert/${Date.now()}-${at}`; let out = null;
        try {
          // When it was taken comes from the original, as a converted copy can lose it.
          const own = x.file.lastModified && Date.now() - x.file.lastModified > 6e5 ? x.file.lastModified : null;
          const taken = await SnippyDates.mediaDate({ kind: x.kind, name: x.file.name, size: x.file.size, read: this.read(x.file), fileTime: own }).catch(() => null);
          const uri = await Saver.cache(x.file, path, (q) => Busy.update((at + 0.3 * q) / can.length));
          if (Busy.cancelled) throw new Error('cancelled');
          out = (await P.run({ path: uri, kind: x.kind })).uri;
          const r = await fetch(window.Capacitor.convertFileSrc(out)); if (!r.ok) throw new Error('the copy couldn\u2019t be read back');
          const ext = x.kind === 'image' ? 'jpg' : 'mp4'; const type = { image: 'image/jpeg', video: 'video/mp4', audio: 'audio/mp4' }[x.kind];
          const m = await Media.add(new File([await r.blob()], `${x.file.name.replace(/\.[^.]+$/, '')}.${x.kind === 'audio' ? 'm4a' : ext}`, { type }));
          this.from.set(m, x.file); if (taken && taken.t) { m.taken = taken.t; await Store.putMedia(m); }
          made.push(m);
        } catch (e) {
          if (Busy.cancelled) break;
          x.tried = true; Log.add('convert:', x.file.name, x.name, 'failed:', e);
        } finally { for (const f of [path, `${path}.jpg`, `${path}.mp4`]) FS.deleteFile({ path: f, directory: 'CACHE' }).catch(() => {}); }
        at++;
      }
    } finally { clearInterval(watch); on.remove(); Busy.hide(); Previews.hold(false); }
    const failed = can.filter((x) => x.tried);
    if (failed.length) await this.ask(failed);
    else if (made.length) toast(made.length === 1 ? 'Converted and added' : `Converted and added ${made.length} files`, 3000);
    return made;
  },

  // Settings: what this phone can open.
  async list() {
    const can = async (codec) => { try { return (await VideoDecoder.isConfigSupported({ codec, codedWidth: 1920, codedHeight: 1080 })).supported; } catch { return false; } };
    const vids = await Promise.all([['H.264 (most videos)', 'avc1.640028'], ['HEVC / H.265', 'hvc1.1.6.L120.90'], ['HEVC HDR (10-bit)', 'hvc1.2.4.L120.90'], ['AV1', 'av01.0.08M.08'], ['VP9', 'vp09.00.40.08']].map(async ([n, c]) => [n, await can(c)]));
    const heic = await new Promise((r) => { const i = new Image(); i.onload = () => r(true); i.onerror = () => r(false); i.src = `data:image/heic;base64,${this.TINY_HEIC}`; });
    const conv = this.native() ? 'Snippy offers to convert it' : 'needs converting first';
    const row = (n, ok, note) => h('div', { class: 'bad-file' }, h('b', null, n), h('span', null, h('em', { class: ok ? '' : 'no' }, ok ? 'Works' : 'Not as it is'), ok ? '' : `: ${note}`));
    openSheet('Which files work?', (b) => {
      b.append(h('p', { class: 'hint' }, 'Checked on this phone. If something won\u2019t open, Snippy tells you which file it is and what to do.'),
        field('Photos', h('div', { class: 'bad-list' }, row('JPG, PNG, WebP, GIF (still)', true), row('HEIC (iPhone and some Android photos)', heic, conv), row('RAW (DNG) and TIFF', false, 'your phone may be able to convert them'))),
        field('Videos (MP4, MOV, WebM)', h('div', { class: 'bad-list' }, ...vids.map(([n, ok]) => row(n, ok, conv)), row('AVI, WMV, ProRes, Dolby Vision', false, 'your phone may be able to convert them, and Snippy on your PC can'))),
        field('Sounds', h('div', { class: 'bad-list' }, row('MP3, M4A, WAV, OGG, FLAC', true), row('WMA', false, 'convert it on your PC'))));
    }, { tall: true });
  },
};
