'use strict';
// Finds the people in a picture, on the phone itself (MediaPipe Selfie Segmentation), for taking out or
// changing the background, making someone stand out, and putting words behind them.

const People = {
  model: null, loading: null, line: Promise.resolve(), got: null, failed: false,

  load() {
    if (!this.loading) {
      this.loading = (async () => {
        await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'vendor/person/selfie_segmentation.js'; s.onload = ok; s.onerror = () => no(new Error('the person finder is missing')); document.head.append(s); });
        const m = new SelfieSegmentation({ locateFile: (f) => `vendor/person/${f}` });
        m.setOptions({ modelSelection: 0, selfieMode: false });
        m.onResults((r) => { if (this.got) this.got(r); });
        await m.initialize();
        this.model = m;
      })().catch((e) => { this.failed = true; console.error('person finder', e); throw e; });
    }
    return this.loading;
  },

  // Finds the people in el (w by h) and fills rec with the picture and the people cut out of it, up to
  // max pixels on the short side. One at a time.
  cut(el, w, h, rec, max = 540) {
    // The picture is taken now: a playing video moves on while the people are being found.
    const s = Math.min(1, max / Math.min(w, h));
    const W = Math.max(2, Math.round(w * s)); const H = Math.max(2, Math.round(h * s));
    const shot = rec.spare && rec.spare.width === W && rec.spare.height === H ? rec.spare : Object.assign(document.createElement('canvas'), { width: W, height: H });
    rec.spare = null;
    shot.getContext('2d', { alpha: false }).drawImage(el, 0, 0, W, H);
    const job = this.line.then(async () => {
      await this.load();
      if (!this.small) this.small = document.createElement('canvas');
      const q = Math.min(1, 512 / Math.max(W, H)); const sw = Math.round(W * q); const sh = Math.round(H * q);
      if (this.small.width !== sw || this.small.height !== sh) { this.small.width = sw; this.small.height = sh; }
      this.small.getContext('2d', { alpha: false }).drawImage(shot, 0, 0, sw, sh);
      await new Promise((ok, no) => {
        const t = setTimeout(() => no(new Error('the person finder stopped answering')), 20000);
        this.got = (r) => {
          clearTimeout(t); this.got = null;
          try {
            const old = rec.frame;
            if (!rec.person) rec.person = document.createElement('canvas');
            if (rec.person.width !== W || rec.person.height !== H) { rec.person.width = W; rec.person.height = H; }
            const g = rec.person.getContext('2d');
            g.globalCompositeOperation = 'copy';
            g.drawImage(Edges.run(shot, r.segmentationMask), 0, 0);
            rec.frame = shot; rec.spare = old || null;
            ok();
          } catch (e) { no(e); }
        };
        this.model.send({ image: this.small }).catch(no);
      });
    });
    this.line = job.catch(() => {});
    return job;
  },

  // How much of the picture is people (0 to 1).
  share(rec) {
    const c = document.createElement('canvas'); c.width = 32; c.height = 32; const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(rec.person, 0, 0, 32, 32);
    const d = g.getImageData(0, 0, 32, 32).data; let s = 0; for (let i = 3; i < d.length; i += 4) s += d[i];
    return s / 255 / 1024;
  },
};

