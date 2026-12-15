// Turn a customer's 3D model (.glb or .gltf) into an OBJ download: a .zip
// holding model.obj (the shape), model.mtl (links the colours) and the colour
// picture(s), copied byte-for-byte so the colours stay exactly as sharp as in
// the GLB. Only the glTF "shininess" map is left out: OBJ has no place for it
// and printers ignore it. No extra packages: plain Node (zlib for the zip).
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const READ = {
  5120: (dv, o) => dv.getInt8(o), 5121: (dv, o) => dv.getUint8(o),
  5122: (dv, o) => dv.getInt16(o, true), 5123: (dv, o) => dv.getUint16(o, true),
  5125: (dv, o) => dv.getUint32(o, true), 5126: (dv, o) => dv.getFloat32(o, true),
};
const SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const NORM = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

// ---- Reading the glTF -----------------------------------------------------

function loadGltf(file) {
  const raw = fs.readFileSync(file);
  if (raw.readUInt32LE(0) === 0x46546c67) { // "glTF" binary (.glb)
    let o = 12, json, bin;
    while (o < raw.length) {
      const len = raw.readUInt32LE(o), type = raw.readUInt32LE(o + 4);
      const chunk = raw.subarray(o + 8, o + 8 + len);
      if (type === 0x4e4f534a) json = JSON.parse(chunk.toString('utf8'));
      else if (type === 0x004e4942) bin = chunk;
      o += 8 + len;
    }
    if (!json) throw new Error('No JSON in GLB');
    return { json, buffers: (json.buffers || []).map((b, i) => (i === 0 && !b.uri ? bin : uriBytes(b.uri, file))) };
  }
  const json = JSON.parse(raw.toString('utf8'));
  return { json, buffers: (json.buffers || []).map((b) => uriBytes(b.uri, file)) };
}

// Embedded (data:) or a file next to the model. Never outside its folder.
function uriBytes(uri, file) {
  if (!uri) throw new Error('Missing buffer');
  const m = uri.match(/^data:[^;,]*;base64,(.*)$/);
  if (m) return Buffer.from(m[1], 'base64');
  const dir = path.dirname(path.resolve(file));
  const p = path.resolve(dir, decodeURIComponent(uri));
  if (path.dirname(p) !== dir) throw new Error('Buffer outside the model folder');
  return fs.readFileSync(p);
}

function viewBytes(g, index) {
  const v = g.json.bufferViews[index];
  const buf = g.buffers[v.buffer];
  return buf.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength);
}

function readAccessor(g, index) {
  const a = g.json.accessors[index];
  const n = COMPONENTS[a.type], count = a.count, out = a.componentType === 5125 ? new Uint32Array(count * n) : new Float32Array(count * n);
  if (a.bufferView === undefined) return { n, count, data: out }; // all zeros
  const v = g.json.bufferViews[a.bufferView];
  const buf = g.buffers[v.buffer];
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const base = (v.byteOffset || 0) + (a.byteOffset || 0);
  const stride = v.byteStride || n * SIZE[a.componentType];
  const read = READ[a.componentType];
  const scale = a.normalized ? NORM[a.componentType] : 0;
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < n; c++) {
      let x = read(dv, base + i * stride + c * SIZE[a.componentType]);
      if (scale) x = Math.max(x / scale, -1);
      out[i * n + c] = x;
    }
  }
  if (a.sparse) throw new Error('Sparse accessors are not supported');
  return { n, count, data: out };
}

