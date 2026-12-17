// Face recognition model: InsightFace's buffalo_l pack, downloaded on first use into the user's
// data folder (the app's own folder is read-only when installed from the Microsoft Store).
// Only the two files PhotosNext uses are kept, and each is checked against its known SHA-256 so a
// damaged or altered download is never used.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { Transform, Readable } = require('stream');

const URL_ZIP = 'https://github.com/deepinsight/insightface/releases/download/v0.7/buffalo_l.zip';
const FILES = {
  'det_10g.onnx': { sha: '5838f7fe053675b1c7a08b633df49e7af5495cee0493c7dcf6697200b85b5b91' },
  'w600k_r50.onnx': { sha: '4c06341c33c2ca1f86781dab0e829f88ad5b64be9fba56e56bc9ebdefc619e43' },
};

class FaceModel {
  // dir: where the model is kept; legacy: an older install's folder that may already hold it.
  constructor({ dir, legacy, fetch, url }) {
    this.dir = dir; this.legacy = legacy || null; this.fetch = fetch; this.url = url || URL_ZIP;
    this.job = null; this.got = 0; this.total = 0; this.phase = ''; this.onProgress = null;
  }
  // Where a model file is, or null. A marker written after the checksums passed means the
  // (slow) checksum isn't repeated at every start.
  file(name) {
    if (!FILES[name]) return null;
    const own = path.join(this.dir, name);
    if (fs.existsSync(path.join(this.dir, 'verified.json')) && fs.existsSync(own)) return own;
    if (this.legacy) { const p = path.join(this.legacy, name); if (fs.existsSync(p)) return p; }
    return null;
  }
  ready() { return Object.keys(FILES).every((n) => this.file(n)); }
  status() { return { ready: this.ready(), busy: !!this.job, phase: this.phase, got: this.got, total: this.total }; }
  _tick() { if (this.onProgress) this.onProgress(this.status()); }
  get() { return this.ready() ? Promise.resolve(true) : (this.job ||= this._run().finally(() => { this.job = null; this.phase = ''; this._tick(); })); }

  async _run() {
    await fsp.mkdir(this.dir, { recursive: true });
    const zip = path.join(this.dir, 'buffalo_l.zip.part');
    // A failed download keeps what arrived so the next try resumes; anything after that starts clean.
    try { await this._download(zip); }
    catch (e) { throw new Error(/HTTP/.test(e.message) ? e.message : 'the connection dropped part way. Click Try again to carry on from where it stopped'); }
    try {
      this.phase = 'unpack'; this._tick();
      await this._extract(zip);
      await fsp.writeFile(path.join(this.dir, 'verified.json'), JSON.stringify({ files: FILES, at: new Date().toISOString() }));
      return true;
    } finally { await fsp.rm(zip, { force: true }).catch(() => { }); }
  }

  // Streams the zip to disk. If an earlier attempt stopped part way, it carries on from there.
  async _download(zip) {
    this.phase = 'download'; this.got = 0; this.total = 0; this._tick();
    let have = 0; try { have = (await fsp.stat(zip)).size; } catch { }
    let res = await this.fetch(this.url, { headers: have ? { range: `bytes=${have}-` } : {} });
    if (have && res.status !== 206) { have = 0; }
    if (!res.ok) throw new Error(`the download failed (HTTP ${res.status})`);
    const len = Number(res.headers.get('content-length')) || 0;
    this.total = have + len; this.got = have;
    const out = fs.createWriteStream(zip, { flags: have ? 'a' : 'w' });
    let last = 0;
    const count = new Transform({
      transform: (c, _e, cb) => { this.got += c.length; const t = Date.now(); if (t - last > 400) { last = t; this._tick(); } cb(null, c); },
    });
    await pipeline(Readable.fromWeb(res.body), count, out);
    this._tick();
    if (this.total && this.got !== this.total) throw new Error('the download was cut short');
  }

  // Reads the zip's central directory, then inflates just the wanted entries, hashing as it goes.
  async _extract(zip) {
    const fh = await fsp.open(zip, 'r');
    try {
      const size = (await fh.stat()).size;
      const tailLen = Math.min(size, 65557);
      const tail = Buffer.alloc(tailLen);
      await fh.read(tail, 0, tailLen, size - tailLen);
      let eocd = -1;
      for (let i = tailLen - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
      if (eocd < 0) throw new Error('the downloaded file isn’t a valid zip');
      let count = tail.readUInt16LE(eocd + 10), cdSize = tail.readUInt32LE(eocd + 12), cdOff = tail.readUInt32LE(eocd + 16);
      if (cdOff === 0xffffffff) { // zip64
        const loc = eocd - 20; if (loc < 0 || tail.readUInt32LE(loc) !== 0x07064b50) throw new Error('unsupported zip');
        const z64 = Buffer.alloc(56); await fh.read(z64, 0, 56, Number(tail.readBigUInt64LE(loc + 8)));
        count = Number(z64.readBigUInt64LE(32)); cdSize = Number(z64.readBigUInt64LE(40)); cdOff = Number(z64.readBigUInt64LE(48));
      }
      const cd = Buffer.alloc(cdSize); await fh.read(cd, 0, cdSize, cdOff);
      const found = {};
      for (let p = 0, i = 0; i < count && p + 46 <= cd.length; i++) {
        if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error('the zip’s directory is damaged');
        const method = cd.readUInt16LE(p + 10), csize = cd.readUInt32LE(p + 20), nlen = cd.readUInt16LE(p + 28), xlen = cd.readUInt16LE(p + 30), clen = cd.readUInt16LE(p + 32);
        const off = cd.readUInt32LE(p + 42);
        const name = path.posix.basename(cd.toString('utf8', p + 46, p + 46 + nlen));
        if (FILES[name]) found[name] = { method, csize, off };
        p += 46 + nlen + xlen + clen;
      }
      for (const [name, want] of Object.entries(FILES)) {
        const e = found[name]; if (!e) throw new Error(`${name} is missing from the download`);
        const lfh = Buffer.alloc(30); await fh.read(lfh, 0, 30, e.off);
        if (lfh.readUInt32LE(0) !== 0x04034b50) throw new Error('the zip is damaged');
        const start = e.off + 30 + lfh.readUInt16LE(26) + lfh.readUInt16LE(28);
        const src = fs.createReadStream(zip, { start, end: start + e.csize - 1 });
        const hash = crypto.createHash('sha256');
        const tap = new Transform({ transform: (c, _e, cb) => { hash.update(c); cb(null, c); } });
        const tmp = path.join(this.dir, name + '.part');
        const steps = [src]; if (e.method === 8) steps.push(zlib.createInflateRaw()); else if (e.method !== 0) throw new Error('unsupported compression in the zip');
        await pipeline(...steps, tap, fs.createWriteStream(tmp));
        if (hash.digest('hex') !== want.sha) { await fsp.rm(tmp, { force: true }); throw new Error(`${name} didn’t match the expected file, so it wasn’t used`); }
        await fsp.rename(tmp, path.join(this.dir, name));
      }
    } finally { await fh.close(); }
  }
}
module.exports = { FaceModel, FILES };
