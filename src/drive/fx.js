/* What flies off the car: sparks, glass, smoke, dust, water. The effects are files made for Effekseer (tools/effects/ writes them),
   played by Effekseer's own WebGL runtime in assets/lib/effekseer/, which comes with the first drive. Until it is there, or if it
   does not come, the simpler puffs of carview.js do.
   The runtime draws on the map's own graphics context. So that MapLibre and three.js find it as they left it, everything that
   touches the context happens in draw(), which the car's layer calls in its turn; load() only fetches. */
export const EFFECTS = ['crash', 'wreck', 'tap', 'breath', 'scrape', 'smoke', 'dust', 'splash'],
  PICTURES = ['puff', 'shard', 'chip', 'glow', 'streak', 'ring'];
const V = new URL(import.meta.url).search; // the stamp of this version: a new one is fetched again
/** these give light themselves: night does not dim them */
const GLOWS = new Set(['crash', 'tap', 'scrape']);

const LAMP = [0.34, 0.26, 0.17];
/** how bright something white is on the screen under this light (lamp: 0…1, a lit street at night): the same curve as three's ACES, without its turn of the hues */
export function litWhite(sky, sun, exposure, lamp = 0) {
  return [0, 1, 2].map((i) => {
    const x = ((sky[i] * 1.5 + sun[i] * 0.5 + LAMP[i] * lamp) * exposure) / 0.6,
      y = (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.432951) + 0.238081);
    return Math.round(255 * Math.min(1, Math.max(0, y)) ** (1 / 2.2));
  });
}
/** The map's camera keeps its turn in the projection, and its view only moves. Particles that face the camera need the two apart.
    P: the projection, I: its inverse (both 16 numbers, column by column); gives back { R: the turn, P: the projection without it } */
export function unturn(P, I) {
  const at = (x, y, z) => {
      const w = I[3] * x + I[7] * y + I[11] * z + I[15];
      return [0, 1, 2].map((i) => (I[i] * x + I[i + 4] * y + I[i + 8] * z + I[i + 12]) / w);
    },
    unit = (a) => {
      const l = Math.hypot(...a) || 1;
      return a.map((v) => v / l);
    },
    cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const ahead = unit(at(0, 0, 0)),
    z = ahead.map((v) => -v),
    x = unit(cross(unit(at(0, 0.5, 0)), z)),
    y = cross(z, x),
    R = [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, 0, 0, 0, 1],
    Q = new Float32Array(16);
  // P × the turn back (its transpose)
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += P[r + 4 * k] * R[c + 4 * k];
      Q[r + 4 * c] = s;
    }
  return { R, P: Q };
}

