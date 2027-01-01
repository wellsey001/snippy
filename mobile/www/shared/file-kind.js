'use strict';
// Works out what a photo, video or sound file really is from its first bytes, to say why it can't be
// opened and what to turn it into. Shared by both apps.
(function () {
  const four = (b, o) => String.fromCharCode(...b.subarray(o, o + 4));
  const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  const CODECS = { avc1: 'H.264', avc3: 'H.264', hvc1: 'HEVC (H.265)', hev1: 'HEVC (H.265)', dvh1: 'Dolby Vision', dvhe: 'Dolby Vision', dvav: 'Dolby Vision', av01: 'AV1', vp09: 'VP9', mp4v: 'MPEG-4 (older)', s263: 'H.263', h263: 'H.263', jpeg: 'Motion JPEG', mjpa: 'Motion JPEG', apch: 'ProRes', apcn: 'ProRes', apcs: 'ProRes', apco: 'ProRes', ap4h: 'ProRes', ap4x: 'ProRes', CFHD: 'CineForm', AVdn: 'DNxHD' };
  const RAW = /\.(dng|cr2|cr3|nef|arw|orf|rw2|raf|pef|srw)$/i;

  // The kind of video inside an MP4 or MOV, or null.
  async function codecIn(size, read) {
    let at = 0;
    for (let k = 0; k < 200 && at + 8 <= size; k++) {
      const h = await read(at, Math.min(size, at + 16)); let len = u32(h, 0); const type = four(h, 4);
      if (len === 1) len = u32(h, 8) * 2 ** 32 + u32(h, 12); if (!len) len = size - at; if (len < 8) return null;
      if (type === 'moov') {
        const b = await read(at, Math.min(size, at + Math.min(len, 40e6)));
        for (let i = 0; i + 20 < b.length; i++) if (b[i] === 115 && four(b, i) === 'stsd') { const c = four(b, i + 16); if (CODECS[c]) return c; }
        return '';
      }
      at += len;
    }
    return null;
  }

  // { name, kind: 'image'|'video'|'audio', to: 'JPG'|'MP4'|'M4A'|null, why }. to is null when converting can't help.
  async function look({ name = '', type = '', size = 0, read }) {
    const ext = (/\.([a-z0-9]+)$/i.exec(name) || [, ''])[1].toLowerCase();
    if (!size) return { name: 'Empty file', kind: 'video', to: null, why: 'There\u2019s nothing in it. If it\u2019s stored online, such as in Google Photos, download it first and try again.' };
    const b = await read(0, Math.min(size, 64)); const s = (o, n) => String.fromCharCode(...b.subarray(o, o + n));
    const pic = (n) => ({ name: n, kind: 'image', to: 'JPG' }); const vid = (n) => ({ name: n, kind: 'video', to: 'MP4' }); const snd = (n) => ({ name: n, kind: 'audio', to: 'M4A' });
    if (RAW.test(name)) return pic('RAW camera photo');
    if (s(4, 4) === 'ftyp') {
      const brand = s(8, 4);
      if (/^(heic|heix|heim|heis|mif1|msf1|hevc)$/.test(brand)) { const all = s(8, 48); return pic(/avi[fs]/.test(all) ? 'AVIF photo' : 'HEIC photo'); }
      if (/^avi[fs]$/.test(brand)) return pic('AVIF photo');
      if (/^(M4A|M4B)/.test(brand)) return snd('M4A sound');
      const c = await codecIn(size, read);
      if (c === null) return { name: 'Unfinished video', kind: 'video', to: null, why: 'Part of it is missing, so it may not have finished recording, downloading or copying. Try getting it again.' };
      return vid(`${c ? `${CODECS[c]} ` : ''}video`);
    }
    if (s(0, 3) === '\xff\xd8\xff') return pic('JPG photo'); if (s(1, 3) === 'PNG') return pic('PNG picture');
    if (s(0, 4) === 'II*\0' || s(0, 4) === 'MM\0*') return pic('TIFF picture'); if (s(0, 4) === '8BPS') return pic('Photoshop picture'); if (s(0, 2) === 'BM') return pic('BMP picture');
    if (s(0, 4) === 'RIFF') return s(8, 4) === 'AVI ' ? vid('AVI video') : s(8, 4) === 'WEBP' ? pic('WebP picture') : snd('WAV sound');
    if (u32(b, 0) === 0x1a45dfa3) return vid(ext === 'webm' ? 'WebM video' : 'MKV video');
    if (u32(b, 0) === 0x3026b275) return ext === 'wma' ? snd('WMA sound') : vid('Windows Media video');
    if (s(0, 3) === 'FLV') return vid('Flash video'); if (b[0] === 0x47 && /^(ts|mts|m2ts)$/.test(ext)) return vid('Camcorder (MTS) video'); if (u32(b, 0) === 0x1ba) return vid('MPEG video');
    if (/^(moov|mdat|wide|free|skip)$/.test(s(4, 4))) { const c = await codecIn(size, read); return c === null ? { name: 'Unfinished video', kind: 'video', to: null, why: 'Part of it is missing, so it may not have finished recording, downloading or copying. Try getting it again.' } : vid(`${c ? `${CODECS[c]} ` : ''}video`); }
    if (s(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) || /^(mp3|aac)$/.test(ext)) return snd(`${/^aac$/.test(ext) ? 'AAC' : 'MP3'} sound`); if (s(0, 4) === 'OggS') return snd('OGG sound'); if (s(0, 4) === 'fLaC') return snd('FLAC sound');
    const label = ext ? `${ext.toUpperCase()} file` : 'Unknown file';
    if (/^image\//.test(type) || /^(heic|heif|avif|tiff?|psd|jxl)$/.test(ext)) return pic(label); if (/^audio\//.test(type) || /^(wma|amr|aiff?|ape|ac3|mid|caf)$/.test(ext)) return snd(label);
    if (/^video\//.test(type) || /^(avi|wmv|flv|mts|m2ts|ts|mpe?g|vob|mkv|3gp)$/.test(ext)) return vid(label);
    return { name: label, kind: 'video', to: null, why: 'It isn\u2019t a photo, video or sound.' };
  }
  const api = { look, CODECS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.SnippyFiles = api;
}());
