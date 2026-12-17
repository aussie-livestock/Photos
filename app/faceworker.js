// Face engine in its own background worker. When PhotosNext has no photos left to scan, it ends this
// worker, which hands back all of the engine's memory (about 190 MB of model data, plus the
// graphics-card buffers). It's started again the next time there are new photos.
importScripts('gal://app/ort/ort.webgpu.min.js', 'gal://app/arcface.js');
ort.env.wasm.wasmPaths = 'gal://app/ort/'; ort.env.wasm.numThreads = 1; ort.env.wasm.proxy = false; ort.env.logLevel = 'error';

// A blank picture with one made-up face, to check the graphics card route really works.
async function selftest() {
  const c = new OffscreenCanvas(256, 256), x = c.getContext('2d'); x.fillRect(0, 0, 256, 256);
  await ArcFace.detect(c, 256, 256);
  await ArcFace.embed(c, [{ kps: [[90, 100], [160, 100], [125, 140], [95, 180], [155, 180]] }]);
}

const ops = {
  async init({ det, rec, webgpu }) {
    let ep = await ArcFace.init({ det, rec, webgpu });
    try { await selftest(); }
    catch (e) { if (ep !== 'webgpu') throw e; ep = await ArcFace.init({ det, rec, webgpu: false }); await selftest(); }
    return { ep };
  },
  // One photo: find faces, keep those big enough, and work out each one's fingerprint.
  async scan({ bmp, W, H, thresh, minSize, max }) {
    try {
      const found = (await ArcFace.detect(bmp, W, H, thresh)).filter((r) => Math.min(r.box[2] - r.box[0], r.box[3] - r.box[1]) >= minSize).slice(0, max);
      const embs = await ArcFace.embed(bmp, found);
      return { found: found.map((r) => ({ box: r.box, score: r.score })), embs, transfer: embs.map((e) => e.buffer) };
    } finally { bmp.close && bmp.close(); }
  },
};

self.onmessage = async ({ data: { id, op, args } }) => {
  try {
    const r = await ops[op](args);
    const transfer = (r && r.transfer) || []; if (r) delete r.transfer;
    self.postMessage({ id, ok: true, r }, transfer);
  } catch (e) { self.postMessage({ id, ok: false, err: String((e && e.message) || e) }); }
};