export function createFx({ phone = false, base = 'assets/drive/fx', lib = 'assets/lib/effekseer' } = {}) {
  const F = { state: 'off', on: true, played: 0, alive: 0, error: '' },
    wait = [],
    running = new Map(),
    shots = [];
  let files = null,
    ctx = null,
    owner = null,
    effects = {},
    due = 0,
    ax = 0, // the drive's anchor moves with the car; the effects keep their own, or what flies would jump along
    az = 0,
    loading = null;
  const view = new Float32Array(16);

  /* ---------------- fetching: nothing here touches the graphics context ---------------- */
  const script = () =>
    window.effekseer
      ? Promise.resolve()
      : new Promise((ok, no) => {
          const s = document.createElement('script');
          s.src = `${lib}/effekseer.min.js${V}`;
          s.onload = ok;
          s.onerror = () => no(new Error('effekseer.min.js did not load'));
          document.head.append(s);
        });
  const get = async (url, as) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return r[as]();
  };
  const picture = async (url) => {
    const i = new Image();
    i.src = url;
    await i.decode();
    return i;
  };
  function load() {
    if (files) return Promise.resolve(true);
    return (loading ||= (async () => {
      F.state = 'loading';
      const [fx, pics] = await Promise.all([
        Promise.all(EFFECTS.map((n) => get(`${base}/${n}.efkefc${V}`, 'arrayBuffer'))),
        Promise.all(PICTURES.map((n) => picture(`${base}/${n}.png${V}`))),
        script().then(
          () =>
            new Promise((ok, no) =>
              window.effekseer.initRuntime(`${lib}/effekseer.wasm${V}`, ok, () =>
                no(new Error('effekseer.wasm did not load')),
              ),
            ),
        ),
      ]);
      files = {
        fx: Object.fromEntries(EFFECTS.map((n, i) => [n, fx[i]])),
        pics: Object.fromEntries(PICTURES.map((n, i) => [`${n}.png`, pics[i]])),
      };
      F.state = 'fetched';
      return true;
    })().catch((e) => {
      F.state = 'failed'; // the next drive tries again
      F.error = String((e && e.message) || e);
      loading = null;
      console.warn('[world] sparks and smoke stay simple:', F.error);
      return false;
    }));
  }
  /** in the layer's turn, once for each graphics context */
  function setup(gl) {
    const had = Object.getOwnPropertyDescriptor(window, 'gl');
    try {
      const c = window.effekseer.createContext();
      c.init(gl, { instanceMaxCount: phone ? 1500 : 4000, squareMaxCount: phone ? 2000 : 6000 });
      c.setRestorationOfStatesFlag(false); // we do that ourselves, and cheaper
      c.setResourceLoader((path, ok, no) => {
        const p = files.pics[path.split('/').pop()];
        if (p) ok(p);
        else no('unknown', path);
      });
      for (const n of EFFECTS) {
        effects[n] = c.loadEffect(files.fx[n], 1, undefined, (why, path) => {
          throw new Error(`${n}: ${why} ${path}`);
        });
        if (!effects[n].isLoaded) throw new Error(`${n} is not complete`);
      }
      ctx = c;
      owner = gl;
      F.state = 'ready';
    } catch (e) {
      F.state = 'failed';
      F.error = String((e && e.message) || e);
      console.warn('[world] sparks and smoke stay simple:', F.error);
    } finally {
      // it leaves a global behind; nobody needs it
      if (had) Object.defineProperty(window, 'gl', had);
      else delete window.gl;
    }
  }
  /** the phone took the graphics chip away: what was on it is gone, and is made again with the next picture */
  function lost() {
    ctx = owner = null;
    effects = {};
    running.clear();
    shots.length = 0;
    if (files) F.state = 'fetched';
  }

  /* ---------------- what the drive asks for, in its own metres ---------------- */
  /** ready to play? Otherwise the caller draws a puff */
  const ready = () => F.on && F.state === 'ready';
  /** once: a crash. yaw: where "away" points, as atan2(east, south) */
  function play(name, x, y, z, yaw = 0, k = 1) {
    if (ready()) wait.push({ name, x: x - ax, y, z: z - az, yaw, k });
  }
  /** as long as it is asked for each frame, with k > 0: smoke from a wheel */
  function run(key, name, k, x, y, z, yaw = 0) {
    const id = `${name}:${key}`,
      r = running.get(id);
    if (!(k > 0) || !ready()) {
      if (r && !r.end) r.end = 1;
      return;
    }
    if (r) Object.assign(r, { x: x - ax, y, z: z - az, yaw, want: k, end: 0 });
    else running.set(id, { name, x: x - ax, y, z: z - az, yaw, want: k, k: 0, h: null, end: 0 });
  }
  function shift(dx, dz) {
    ax += dx;
    az += dz;
  }
  function clear() {
    wait.length = shots.length = 0;
    running.clear();
    if (ctx) ctx.stopAll();
    ax = az = due = 0;
  }
  const tick = (dt) => {
    due = Math.min(0.25, due + dt);
  };

  /* ---------------- one picture ---------------- */
  const paint = (h, name, k, light) =>
    GLOWS.has(name) ? h.setAllColor(255, 255, 255, 255) : h.setAllColor(...light, Math.round(255 * k));
  /** cam: three's camera; root: where the drive's anchor lies in its scene; light: what litWhite says */
  function draw(gl, cam, root, light) {
    if (!F.on) return false;
    if (F.state === 'fetched' || (ctx && owner !== gl)) {
      if (ctx) lost();
      setup(gl);
    }
    if (!ctx) return false;
    const frames = due * 60,
      eye = cam.matrixWorld.elements.slice(12, 15);
    for (const q of wait.splice(0)) {
      const h = ctx.play(effects[q.name], q.x, q.y, q.z);
      h.setRotation(0, q.yaw, 0);
      shots.push({ h, name: q.name, k: q.k, x: q.x, y: q.y, z: q.z });
      F.played++;
    }
    for (const [id, r] of running) {
      if (r.end) {
        // the wheel stops; what it has thrown up stays in the air
        if (r.h) {
          r.h.stopRoot();
          shots.push({ h: r.h, name: r.name, k: r.k, x: r.x, y: r.y, z: r.z });
        }
        running.delete(id);
        continue;
      }
      if (!r.h) {
        r.h = ctx.play(effects[r.name], r.x, r.y, r.z);
        r.k = r.want;
        F.played++;
      }
      r.k += (r.want - r.k) * Math.min(1, due * 5);
      r.h.setLocation(r.x, r.y, r.z);
      r.h.setRotation(0, r.yaw, 0);
      paint(r.h, r.name, r.k, light);
    }
    for (let i = shots.length - 1; i >= 0; i--) {
      const q = shots[i];
      if (!q.h.exists) shots.splice(i, 1);
      else {
        // a cloud the camera flies into thins out instead of filling the picture
        const d = Math.hypot(
          root.x + ax + q.x - eye[0],
          root.y + q.y + 0.8 - eye[1],
          root.z + az + q.z - eye[2],
        );
        paint(q.h, q.name, q.k * Math.min(1, Math.max(0, (d - 0.8) / 2.6)), light);
      }
    }
    F.alive = shots.length + running.size;
    if (!F.alive) {
      due = ax = az = 0; // nothing in the air: start from the middle again, where numbers are exact
      return false;
    }
    if (frames > 0) ctx.update(frames);
    due = 0;
    const { R, P } = unturn(cam.projectionMatrix.elements, cam.projectionMatrixInverse.elements),
      o = [root.x + ax - eye[0], root.y - eye[1], root.z + az - eye[2]];
    view.set(R);
    for (let i = 0; i < 3; i++) view[12 + i] = R[i] * o[0] + R[4 + i] * o[1] + R[8 + i] * o[2];
    ctx.setProjectionMatrix(P);
    ctx.setCameraMatrix(view);
    ctx.draw();
    gl.bindVertexArray(null);
    return true;
  }
  return {
    F,
    load,
    ready,
    play,
    run,
    shift,
    clear,
    tick,
    draw,
    lost,
    left: () => (ctx ? ctx.getRestInstancesCount() : 0),
  };
}