// ---- 4x4 matrices (column-major, like glTF) --------------------------------

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function mul(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return o;
}
function nodeMatrix(node) {
  if (node.matrix) return node.matrix;
  const [tx, ty, tz] = node.translation || [0, 0, 0];
  const [x, y, z, w] = node.rotation || [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale || [1, 1, 1];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

// ---- glTF → OBJ text + MTL + pictures ---------------------------------------

export function gltfToObj(file) {
  const g = loadGltf(file);
  const { json } = g;
  const blocked = (json.extensionsRequired || []).filter((e) => e !== 'KHR_materials_unlit' && e !== 'KHR_texture_transform');
  if (blocked.length) throw new Error('Compressed models are not supported: ' + blocked.join(', '));

  // Materials → MTL entries; colour pictures copied unchanged.
  const files = [], mtl = ['# Colours for model.obj', ''], matNames = [];
  const picName = new Map();
  (json.materials || [{}]).forEach((m, i) => {
    const name = 'material_' + i;
    matNames.push(name);
    const pbr = m.pbrMetallicRoughness || {};
    const [r, gg, b, a] = pbr.baseColorFactor || [1, 1, 1, 1];
    mtl.push('newmtl ' + name, `Ka 0 0 0`, `Kd ${r} ${gg} ${b}`, 'Ks 0 0 0', `d ${a}`, 'illum 1');
    const tex = pbr.baseColorTexture && json.textures?.[pbr.baseColorTexture.index];
    const img = tex && json.images?.[tex.source];
    if (img) {
      if (!picName.has(tex.source)) {
        const bytes = img.bufferView !== undefined ? viewBytes(g, img.bufferView) : uriBytes(img.uri, file);
        const mime = img.mimeType || (/\.png$/i.test(img.uri || '') ? 'image/png' : 'image/jpeg');
        const fname = `colour_${picName.size + 1}${mime === 'image/png' ? '.png' : '.jpg'}`;
        picName.set(tex.source, fname);
        files.push({ name: fname, data: bytes, stored: true });
      }
      mtl.push('map_Kd ' + picName.get(tex.source));
    }
    mtl.push('');
  });

  // The shape is written piece by piece (a generator), so even a 2-million-
  // triangle model never sits in memory as one giant text.
  const scene = json.scenes?.[json.scene ?? 0];
  const roots = scene ? scene.nodes : (json.nodes || []).map((_, i) => i);
  const meshes = [];
  const collect = (ni, parent) => {
    const node = json.nodes[ni];
    const m = mul(parent, nodeMatrix(node));
    if (node.mesh !== undefined) for (const p of json.meshes[node.mesh].primitives) if ((p.mode ?? 4) === 4) meshes.push({ p, m });
    for (const c of node.children || []) collect(c, m);
  };
  for (const r of roots) collect(r, IDENTITY);
  if (!meshes.length) throw new Error('No mesh found');

  function* objText() {
    yield '# 3D model by Do It Yourself by 3DHQ\nmtllib model.mtl\n';
    let vBase = 1, vtBase = 1, part = 0, buf = [];
    const flush = function* () { if (buf.length) { yield buf.join('\n') + '\n'; buf = []; } };
    for (const { p, m } of meshes) {
      const pos = readAccessor(g, p.attributes.POSITION);
      const uv = p.attributes.TEXCOORD_0 !== undefined ? readAccessor(g, p.attributes.TEXCOORD_0) : null;
      const col = !uv && p.attributes.COLOR_0 !== undefined ? readAccessor(g, p.attributes.COLOR_0) : null;
      buf.push('', 'o part_' + (++part));
      for (let i = 0; i < pos.count; i++) {
        const x = pos.data[i * 3], y = pos.data[i * 3 + 1], z = pos.data[i * 3 + 2];
        let s = 'v ' + f(m[0] * x + m[4] * y + m[8] * z + m[12]) + ' ' + f(m[1] * x + m[5] * y + m[9] * z + m[13]) + ' ' + f(m[2] * x + m[6] * y + m[10] * z + m[14]);
        if (col) s += ' ' + f(col.data[i * col.n]) + ' ' + f(col.data[i * col.n + 1]) + ' ' + f(col.data[i * col.n + 2]);
        buf.push(s);
        if (buf.length >= 20000) yield* flush();
      }
      // glTF pictures start at the top, OBJ at the bottom: flip v.
      if (uv) for (let i = 0; i < uv.count; i++) { buf.push('vt ' + f(uv.data[i * 2]) + ' ' + f(1 - uv.data[i * 2 + 1])); if (buf.length >= 20000) yield* flush(); }
      buf.push('usemtl ' + (matNames[p.material ?? 0] || matNames[0]));
      const idx = p.indices !== undefined ? readAccessor(g, p.indices).data : null;
      const at = (k) => (idx ? idx[k] : k);
      const nIdx = idx ? idx.length : pos.count;
      // Mirrored nodes (negative scale) need their triangles turned round.
      const det = m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
      for (let t = 0; t + 2 < nIdx; t += 3) {
        const tri = det < 0 ? [at(t), at(t + 2), at(t + 1)] : [at(t), at(t + 1), at(t + 2)];
        buf.push('f ' + tri.map((k) => (uv ? `${k + vBase}/${k + vtBase}` : `${k + vBase}`)).join(' '));
        if (buf.length >= 20000) yield* flush();
      }
      vBase += pos.count;
      if (uv) vtBase += uv.count;
      yield* flush();
    }
  }

  return [{ name: 'model.obj', chunks: objText }, { name: 'model.mtl', data: Buffer.from(mtl.join('\n')) }, ...files];
}

const f = (x) => (Math.abs(x) < 1e-9 ? '0' : String(+x.toFixed(6)));

// ---- A plain .zip (no extra packages) ---------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();

// Writes the zip straight to disk. Each entry's size and checksum go after
// its data (a "data descriptor"), so nothing large is held in memory.
export async function writeZip(files, outPath) {
  const fd = fs.openSync(outPath, 'w');
  let offset = 0;
  const write = (buf) => { fs.writeSync(fd, buf); offset += buf.length; };
  const central = [];
  try {
    for (const file of files) {
      const name = Buffer.from(file.name), start = offset;
      const method = file.stored ? 0 : 8;
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0808, 6);
      local.writeUInt16LE(method, 8); local.writeUInt32LE(0x00210000, 10); // 1980-01-01, fixed date
      local.writeUInt16LE(name.length, 26);
      write(local); write(name);
      let crc = 0xffffffff, size = 0, packed = 0;
      const add = (chunk) => { for (let i = 0; i < chunk.length; i++) crc = CRC_TABLE[(crc ^ chunk[i]) & 0xff] ^ (crc >>> 8); size += chunk.length; };
      if (file.stored) { add(file.data); write(file.data); packed = file.data.length; }
      else {
        const z = zlib.createDeflateRaw({ level: 6 });
        const outs = [];
        z.on('data', (d) => outs.push(d));
        const drain = () => { for (const d of outs.splice(0)) { write(d); packed += d.length; } };
        const feed = (chunk) => new Promise((res) => { add(chunk); z.write(chunk, () => { drain(); res(); }); });
        if (file.chunks) for (const text of file.chunks()) await feed(Buffer.from(text));
        else await feed(file.data);
        await new Promise((res, rej) => { z.on('end', res); z.on('error', rej); z.end(); }); drain();
      }
      crc = (crc ^ 0xffffffff) >>> 0;
      if (size > 0xfffffff0 || offset > 0xfffffff0) throw new Error('Model too large for a zip');
      const desc = Buffer.alloc(16);
      desc.writeUInt32LE(0x08074b50, 0); desc.writeUInt32LE(crc, 4); desc.writeUInt32LE(packed, 8); desc.writeUInt32LE(size, 12);
      write(desc);
      const cen = Buffer.alloc(46);
      cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0808, 8);
      cen.writeUInt16LE(method, 10); cen.writeUInt32LE(0x00210000, 12); cen.writeUInt32LE(crc, 16);
      cen.writeUInt32LE(packed, 20); cen.writeUInt32LE(size, 24); cen.writeUInt16LE(name.length, 28);
      cen.writeUInt32LE(start, 42);
      central.push(cen, name);
    }
    const cenStart = offset;
    for (const b of central) write(b);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(offset - cenStart, 12); end.writeUInt32LE(cenStart, 16);
    write(end);
  } finally { fs.closeSync(fd); }
}

// Build once per model and keep it next to the model (model.obj.zip), so a
// second download is instant. Several downloads at once share one build.
const building = new Map();
export function objZipFor(modelFile) {
  const out = path.join(path.dirname(modelFile), 'model.obj.zip');
  const modelTime = fs.statSync(modelFile).mtimeMs;
  if (fs.existsSync(out) && fs.statSync(out).mtimeMs >= modelTime) return Promise.resolve(out);
  if (building.has(out)) return building.get(out);
  const job = (async () => {
    const tmp = out + '.' + process.pid + '.tmp';
    try { await writeZip(gltfToObj(modelFile), tmp); fs.renameSync(tmp, out); }
    catch (err) { fs.rmSync(tmp, { force: true }); throw err; }
    return out;
  })().finally(() => building.delete(out));
  building.set(out, job);
  return job;
}
