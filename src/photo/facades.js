/* The close-up view: near the eye the painted walls of the streets make way for modelled ones, with real window frames, sills, balconies,
   doors, shop fronts and rooms behind the panes, and machines stand on the roofs. Further away the flat walls stay; they show pictures
   of the very same parts (tools/blender/kit.py), so the change can hardly be seen.

   The parts come from assets/photo/arch (tools/blender/archkit makes them): one file for each kind of façade, with 16 cells (4 bays x
   4 storeys) in two levels of detail, fetched when the first wall of that kind comes near. Where they go is in the `slots` and `props`
   of every tile (citygen.js). All parts of one kind are drawn in one go (instancing). Nothing here is a real building's real front:
   the map knows its outline and height, the rest is made up in the style of the region. */
import { L, PROP, RIM, SLOT } from './citygen.js';
import * as G from './facadeshaders.js';

const V = new URL(import.meta.url).search; // the page's version tag, so a new file is not mixed with an old one
const LAYERS = 16, // surfaces of the kit
  BOXES = 4, // things in a cell that throw a shadow
  ROW = 2 + 2 * BOXES, // dots in a row of the table of cells
  WORDS = 16, // numbers for each part that is drawn
  REST = 20e3; // ms before a file that failed is asked for again
const NAME = Object.fromEntries(Object.entries(L).map(([k, v]) => [v, k]));
/** kinds of things on roofs, in the order of `props` (citygen.js) and of roof.bin; the last two are the wall under a
    house on a slope and the edge of a flat roof */
export const PLINTH = 10,
  COPING = 11; // the edge of a flat roof, as long as its wall

/** how much shallower than modelled a room must be, 0 to .98: `room` is what the house has behind the wall in steps of 5 cm, `deep` what it
    needs in metres. Ten centimetres are left for the wall at the back */
export const squeeze = (room, deep) =>
  deep > 0 ? Math.max(0, Math.min(0.98, 1 - (room * 0.05 - 0.1) / deep)) : 0;
/** one file of parts, unpacked: { bw, sh, cells, names, data (28 bytes a vertex), index }. Every cell's triangles count from the
    file's first vertex, and `lod` says where they are: { at, m, g }: m of solid things, then g of see-through panes */
export function unpack(buf, decoder) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, false) !== 0x41524348) throw new Error('not a file of parts');
  const n = dv.getUint32(4, true),
    head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n)));
  if (head.version !== 1) throw new Error(`version ${head.version}, not 1`);
  const part = ([at, bytes]) => new Uint8Array(buf, 8 + n + at, bytes);
  let verts = 0,
    tris = 0;
  for (const c of head.cells)
    for (const l of c.lod) {
      verts += l.n;
      tris += l.m + l.g;
    }
  const data = new Uint8Array(verts * head.stride),
    index = verts > 65535 ? new Uint32Array(tris) : new Uint16Array(tris);
  let v = 0,
    i = 0;
  const cells = head.cells.map((c) => ({
    ...c,
    lod: c.lod.map((l) => {
      const list = new Uint16Array(l.m + l.g);
      decoder.decodeVertexBuffer(
        data.subarray(v * head.stride, (v + l.n) * head.stride),
        l.n,
        head.stride,
        part(l.v),
      );
      decoder.decodeIndexBuffer(new Uint8Array(list.buffer), list.length, 2, part(l.i));
      for (let k = 0; k < list.length; k++) index[i + k] = list[k] + v;
      const out = { at: i, m: l.m, g: l.g, first: v, n: l.n };
      v += l.n;
      i += list.length;
      return out;
    }),
  }));
  return { bw: head.bw, sh: head.sh, names: head.names, stride: head.stride, cells, data, index };
}