// The finder's outline is rough (it works on a tiny picture). This follows the real edges in the
// full-size one: each point goes with the nearby points that look like it.
const Edges = {
  gl: null,
  init() {
    const cv = document.createElement('canvas'); const gl = cv.getContext('webgl2', { premultipliedAlpha: true, antialias: false });
    if (!gl) throw new Error('no WebGL');
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, '#version 300 es\nout vec2 v; void main(){ vec2 q = vec2((gl_VertexID<<1)&2, gl_VertexID&2); v = vec2(q.x, 1.0-q.y); gl_Position = vec4(q*2.0-1.0,0,1); }'));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform sampler2D pic, mask; uniform vec2 px;
void main(){
  vec3 c = texture(pic, v).rgb; float m0 = texture(mask, v).a; float a = m0;
  float lo = m0, hi = m0;
  for (int i=0;i<8;i++){ float t = float(i)*0.7854; float m = texture(mask, v + vec2(cos(t),sin(t))*px*4.0).a; lo = min(lo,m); hi = max(hi,m); }
  if (hi - lo > 0.04) {
    float s = 0.0, w = 0.0;
    for (int y=-4;y<=4;y++) for (int x=-4;x<=4;x++) {
      vec2 d = vec2(x,y); vec2 q = v + d*px*1.1; vec3 e = texture(pic, q).rgb - c;
      float k = exp(-dot(d,d)/14.0 - dot(e,e)*55.0);
      s += k*texture(mask, q).a; w += k;
    }
    a = s/w;
  }
  a = smoothstep(0.28, 0.78, a);
  o = vec4(c*a, a);
}`));
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    gl.useProgram(p);
    this.tex = [0, 1].map((i) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, x); return t; });
    gl.uniform1i(gl.getUniformLocation(p, 'pic'), 0); gl.uniform1i(gl.getUniformLocation(p, 'mask'), 1);
    this.px = gl.getUniformLocation(p, 'px'); this.cv = cv; this.gl = gl;
    cv.addEventListener('webglcontextlost', () => { this.gl = null; });
  },
  run(pic, mask) {
    if (!this.gl) this.init();
    const { gl, cv } = this;
    if (cv.width !== pic.width || cv.height !== pic.height) { cv.width = pic.width; cv.height = pic.height; }
    gl.viewport(0, 0, cv.width, cv.height);
    gl.activeTexture(gl.TEXTURE0); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pic);
    gl.activeTexture(gl.TEXTURE1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, mask);
    const L = Math.max(pic.width, pic.height);
    gl.uniform2f(this.px, L / pic.width / 256, L / pic.height / 256);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return cv;
  },
};

// ---------- drawing it. An item's `cut` says what to do: { mode, color, photo }
const CUT_MODES = [['off', 'Off'], ['blur', 'Blur background'], ['color', 'Plain background'], ['photo', 'Photo background'], ['glow', 'Glow'], ['pop', 'Colour pop'], ['dim', 'Spotlight']];
const wantsPerson = (p, c) => Boolean(c.cut || (p.clips.includes(c) && (p.texts || []).some((x) => x.behind)));

Object.assign(Renderer.prototype, {
  // The people cut out of what an item is showing now. In the preview it's made in the background, and the
  // picture it was made from is shown with it, so the outline always fits.
  person(c, src) {
    if (People.failed) return null;
    if (!this.people) this.people = new Map();
    const m = Media.get(c.mediaId); const key = m.kind === 'image' ? `m${m.id}` : c.id;
    let rec = this.people.get(key);
    if (!rec) {
      if (this.people.size > 6) this.people.delete(this.people.keys().next().value);
      rec = { t: null, busy: false }; this.people.set(key, rec);
    }
    if (this.exact) return rec.person ? rec : null;
    const t = m.kind === 'image' ? m.id : `${m.id}@${src.el.currentTime}`;
    if (rec.t !== t && !rec.busy) {
      rec.busy = true;
      People.cut(src.el, src.w, src.h, rec).then(() => { rec.t = t; }).catch((e) => { rec.t = t; Log.add('person', e); }).finally(() => { rec.busy = false; window.dispatchEvent(new Event('snippy-redraw')); });
    }
    return rec.person ? rec : null;
  },

  // Exports wait for every picture's people (exact, and full size).
  async findPeople(p, t) {
    this.exact = true;
    const items = [...clipsAt(p, t).map((x) => x.clip).filter((c) => c.cut || p.texts.some((x) => x.behind && t >= x.start && t < x.start + x.dur)), ...(p.overlays || []).filter((o) => o.cut && o.mediaId && t >= o.start && t < o.start + overLen(o))];
    for (const c of items) {
      const src = this.sourceOf(c); if (!src) continue;
      if (!this.people) this.people = new Map();
      const m = Media.get(c.mediaId); const key = m.kind === 'image' ? `m${m.id}` : c.id;
      let rec = this.people.get(key);
      if (rec && m.kind === 'image') continue;
      if (!rec) { rec = {}; this.people.set(key, rec); }
      try { await People.cut(src.el, src.w, src.h, rec, Math.min(this.W, this.H)); } catch (e) { rec.person = null; Log.add('person', e); }
    }
    for (const k of [...this.people?.keys() || []]) if (!k.startsWith('m') && !items.some((c) => c.id === k)) this.people.delete(k);
  },

  // Draws the clip's picture with its cut-out effect, and any words that go behind the people.
  // put(el): draws a picture where the clip goes. whole(fn): draws straight onto the frame.
  drawPeople(t, p, c, rec, colour, put, whole, T) {
    const { W, H } = this;
    const cut = c.cut || {};
    const pic = (css) => { t.save(); t.filter = `${colour} ${css}`.trim() || 'none'; put(rec.frame); t.restore(); };
    if (cut.mode === 'color' || cut.mode === 'photo') {
      whole(() => {
        const m = cut.mode === 'photo' && Media.get(cut.photo); const img = m && this.image(m);
        t.fillStyle = cut.color || '#7c5cff'; t.fillRect(0, 0, W, H);
        if (img && img.complete && img.naturalWidth) { const s = Math.max(W / img.naturalWidth, H / img.naturalHeight); t.drawImage(img, (W - img.naturalWidth * s) / 2, (H - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s); }
      });
    } else if (cut.mode === 'blur') {
      // Shrunk in steps and stretched back: a soft blur that's quick on a phone.
      const f = rec.frame; if (!rec.soft) rec.soft = [0, 1].map(() => document.createElement('canvas'));
      const k = 22 / Math.min(f.width, f.height); const [a, b] = rec.soft;
      a.width = Math.round(f.width * k * 4); a.height = Math.round(f.height * k * 4); b.width = Math.round(f.width * k * 1.6); b.height = Math.round(f.height * k * 1.6);
      for (const [d, s] of [[a, f], [b, a]]) { const x = d.getContext('2d', { alpha: false }); x.imageSmoothingQuality = 'high'; x.drawImage(s, 0, 0, d.width, d.height); }
      a.getContext('2d').drawImage(b, 0, 0, a.width, a.height);
      t.save(); t.filter = colour || 'none'; t.imageSmoothingQuality = 'high'; put(a); t.restore();
    } else pic(cut.mode === 'pop' ? 'grayscale(1)' : cut.mode === 'dim' ? 'brightness(0.35)' : cut.mode === 'glow' ? 'brightness(0.7)' : '');
    // Words behind the people.
    if (T != null) {
      for (const x of p.texts) {
        if (!x.behind || T < x.start || T >= x.start + x.dur || x.id === this.hideText) continue;
        whole(() => { try { drawCaption(t, W, H, x, T - x.start); } catch (e) { console.warn(e); } });
      }
    }
    t.save();
    if (cut.mode === 'glow') { t.shadowColor = cut.color || '#d446ee'; t.shadowBlur = Math.min(W, H) * 0.05; put(rec.person); put(rec.person); t.shadowBlur = Math.min(W, H) * 0.012; put(rec.person); t.shadowColor = 'transparent'; }
    t.filter = colour || 'none';
    put(rec.person);
    t.restore();
  },
});

Sheets.person = function person(c) {
  const p = App.p;
  commit();
  openSheet('Person', (b) => {
    const more = h('div');
    const swatches = (now) => h('div', { class: 'swatches' }, ...['#d446ee', '#7c5cff', '#38bdf8', '#22c55e', '#ffe14d', '#ff7a1a', '#ef4444', '#ffffff', '#111111'].map((x) => h('button', { class: 'swatch', style: { background: x }, 'aria-label': `Colour ${x}`, 'aria-pressed': String(x === now), onClick: (e) => { c.cut.color = x; for (const k of e.currentTarget.parentNode.children) k.setAttribute('aria-pressed', String(k === e.currentTarget)); changed(); } })));
    const draw = () => {
      more.textContent = '';
      const mode = c.cut && c.cut.mode;
      if (mode === 'color' || mode === 'glow') more.append(field('Colour', swatches(c.cut.color)));
      if (mode === 'photo') more.append(h('div', { class: 'btn-row' }, h('button', { class: 'btn', onClick: () => choose() }, c.cut.photo ? 'Choose another photo' : 'Choose a photo')));
    };
    const choose = async () => {
      const [m] = (await importFiles((await pickFiles($('#pickMedia'))).slice(0, 1), 'Adding the photo')).filter((x) => x.kind === 'image');
      if (m && c.cut) { c.cut.photo = m.id; changed(); draw(); } else if (!m) toast('Pick a photo for the background');
    };
    b.append(h('p', { class: 'hint' }, 'Snippy finds the people in this clip and changes what\u2019s around them. It works on your phone, with no internet needed.'),
      chips(CUT_MODES, (c.cut && c.cut.mode) || 'off', (v) => {
        if (v === 'off') delete c.cut; else c.cut = { ...(c.cut || {}), mode: v, color: (c.cut && c.cut.color) || (v === 'color' ? '#7c5cff' : '#d446ee') };
        changed(); draw(); if (c.cut) this.personCheck(c); if (v === 'photo' && !c.cut.photo) choose();
      }), more,
      h('p', { class: 'hint' }, 'For words behind someone: add text, then turn on \u201cBehind the person\u201d.'));
    draw();
  });
};
// Says so if there's nobody to find.
Sheets.personCheck = async function personCheck(c) {
  const R = App.player.renderer;
  const src = R.sourceOf(c); if (!src) return;
  try {
    const rec = {}; const first = !People.model; if (first) toast('Getting the person finder ready\u2026');
    await People.cut(src.el, src.w, src.h, rec);
    if (People.share(rec) < 0.01) toast('Nobody found at this point in the clip. It works best with people who are easy to see.', 4500); else if (first) $('#toast').hidden = true;
    App.player.dirty = true;
  } catch (e) { toast('The person finder couldn\u2019t start on this phone', 5000); }
};
