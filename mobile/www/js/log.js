'use strict';
// A short diary of what the app has been doing, kept on the phone, so "Report a problem" can say what
// went wrong. File names and technical details only: never the videos, photos or words in them.

const Log = {
  KEY: 'snippy.log', lines: [], timer: null,
  load() { try { this.lines = JSON.parse(localStorage.getItem(this.KEY) || '[]').slice(-250); } catch { this.lines = []; } },
  add(...parts) {
    const text = parts.map((x) => (x instanceof Error ? `${x.name}: ${x.message} ${(x.stack || '').split('\n').slice(1, 3).join(' ').trim()}` : typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' ').slice(0, 600);
    this.lines.push(`${new Date().toISOString().slice(5, 19).replace('T', ' ')} ${text}`);
    if (this.lines.length > 250) this.lines = this.lines.slice(-250);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.keep(), 400);
  },
  keep() { try { localStorage.setItem(this.KEY, JSON.stringify(this.lines)); } catch { /* full */ } },
  // A long job leaves a marker while it runs: still there next time, the app was closed part way.
  job(name, at) { try { if (name) localStorage.setItem('snippy.job', JSON.stringify({ name, at, t: Date.now() })); else localStorage.removeItem('snippy.job'); } catch { /* not kept */ } },
  unfinished() {
    try {
      const j = JSON.parse(localStorage.getItem('snippy.job') || 'null');
      localStorage.removeItem('snippy.job');
      if (j) this.add(`!! ${j.name} was cut short (${j.at || 'at the start'}): the app was closed or the phone stopped it`);
      return j;
    } catch { return null; }
  },

  async report() {
    const out = [`Snippy ${APP_VERSION} problem report, ${new Date().toString()}`, ''];
    const add = (k, v) => out.push(`${k}: ${v}`);
    add('Phone', navigator.userAgent);
    add('Screen', `${screen.width}x${screen.height} at ${window.devicePixelRatio}`);
    add('Memory', `${navigator.deviceMemory || '?'} GB, ${navigator.hardwareConcurrency} cores${performance.memory ? `, app using ${Math.round(performance.memory.usedJSHeapSize / 1e6)} MB` : ''}`);
    try { const e = await navigator.storage.estimate(); add('Storage', `${Math.round(e.usage / 1e6)} MB used of ${Math.round(e.quota / 1e6)} MB`); } catch { /* unknown */ }
    const can = async (codec) => { try { return (await VideoDecoder.isConfigSupported({ codec, codedWidth: 1920, codedHeight: 1080, hardwareAcceleration: 'prefer-hardware' })).supported ? 'yes' : 'no'; } catch { return 'no'; } };
    add('Reads directly', `H.264 ${await can('avc1.640028')}, HEVC ${await can('hvc1.1.6.L120.90')}, HEVC 10-bit ${await can('hvc1.2.4.L120.90')}, AV1 ${await can('av01.0.08M.08')}`);
    const p = App.p;
    if (p) {
      out.push('', `Project: ${p.aspect}, ${videoLen(p).toFixed(1)} s, ${p.clips.length} clips, ${p.audio.length} sounds, ${(p.overlays || []).length} overlays, ${p.effects.length} effects, ${p.texts.length} texts`);
      for (const id of mediaIn(p)) {
        const m = Media.get(id);
        let codec = '';
        if (m.kind === 'video') { try { const d = await Demux.open(await Store.getBlob(id)); codec = d ? ` ${d.codec} turn ${d.turn} ${Math.round(d.samples.length / Math.max(0.1, m.duration))} fps` : ' (not read directly)'; } catch (e) { codec = ` (${e.message})`; } }
        out.push(`  ${m.kind} "${m.name}" ${m.width || ''}x${m.height || ''} ${(m.duration || 0).toFixed(1)} s ${(m.size / 1e6).toFixed(1)} MB${codec}${m.pv ? ', has a small copy' : ''}`);
      }
    }
    out.push('', 'What happened (newest last):', ...this.lines);
    return out.join('\n');
  },
  sheet() {
    openSheet('Report a problem', async (b) => {
      b.append(h('p', { class: 'hint' }, 'Getting the details together\u2026'));
      const text = await this.report();
      b.textContent = '';
      b.append(h('p', { class: 'hint' }, 'This says what the app was doing, what kind of files are in your open project, and any errors. It has file names, but none of your pictures, videos or sound. Nothing is sent until you choose where.'),
        h('pre', { class: 'report' }, text),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn', onClick: async () => { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Couldn\u2019t copy it'); } } }, 'Copy'),
          h('button', { class: 'btn primary', onClick: () => Transfer.give(new Blob([text], { type: 'text/plain' }), `Snippy problem report ${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.txt`, 'Send the report').catch((e) => toast(e.message)) }, h('span', { html: icon('share') }), 'Share')));
    }, { tall: true });
  },
};
Log.load();
window.addEventListener('error', (e) => { if (e.message) Log.add('error', e.message, `${(e.filename || '').split('/').pop()}:${e.lineno}`); });
window.addEventListener('unhandledrejection', (e) => Log.add('error', e.reason instanceof Error ? e.reason : String(e.reason)));
for (const k of ['warn', 'error']) { const real = console[k].bind(console); console[k] = (...a) => { real(...a); try { Log.add(k, ...a); } catch { /* never mind */ } }; }
document.addEventListener('visibilitychange', () => { if (document.hidden) Log.keep(); });
