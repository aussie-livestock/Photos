// Reads when a video was recorded from its own metadata (QuickTime / MP4), reading only the parts
// of the file that hold it. iPhone videos carry "com.apple.quicktime.creationdate" with the local
// time and time zone; other cameras and phones record the movie's creation time in UTC ("mvhd").
'use strict';
const fsp = require('fs/promises');

const MAC_EPOCH = Date.UTC(1904, 0, 1); // QuickTime counts seconds from 1 Jan 1904, UTC

async function readAt(fh, pos, len) {
  const b = Buffer.alloc(len);
  const { bytesRead } = await fh.read(b, 0, len, pos);
  return b.subarray(0, bytesRead);
}
// Boxes inside a buffer: [type, start of contents, end]
function* boxes(buf, start = 0, end = buf.length) {
  let p = start;
  while (p + 8 <= end) {
    let size = buf.readUInt32BE(p), hdr = 8;
    const type = buf.toString('latin1', p + 4, p + 8);
    if (size === 1) { if (p + 16 > end) return; size = Number(buf.readBigUInt64BE(p + 8)); hdr = 16; }
    else if (size === 0) size = end - p;
    if (size < hdr || p + size > end) return;
    yield [type, p + hdr, p + size];
    p += size;
  }
}
function parseIsoWithZone(s) {
  // e.g. "2023-07-14T05:53:14+1000" or "2023-07-14T05:53:14+10:00" or "...Z"
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.exec(String(s).trim());
  if (!m) return null;
  let t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  if (m[7] && m[7] !== 'Z') { const z = m[7].replace(':', ''); const off = (z[0] === '-' ? -1 : 1) * (+z.slice(1, 3) * 60 + +z.slice(3, 5)); t -= off * 60000; }
  else if (!m[7]) return null; // no zone: can't place it in time reliably
  return isFinite(t) ? t : null;
}
function fromMoov(moov) {
  let apple = null, mvhd = null, dur = null;
  // iPhones put the "meta" box straight inside "moov"; some tools put it inside "moov/udta".
  const top = [...boxes(moov)];
  for (const [type, s, e] of top) if (type === 'udta') top.push(...[...boxes(moov, s, e)].filter((x) => x[0] === 'meta'));
  for (const [type, s, e] of top) {
    if (type === 'mvhd') {
      const v = moov[s];
      let ct, ts, du;
      if (v === 1) { ct = Number(moov.readBigUInt64BE(s + 4)); ts = moov.readUInt32BE(s + 20); du = Number(moov.readBigUInt64BE(s + 24)); }
      else { ct = moov.readUInt32BE(s + 4); ts = moov.readUInt32BE(s + 12); du = moov.readUInt32BE(s + 16); }
      const t = MAC_EPOCH + ct * 1000;
      if (ct > 0 && t > Date.UTC(1990, 0, 1) && t < Date.now() + 864e5) mvhd = t;
      if (ts) dur = du / ts;
    } else if (type === 'meta') {
      // QuickTime "meta" has no version/flags; MP4's does. Tell them apart by what follows.
      let cs = s;
      if (moov.toString('latin1', s + 4, s + 8) !== 'hdlr' && moov.readUInt32BE(s) === 0) cs = s + 4;
      const keys = [];
      let ilst = null;
      for (const [t2, s2, e2] of boxes(moov, cs, e)) {
        if (t2 === 'keys') {
          const n = moov.readUInt32BE(s2 + 4);
          let p = s2 + 8;
          for (let i = 0; i < n && p + 8 <= e2; i++) { const ks = moov.readUInt32BE(p); keys.push(moov.toString('utf8', p + 8, p + ks)); p += ks; }
        } else if (t2 === 'ilst') ilst = [s2, e2];
      }
      if (ilst) {
        for (const [t3, s3, e3] of boxes(moov, ilst[0], ilst[1])) {
          const idx = Buffer.from(t3, 'latin1').readUInt32BE(0);
          if (keys[idx - 1] !== 'com.apple.quicktime.creationdate') continue;
          for (const [t4, s4, e4] of boxes(moov, s3, e3)) if (t4 === 'data') { const v = parseIsoWithZone(moov.toString('utf8', s4 + 8, e4)); if (v) apple = v; }
        }
      }
    }
  }
  return { d: apple || mvhd, src: apple ? 'apple' : mvhd ? 'mvhd' : null, dur };
}
async function videoDate(file) {
  const fh = await fsp.open(file, 'r');
  try {
    const { size } = await fh.stat();
    let p = 0;
    for (let n = 0; n < 64 && p + 8 <= size; n++) {
      const h = await readAt(fh, p, 16);
      if (h.length < 8) break;
      let len = h.readUInt32BE(0), hdr = 8;
      const type = h.toString('latin1', 4, 8);
      if (len === 1) { len = Number(h.readBigUInt64BE(8)); hdr = 16; } else if (len === 0) len = size - p;
      if (len < hdr) break;
      if (type === 'moov') {
        if (len > 64 * 1024 * 1024) return null; // not a normal movie header
        return fromMoov(await readAt(fh, p + hdr, len - hdr));
      }
      p += len;
    }
    return null;
  } finally { await fh.close(); }
}
module.exports = { videoDate, parseIsoWithZone, fromMoov };