export function createFacades({ T, U, base, phone, ready = () => {}, moved = () => {} }) {
  const F = {
    on: true,
    /* metres, for a view in which 1 m at 1 m is 1200 px tall: finest parts, all parts, things on roofs; and how many at most */
    near: phone ? 26 : 45,
    far: phone ? 110 : 190,
    roofs: phone ? 160 : 320,
    cells: phone ? 1400 : 5000,
    machines: phone ? 250 : 900,
    rims: phone ? 260 : 1600,
    ms: 0, // the last rebuild took this long
    builds: 0,
    walls: 0,
    parts: 0,
    props: 0,
    edges: 0,
    draws: 0,
    error: '',
  };
  const files = new Map(), // name → { state: 'loading' | 'ready' | 'failed', retry, ...what unpack() gives, geometry }
    own = {
      tPa: { value: null },
      tPb: { value: null },
      tWear: { value: null },
      tCell: { value: null },
    };
  let table = null, // boxes and openings of every cell, for the shaders
    rows = 1, // row 0: no cell at all
    stage = '', // of the pictures and shaders: '' | 'loading' | 'upload' | 'ready'
    stageAt = 0, // when to try again
    upload = 0,
    mats = null,
    walls = null,
    roofs = null,
    group = null,
    ref = null, // the tile all places are counted from
    dirty = true;
  const last = { x: 1e9, y: 0, z: 0, dx: 0, dy: 0, dz: 0, at: 0, tiles: '', k: 0 },
    lastRoof = { x: 1e9, z: 0, tiles: '' };

  /* ---------------- files ---------------- */
  function need(name) {
    const f = files.get(name);
    if (f && (f.state !== 'failed' || performance.now() < f.retry)) return f.state === 'ready' ? f : null;
    files.set(name, { state: 'loading' });
    load(name).then(
      (g) => {
        files.set(name, { ...g, state: 'ready' });
        dirty = true;
        ready();
      },
      (e) => {
        F.error = `${name}: ${(e && e.message) || e}`;
        console.warn('[world] close-up walls:', F.error);
        files.set(name, { state: 'failed', retry: performance.now() + REST });
        setTimeout(() => {
          dirty = true;
          ready();
        }, REST + 100);
      },
    );
    return null;
  }
  async function load(name) {
    const [r, { MeshoptDecoder }] = await Promise.all([
      fetch(`${base}/arch/${name}.bin${V}`),
      import('three/addons/libs/meshopt_decoder.module.js'),
    ]);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const buf = await r.arrayBuffer();
    await MeshoptDecoder.ready;
    const g = unpack(buf, MeshoptDecoder),
      short = new T.InterleavedBuffer(new Int16Array(g.data.buffer), g.stride / 2),
      signed = new T.InterleavedBuffer(new Int8Array(g.data.buffer), g.stride),
      plain = new T.InterleavedBuffer(g.data, g.stride);
    g.attributes = {
      position: new T.InterleavedBufferAttribute(short, 3, 0, false),
      normal: new T.InterleavedBufferAttribute(signed, 3, 8, true),
      aC: new T.InterleavedBufferAttribute(plain, 4, 12, true),
      aP: new T.InterleavedBufferAttribute(short, 2, 8, false),
      aO: new T.InterleavedBufferAttribute(short, 4, 10, false),
    };
    g.list = new T.BufferAttribute(g.index, 1);
    // its rows in the table of cells
    g.row = rows;
    const a = table.image.data;
    g.cells.forEach((c, i) => {
      let o = (rows + i) * ROW * 4;
      a.set(c.mouth || [0, 0, 0, 0], o);
      a.set([g.bw, g.sh, c.boxes.length, c.out], o + 4);
      for (const b of c.boxes) {
        a.set(b, (o += 8));
      }
    });
    rows += g.cells.length;
    table.needsUpdate = true;
    return g;
  }
  /** colours, bumps, roughness and dirt of the surfaces, as texture arrays. Four pictures at a time, so that no frame waits long */
  async function surfaces() {
    const n = phone ? 512 : 1024,
      m = n / 2,
      files = [...Array(LAYERS)].map((_, i) => String(i).padStart(2, '0')),
      get = async (name) => {
        const url = `${base}/arch/${n}/${name}.webp${V}`,
          r = await fetch(url);
        if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
        return r.blob();
      },
      a = new Uint8Array(n * n * 4 * LAYERS),
      b = new Uint8Array(m * m * 4 * LAYERS),
      w = new Uint8Array(m * m * 4),
      // four grey pictures stacked on top of each other → one with four channels
      weave = (d, out, at) => {
        for (let k = 0; k < 4; k++)
          for (let i = 0, q = k * m * m * 4, o = at + k; i < m * m; i++, q += 4, o += 4) out[o] = d[q];
      },
      jobs = [
        ...files.map((f, i) => [get(`pbr_a_${f}`), n, n, (d) => a.set(d, n * n * 4 * i)]),
        ...files.map((f, i) => [get(`pbr_b_${f}`), m, m * 4, (d) => weave(d, b, m * m * 4 * i)]),
        [get('wear'), m, m * 4, (d) => weave(d, w, 0)],
      ];
    for (const j of jobs) j[0].catch(() => {}); // the first one that fails is told of below
    const lane = async () => {
      const cv = document.createElement('canvas'),
        cx = cv.getContext('2d', { willReadFrequently: true });
      for (let j; (j = jobs.shift());) {
        const [blob, x, y, put] = j,
          im = await createImageBitmap(await blob);
        cv.width = x;
        cv.height = y;
        cx.drawImage(im, 0, 0, x, y);
        im.close();
        put(cx.getImageData(0, 0, x, y).data);
      }
    };
    await Promise.all([lane(), lane(), lane(), lane()]);
    const smooth = (t) => {
      t.format = T.RGBAFormat;
      t.type = T.UnsignedByteType;
      t.wrapS = t.wrapT = T.RepeatWrapping;
      t.minFilter = T.LinearMipmapLinearFilter;
      t.magFilter = T.LinearFilter;
      t.generateMipmaps = true;
      t.anisotropy = phone ? 2 : 8;
      t.needsUpdate = true;
      return t;
    };
    own.tPa.value = smooth(new T.DataArrayTexture(a, n, n, LAYERS));
    own.tPb.value = smooth(new T.DataArrayTexture(b, m, m, LAYERS));
    own.tWear.value = smooth(new T.DataTexture(w, m, m));
  }
  /** pictures and shaders are fetched and prepared while the flat walls are still shown: step by step, one for each frame that is
      drawn (city.js calls this just before), so that nothing stands still when the parts appear. → true: draw another frame */
  function prepare(r, cam, scene) {
    if (!mats || stage === 'ready') return false;
    const now = performance.now();
    if (stage === '' && now >= stageAt) {
      stage = 'loading';
      const fake = new T.Scene();
      for (const m of [mats.solid, mats.clear, mats.depth]) {
        const o = new T.Mesh(new T.BufferGeometry(), m);
        o.receiveShadow = true;
        fake.add(o);
      }
      Promise.all([surfaces(), r.compileAsync(fake, cam, scene)]).then(
        () => {
          stage = 'upload';
          ready();
        },
        (e) => {
          F.error = String((e && e.message) || e);
          console.warn('[world] close-up surfaces:', F.error);
          stage = '';
          stageAt = performance.now() + REST;
          setTimeout(ready, REST + 100);
        },
      );
    } else if (stage === 'upload') {
      const t = [own.tPa, own.tPb, own.tWear][upload++];
      if (t) r.initTexture(t.value);
      else {
        stage = 'ready';
        dirty = true;
      }
      return true;
    }
    return false;
  }

  /* ---------------- what is drawn ---------------- */
  /** a pile of parts: one list of places on the graphics chip, and for each kind of part a mesh that draws its own stretch of it */
  function pile(most, cast) {
    const P = {
      n: 0,
      most,
      keys: new Uint32Array(most),
      raw: new Float32Array(most * WORDS),
      made: new Map(), // key → { solid, clear }
      buf: null,
    };
    const buffer = () => {
      P.buf = new T.InstancedInterleavedBuffer(new Float32Array(most * WORDS), WORDS, 1);
      P.buf.setUsage(T.DynamicDrawUsage);
    };
    buffer();
    P.add = (f, cell, lod, ...v) => {
      P.keys[P.n] = (f.row + cell) * 2 + lod;
      P.raw.set(v, P.n++ * WORDS);
    };
    const mesh = (f, l, see) => {
      const g = new T.InstancedBufferGeometry();
      for (const k in f.attributes) g.setAttribute(k, f.attributes[k]);
      g.setIndex(f.list);
      g.setDrawRange(l.at + (see ? l.m : 0), see ? l.g : l.m);
      const m = new T.Mesh(g, see ? mats.clear : mats.solid);
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      m.receiveShadow = true;
      m.renderOrder = see ? 2 : 0;
      if (cast && !see) {
        m.castShadow = true;
        m.customDepthMaterial = mats.depth;
      }
      group.add(m);
      return m;
    };
    /** sort the parts by kind, send them to the chip, and set up the meshes */
    P.flush = (which) => {
      const count = new Map();
      for (let i = 0; i < P.n; i++) count.set(P.keys[i], (count.get(P.keys[i]) || 0) + 1);
      for (const m of P.made.values()) for (const o of [m.solid, m.clear]) if (o) o.visible = false;
      let at = 0,
        draws = 0;
      const start = new Map();
      for (const [key, n] of count) {
        start.set(key, at);
        let m = P.made.get(key);
        if (!m) {
          const f = which(key >> 1),
            l = f.cells[(key >> 1) - f.row].lod[key & 1];
          m = { solid: l.m ? mesh(f, l, false) : null, clear: l.g ? mesh(f, l, true) : null };
          P.made.set(key, m);
        }
        for (const o of [m.solid, m.clear]) {
          if (!o) continue;
          for (let k = 0; k < 4; k++)
            o.geometry.setAttribute(`i${k}`, new T.InterleavedBufferAttribute(P.buf, 4, at * WORDS + k * 4));
          o.geometry.instanceCount = n;
          o.visible = true;
          draws++;
        }
        at += n;
      }
      const a = P.buf.array;
      for (let i = 0; i < P.n; i++) {
        const key = P.keys[i],
          s = start.get(key);
        start.set(key, s + 1);
        a.set(P.raw.subarray(i * WORDS, i * WORDS + WORDS), s * WORDS);
      }
      P.buf.clearUpdateRanges();
      P.buf.addUpdateRange(0, Math.max(1, P.n) * WORDS);
      P.buf.needsUpdate = true;
      return draws;
    };
    return P;
  }
  function start(scene) {
    table = new T.DataTexture(new Float32Array(ROW * 256 * 4), ROW, 256, T.RGBAFormat, T.FloatType);
    table.needsUpdate = true;
    own.tCell.value = table;
    mats = G.materials(T, U, own, phone);
    group = new T.Group();
    Object.assign(F, { mats, group, own, T }); // for a look from the console (?debug)
    group.matrixAutoUpdate = false;
    scene.add(group);
    walls = pile(F.cells + 600, false); // the last wall may be a long one
    roofs = pile(F.machines + F.rims, true);
  }
  const byRow = (row) => {
    for (const f of files.values())
      if (f.state === 'ready' && row >= f.row && row < f.row + f.cells.length) return f;
  };

  /* ---------------- which walls ---------------- */
  const found = {
    d: new Float32Array(4096),
    i: new Uint32Array(4096),
    t: [],
    y: new Float32Array(4096),
    n: 0,
  };
  function keep(d, tile, o, y) {
    if (found.n === found.d.length)
      for (const k of ['d', 'i', 'y']) {
        const b = new found[k].constructor(found.n * 2);
        b.set(found[k]);
        found[k] = b;
      }
    found.d[found.n] = d;
    found.i[found.n] = o;
    found.y[found.n] = y;
    found.t[found.n++] = tile;
  }
  /** let the flat wall make way for `n` rows from its foot up */
  function makeWay(tile, o, n) {
    const s = tile.slots,
      k = o / SLOT;
    if (tile.up[k] === n) return;
    tile.up[k] = n;
    const a = tile.wallT[s[o + 14]],
      v = s[o + 15],
      many = s[o + 16];
    for (let i = v; i < v + many; i++) a.array[i * 4 + 3] = 255 - n;
    const r = (tile.touched[s[o + 14]] ||= [1e9, 0]);
    r[0] = Math.min(r[0], v * 4);
    r[1] = Math.max(r[1], (v + many) * 4);
  }
  /** the changed walls go to the graphics chip */
  function send(tiles) {
    for (const t of tiles.values())
      for (const c in t.touched || {}) {
        const [a, b] = t.touched[c];
        t.wallT[c].addUpdateRange(a, b - a);
        t.wallT[c].needsUpdate = true;
        delete t.touched[c];
      }
  }
  /** where the eye is and what it sees: { eye, P: the view's matrix, tall: pixels of the picture, tiles, lift(x, z): the ground there } */
  function update({ eye, P, tall, tiles, hilly, lift, scene }) {
    if (!F.on) {
      if (F.taken) {
        for (const [t, q] of F.taken)
          if (t.wallT && tiles.get(t.key) === t) for (const o of q) makeWay(t, o, 0);
        send(tiles);
        F.taken = null;
        group.visible = false;
        dirty = true;
      }
      return false;
    }
    if (!tiles.size) return false;
    const e = P.elements,
      lw = Math.hypot(e[3], e[7], e[11]),
      f = [e[3] / lw, e[7] / lw, e[11] / lw],
      across = (a) => {
        const d = a[0] * f[0] + a[1] * f[1] + a[2] * f[2];
        return Math.hypot(a[0] - d * f[0], a[1] - d * f[1], a[2] - d * f[2]) / lw;
      },
      fx = across([e[0], e[4], e[8]]),
      fy = across([e[1], e[5], e[9]]),
      k = Math.min(1.5, Math.max(0.5, (fy * tall) / 2 / 1200)),
      far = F.far * k,
      list = [...tiles.keys()].join();
    if (ref && !tiles.has(ref.key)) {
      ref = null;
      dirty = true;
    }
    const step = Math.hypot(eye[0] - last.x, eye[1] - last.y, eye[2] - last.z),
      turn = f[0] * last.dx + f[1] * last.dy + f[2] * last.dz;
    if (!dirty && list === last.tiles && step < 4 && turn > 0.99 && Math.abs(k / last.k - 1) < 0.05) {
      place();
      return false;
    }
    const now = performance.now();
    if (now - last.at < 120 && ref) {
      place();
      return true;
    }
    let top = 0;
    for (const t of tiles.values()) top = Math.max(top, t.stats.tallest || 0);
    const t0 = now;
    Object.assign(last, {
      x: eye[0],
      y: eye[1],
      z: eye[2],
      dx: f[0],
      dy: f[1],
      dz: f[2],
      at: now,
      tiles: list,
      k,
    });
    dirty = false;
    // 1. the walls in reach that face the eye
    found.n = 0;
    found.t.length = 0;
    const cone = Math.hypot(1 / fx, 1 / fy),
      open = Math.atan(cone) + 0.28; // the view, corner to corner, and what a turn brings in before the next look
    if (hilly || eye[1] < top + far)
      for (const [key, t] of tiles) {
        const s = t.slots;
        if (!s) continue;
        t.key = key;
        if (!t.up) {
          t.up = new Uint8Array(s.length / SLOT); // how many rows of each wall are parts now
          t.touched = {};
        }
        const X = eye[0] - t.group.position.x,
          Z = eye[2] - t.group.position.z,
          reach = far + 4;
        if (Math.max(Math.abs(X), Math.abs(Z)) > t.size / 2 + reach) continue;
        for (let o = 0; o < s.length; o += SLOT) {
          const x0 = s[o] - X,
            z0 = s[o + 1] - Z;
          if (x0 * s[o + 4] + z0 * s[o + 5] > -0.05) continue; // it looks the other way
          const dx = s[o + 2] - s[o],
            dz = s[o + 3] - s[o + 1],
            l2 = dx * dx + dz * dz,
            u = Math.min(1, Math.max(0, -(x0 * dx + z0 * dz) / l2)),
            hx = x0 + dx * u,
            hz = z0 + dz * u,
            h2 = hx * hx + hz * hz;
          if (h2 > far * far) continue;
          const up = hilly ? lift(s[o + 17] + t.group.position.x, s[o + 18] + t.group.position.z) : 0,
            y0 = s[o + 20] + up - eye[1],
            y1 = y0 + s[o + 7] * s[o + 8],
            hy = y0 > 0 ? y0 : y1 < 0 ? y1 : 0,
            d = Math.sqrt(h2 + hy * hy);
          if (d > far) continue;
          // the ball around it, against the cone of the view
          const mx = x0 + dx / 2,
            mz = z0 + dz / 2,
            my = (y0 + y1) / 2,
            m = Math.hypot(mx, my, mz),
            r = Math.hypot(Math.sqrt(l2) / 2, (y1 - y0) / 2) + 1.5;
          if (m > r) {
            const c = (mx * f[0] + my * f[1] + mz * f[2]) / m;
            if (Math.acos(Math.max(-1, Math.min(1, c))) - Math.asin(r / m) > open) continue;
          }
          keep(d, t, o, up);
        }
      }
    if (found.n && !mats) start(scene);
    if (!mats) return false;
    const any = found.n > 0 && stage === 'ready';
    // 2. nearest first, until there are enough
    ref ||= tiles.values().next().value;
    const RX = ref.group.position.x,
      RZ = ref.group.position.z,
      order = new Uint32Array(found.n).map((_, i) => i).sort((a, b) => found.d[a] - found.d[b]),
      was = F.taken || new Map(), // tile → slots built from parts
      taken = (F.taken = new Map());
    walls.n = 0;
    F.walls = 0;
    if (!any) {
      for (const i of order)
        need(found.t[i].slots[found.i[i] + 6] ? NAME[found.t[i].slots[found.i[i] + 9]] : 'blank');
      if (order.length) for (const n of ['blank', 'entry', 'roof']) need(n);
    } else
      for (const i of order) {
        if (walls.n >= F.cells) break;
        const t = found.t[i],
          o = found.i[i],
          n = build(t, o, found.y[i], t.group.position.x - RX, t.group.position.z - RZ, eye, k, hilly);
        if (!n) continue;
        F.walls++;
        makeWay(t, o, n);
        let q = taken.get(t);
        if (!q) taken.set(t, (q = new Set()));
        q.add(o);
      }
    // 3. the flat walls come back where parts have gone
    for (const [t, q] of was)
      if (t.wallT && tiles.get(t.key) === t) {
        const now = taken.get(t);
        for (const o of q) if (!now || !now.has(o)) makeWay(t, o, 0);
      }
    send(tiles);
    group.visible = true;
    F.parts = walls.n;
    F.draws = walls.flush(byRow);
    machines(tiles, eye, k, RX, RZ, list, any);
    place();
    F.ms = performance.now() - t0;
    F.builds++;
    return false;
  }
  /** one wall from parts → how many rows of it; 0 while a file is on its way */
  function build(t, o, up, X, Z, eye, k, hilly) {
    const s = t.slots,
      bays = s[o + 6],
      name = NAME[s[o + 9]],
      blank = !bays,
      f = need(blank ? 'blank' : name),
      row0 = s[o + 21],
      shop = !blank && s[o + 10] && !row0 ? need('shop') : null,
      door = !blank && !row0 && s[o + 19] >= 0 ? need('entry') : null,
      ground = hilly && s[o + 20] < 0.01,
      under = ground ? need('roof') : null;
    if (
      !f ||
      (!blank && s[o + 10] && !row0 && !shop) ||
      (!blank && !row0 && s[o + 19] >= 0 && !door) ||
      (ground && !under)
    )
      return 0;
    const x0 = s[o] + X,
      z0 = s[o + 1] + Z,
      dx = s[o + 2] - s[o],
      dz = s[o + 3] - s[o + 1],
      len = Math.hypot(dx, dz),
      rx = dx / len,
      rz = dz / len,
      high = s[o + 8],
      foot = s[o + 20],
      seed = s[o + 11],
      tint = s[o + 12],
      layer = s[o + 9],
      u0 = s[o + 13],
      ax = s[o + 17] + X,
      az = s[o + 18] + Z,
      ex = eye[0] - ref.group.position.x,
      ez = eye[2] - ref.group.position.z,
      near = F.near * k,
      far = F.far * k;
    const plinth = () =>
      ground &&
      walls.add(under, PLINTH, 0, x0, foot, z0, 1, rx, rz, len, 0, tint, seed, 0, layer, ax, az, 0, 0);
    if (walls.n + 2 > walls.most) return 0;
    if (blank) {
      const rows = s[o + 7],
        c = f.names.indexOf(name) + (u0 ? 1 : 0);
      plinth();
      walls.add(f, c, 0, x0, foot, z0, rows * high, rx, rz, len, 0, tint, seed, row0, layer, ax, az, 0, 0);
      return rows;
    }
    const w = len / bays,
      veil = t.veil,
      rooms = t.rooms,
      v0 = s[o + 22];
    // how high up the parts still make a difference
    const h = Math.hypot(
        Math.max(0, Math.abs((ex - x0) * rx + (ez - z0) * rz - len / 2) - len / 2),
        (ex - x0) * rz - (ez - z0) * rx,
      ),
      reach = eye[1] - up - foot + Math.sqrt(Math.max(0, far * far - h * h)),
      rows = Math.min(s[o + 7], Math.max(1, Math.floor(reach / high)), 250),
      cell = (b, r) => {
        // which file, and which cell of it
        const row = row0 + r;
        if (b < 0 || b >= bays || r < 0 || r >= s[o + 7]) return null;
        if (!row && b === s[o + 19] && door) {
          const e = door.names.indexOf(name);
          if (e >= 0) return [door, e];
        }
        return !row && shop ? [shop, (u0 + b) % 4] : [f, ((u0 + b) % 4) + 4 * (row % 4)];
      },
      id = (c) => (c ? c[0].row + c[1] : 0);
    if (walls.n + bays * rows + 2 > walls.most) return 0;
    plinth();
    for (let b = 0; b < bays; b++) {
      const cx = x0 + rx * w * (b + 0.5),
        cz = z0 + rz * w * (b + 0.5),
        c2 = (cx - ex) ** 2 + (cz - ez) ** 2;
      for (let r = veil[v0 + b]; r < rows; r++) {
        const c = cell(b, r),
          cy = foot + up + (r + 0.5) * high - eye[1],
          lod = c2 + cy * cy < near * near ? 0 : 1;
        const a = id(cell(b, r + 1)),
          l = id(cell(b - 1, r)),
          q = id(cell(b + 1, r));
        walls.add(
          c[0],
          c[1],
          lod,
          x0 + rx * w * b,
          foot + r * high,
          z0 + rz * w * b,
          high / c[0].sh,
          rx,
          rz,
          w / c[0].bw,
          u0 + b + 0.99 * squeeze(rooms[v0 + b], c[0].cells[c[1]].in),
          tint,
          seed,
          row0 + r,
          layer + (c[0] === shop ? 64 : c[0] === door ? 128 : 0),
          ax,
          az,
          id(c) + a * 256,
          l + q * 256,
        );
      }
    }
    return rows;
  }
  /** what stands on the roofs. It throws shadows, and they are drawn again only when this list changes */
  function machines(tiles, eye, k, RX, RZ, list, any) {
    const far = F.roofs * k,
      move = Math.hypot(eye[0] - lastRoof.x, eye[2] - lastRoof.z);
    if (list === lastRoof.tiles && move < far * 0.12 && lastRoof.ok && lastRoof.ref === ref) return;
    const f = any ? need('roof') : null,
      had = roofs.n;
    roofs.n = 0;
    Object.assign(lastRoof, { x: eye[0], z: eye[2], tiles: list, ok: !!f, ref });
    if (f && eye[1] < far * 1.5) {
      const near = [];
      for (const t of tiles.values()) {
        const p = t.props,
          X = t.group.position.x,
          Z = t.group.position.z;
        if (!p) continue;
        for (let o = 0; o < p.length; o += PROP) {
          const d = Math.hypot(p[o] + X - eye[0], p[o + 1] - eye[1], p[o + 2] + Z - eye[2]);
          if (d < far) near.push([d, t, o]);
        }
      }
      near.sort((a, b) => a[0] - b[0]);
      for (const [d, t, o] of near.slice(0, F.machines)) {
        const p = t.props,
          X = t.group.position.x - RX,
          Z = t.group.position.z - RZ;
        roofs.add(
          f,
          p[o + 4],
          d < F.near * k ? 0 : 1,
          p[o] + X,
          p[o + 1],
          p[o + 2] + Z,
          1,
          Math.cos(p[o + 3]),
          Math.sin(p[o + 3]),
          1,
          0,
          p[o + 5],
          o % 251,
          3,
          255,
          p[o + 6] + X,
          p[o + 7] + Z,
          0,
          0,
        );
      }
    }
    F.props = roofs.n;
    if (f && f.cells.length > COPING && eye[1] < far * 1.5) {
      const near = [];
      for (const t of tiles.values()) {
        const p = t.rims,
          X = t.group.position.x - eye[0],
          Z = t.group.position.z - eye[2];
        if (!p || Math.max(Math.abs(X), Math.abs(Z)) > t.size / 2 + far) continue;
        for (let o = 0; o < p.length; o += RIM) {
          const d = Math.hypot(p[o] + X, p[o + 4] - eye[1], p[o + 1] + Z) - p[o + 2] / 2;
          if (d < far) near.push([d, t, o]);
        }
      }
      near.sort((a, b) => a[0] - b[0]);
      for (const [d, t, o] of near.slice(0, F.rims)) {
        const p = t.rims,
          X = t.group.position.x - RX,
          Z = t.group.position.z - RZ,
          rx = Math.cos(p[o + 3]),
          rz = Math.sin(p[o + 3]);
        // it reaches 5 cm past the corner at both ends, as the stone does over the street
        const at = [p[o] + X - rx * 0.05, p[o + 4], p[o + 1] + Z - rz * 0.05, 1, rx, rz, p[o + 2] + 0.1];
        roofs.add(
          f,
          COPING,
          d < F.near * k ? 0 : 1,
          ...at,
          0,
          p[o + 8],
          p[o + 5],
          3,
          255,
          p[o + 6] + X,
          p[o + 7] + Z,
          0,
          0,
        );
      }
    }
    F.edges = roofs.n - F.props;
    F.roofDraws = roofs.flush(byRow);
    if (had || roofs.n) moved();
  }
  /** all places are counted from one tile, so they move with it */
  function place() {
    if (!group || !ref) return;
    group.matrix.makeTranslation(ref.group.position.x, 0, ref.group.position.z);
    group.updateMatrixWorld(true);
  }
  return {
    F,
    update,
    prepare,
    files,
    /** something about the ground or the light of the walls has changed */
    stir() {
      dirty = true;
    },
    env(v) {
      if (mats) mats.solid.envMapIntensity = mats.clear.envMapIntensity = v;
    },
  };
}
