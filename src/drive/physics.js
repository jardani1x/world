/* The driving physics: a car or a bus on sprung wheels with an engine, gearbox and tyres, simulated by Jolt Physics
   (https://github.com/jrouwe/JoltPhysics, its own WebAssembly build). No drawing and no DOM: tests run it in Node.
   Frame: metres, x east, y up, z south. The car's own axes are Jolt's: +Z forward, +X left, +Y up. */
import { clamp } from '../util.js';
import { VEHICLES } from './vehicles.js';

const STILL = 0,
  MOVING = 1,
  OTHER = 2,
  LAYERS = 3; // object layers: ground and walls · the player's car · other traffic
const G = 9.81,
  STEP = 1 / 60;
export const GRIP = { road: 1, pave: 0.96, off: 0.62, wet: 0.35 };

/** loads Jolt once. init: the module's default export; locate: where its .wasm file is */
let lib = null;
export const loadJolt = (init, options) =>
  (lib ||= init(options).catch((e) => {
    lib = null;
    throw e;
  }));

export function createPhysics(
  J,
  {
    surfaceAt = () => 'road',
    heightAt = () => 0,
    onHit = () => {},
    rough = null,
    vehicle = VEHICLES.car /* what you drive */,
  } = {},
) {
  const K = vehicle,
    keep = [],
    own = (o) => {
      keep.push(o);
      return o;
    },
    free = (o) => J.destroy(o);
  /* ---------------- world ---------------- */
  const s = new J.JoltSettings();
  s.mMaxBodies = 2048;
  s.mMaxBodyPairs = 4096;
  s.mMaxContactConstraints = 2048;
  const pairs = new J.ObjectLayerPairFilterTable(LAYERS);
  for (const [a, b] of [
    [STILL, MOVING],
    [STILL, OTHER],
    [MOVING, OTHER],
    [OTHER, OTHER],
  ])
    pairs.EnableCollision(a, b);
  const bp0 = own(new J.BroadPhaseLayer(0)),
    bp1 = own(new J.BroadPhaseLayer(1)),
    bpi = new J.BroadPhaseLayerInterfaceTable(LAYERS, 2);
  bpi.MapObjectToBroadPhaseLayer(STILL, bp0);
  bpi.MapObjectToBroadPhaseLayer(MOVING, bp1);
  bpi.MapObjectToBroadPhaseLayer(OTHER, bp1);
  s.mObjectLayerPairFilter = pairs;
  s.mBroadPhaseLayerInterface = bpi;
  s.mObjectVsBroadPhaseLayerFilter = new J.ObjectVsBroadPhaseLayerFilterTable(bpi, 2, pairs, LAYERS);
  const jolt = new J.JoltInterface(s);
  free(s);
  const sys = jolt.GetPhysicsSystem(),
    BI = sys.GetBodyInterface();
  const v3 = (x, y, z) => new J.Vec3(x, y, z),
    tmpV = own(v3(0, 0, 0)),
    tmpS = own(v3(0, 0, 0)),
    tmpR = own(new J.RVec3(0, 0, 0)),
    tmpQ = own(new J.Quat(0, 0, 0, 1));
  tmpV.Set(0, -G, 0);
  sys.SetGravity(tmpV);
  const P = {
    t: 0,
    acc: 0,
    steps: 0,
    car: null,
    ground: null,
    still: new Map(),
    others: new Map(),
    last: null,
    rough, // (x, z) → height of uneven ground, or null: flat (rough.js)
    ox: 0, // how far the middle has been moved by shift(): the humps stay where they are
    oz: 0,
    rub: null, // where the car last touched something upright, and when
  };
  const setR = (x, y, z) => {
      tmpR.Set(x, y, z);
      return tmpR;
    },
    setV = (x, y, z) => {
      tmpV.Set(x, y, z);
      return tmpV;
    },
    size = (x, y, z) => {
      tmpS.Set(x, y, z);
      return tmpS;
    } /* apart from setV, because both are used in one call */,
    setQ = (x, y, z, w) => {
      tmpQ.Set(x, y, z, w);
      return tmpQ;
    };
  /** facing (hx, hz) on the ground → rotation about the upright axis */
  const facing = (hx, hz) => {
    const a = Math.atan2(hx, hz) / 2;
    return [0, Math.sin(a), 0, Math.cos(a)];
  };
  /** How what you drive stands at (x, z), facing (hx, hz): with all four wheels on the ground, leaning as the slope does, and its
      middle `up` metres above the road. { p, q, f }: where, its rotation, and which way it points */
  function stand(x, z, hx, hz, up) {
    const long = Math.hypot(hx, hz) || 1; // what points uphill is shorter on the map
    hx /= long;
    hz /= long;
    const at = (ahead, left) => heightAt(x + hx * ahead + hz * left, z + hz * ahead - hx * left),
      fl = at(K.front, K.track),
      fr = at(K.front, -K.track),
      rl = at(-K.rear, K.track),
      rr = at(-K.rear, -K.track),
      climb = (fl + fr - rl - rr) / 2 / (K.front + K.rear),
      bank = (fl + rl - fr - rr) / 4 / K.track,
      nx = -climb * hx - bank * hz,
      nz = -climb * hz + bank * hx,
      n = Math.hypot(nx, 1, nz), // (nx, 1, nz) / n points straight up out of the ground
      [, ty, , tw] = facing(hx, hz),
      l = Math.hypot(nz, nx, n + 1),
      // turned to face that way first, then leant over
      q = [(nz * tw + nx * ty) / l, ((n + 1) * ty) / l, (nz * ty - nx * tw) / l, ((n + 1) * tw) / l];
    return {
      p: [x + (nx / n) * up, (fl + fr + rl + rr) / 4 + up / n, z + (nz / n) * up],
      q,
      f: [
        2 * (q[0] * q[2] + q[3] * q[1]),
        2 * (q[1] * q[2] - q[3] * q[0]),
        1 - 2 * (q[0] * q[0] + q[1] * q[1]),
      ],
    };
  }
  function body(shape, pos, q, motion, layer, tweak = () => {}) {
    const c = new J.BodyCreationSettings(shape, setR(...pos), setQ(...q), motion, layer);
    tweak(c);
    const b = BI.CreateBody(c);
    free(c);
    BI.AddBody(
      b.GetID(),
      motion === J.EMotionType_Static ? J.EActivation_DontActivate : J.EActivation_Activate,
    );
    return b;
  }
  function remove(b) {
    if (!b) return;
    const id = b.GetID();
    BI.RemoveBody(id);
    BI.DestroyBody(id);
  }
  const made = (settings) => {
    const r = settings.Create();
    if (r.HasError()) throw new Error('shape: ' + r.GetError().c_str());
    const sh = r.Get();
    sh.AddRef();
    free(settings);
    return sh;
  };

  /* ---------------- ground: a square of heights around the car, made again as it moves on (as Terrain3D does) ---------------- */
  const N = 64,
    CELL = 4,
    SIDE = (N - 1) * CELL;
  let gx = NaN,
    gz = NaN,
    gv = -1;
  function ground(x, z, version = 0) {
    if (P.ground && version === gv && Math.max(Math.abs(x - gx), Math.abs(z - gz)) < SIDE * 0.25)
      return false;
    gx = Math.round(x / CELL) * CELL;
    gz = Math.round(z / CELL) * CELL;
    gv = version;
    const h = new J.HeightFieldShapeSettings(),
      x0 = gx - SIDE / 2,
      z0 = gz - SIDE / 2;
    let base = heightAt(gx, gz);
    if (!Number.isFinite(base)) base = 0;
    h.mOffset = setV(-SIDE / 2, 0, -SIDE / 2);
    h.mScale = setV(CELL, 1, CELL);
    h.mSampleCount = N;
    h.mBlockSize = 4;
    h.mHeightSamples.resize(N * N);
    const at = J.getPointer(h.mHeightSamples.data()) >> 2;
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) J.HEAPF32[at + j * N + i] = heightAt(x0 + i * CELL, z0 + j * CELL) - base;
    const shape = made(h),
      old = P.ground;
    P.ground = body(shape, [gx, base, gz], [0, 0, 0, 1], J.EMotionType_Static, STILL, (c) => {
      c.mFriction = 1;
    });
    shape.Release();
    remove(old);
    return true;
  }

  /* ---------------- buildings and tree trunks, in cells that come and go ---------------- */
  /** walls: x0, z0, x1, z1, nx, nz, height … (n points out of the building); trunks: x, z, height … */
  function addCell(key, walls, trunks) {
    if (P.still.has(key)) return;
    const c = new J.StaticCompoundShapeSettings();
    let n = 0,
      cx = 0,
      cz = 0;
    if (walls.length) {
      cx = walls[0];
      cz = walls[1];
    } else if (trunks.length) {
      cx = trunks[0];
      cz = trunks[1];
    }
    const y0 = heightAt(cx, cz);
    for (let i = 0; i < walls.length; i += 7) {
      const [x0, z0, x1, z1, nx, nz, h] = walls.slice(i, i + 7),
        dx = x1 - x0,
        dz = z1 - z0,
        l = Math.hypot(dx, dz),
        T = 0.3,
        H = Math.min(h, 9) + 3,
        mx = (x0 + x1) / 2 - nx * T,
        mz = (z0 + z1) / 2 - nz * T,
        b = new J.BoxShapeSettings(size(l / 2, H / 2, T), 0.02);
      if (l < 0.12) {
        free(b);
        continue;
      }
      const a = -Math.atan2(dz, dx) / 2;
      c.AddShape(
        setV(mx - cx, heightAt(mx, mz) - y0 + H / 2 - 1.5, mz - cz),
        setQ(0, Math.sin(a), 0, Math.cos(a)),
        b,
        0,
      );
      n++;
    }
    for (let i = 0; i < trunks.length; i += 3) {
      const h = trunks[i + 2],
        r = Math.min(0.42, 0.1 + h * 0.018);
      c.AddShape(
        setV(trunks[i] - cx, heightAt(trunks[i], trunks[i + 1]) - y0 + 1.6, trunks[i + 1] - cz),
        setQ(0, 0, 0, 1),
        new J.CylinderShapeSettings(2, r, 0.02),
        0,
      );
      n++;
    }
    if (!n) {
      free(c);
      P.still.set(key, null);
      return;
    }
    if (n === 1)
      c.AddShape(setV(0, -400, 0), setQ(0, 0, 0, 1), new J.BoxShapeSettings(size(0.1, 0.1, 0.1), 0.02), 0); // a compound needs two parts
    const shape = made(c);
    P.still.set(
      key,
      body(shape, [cx, y0, cz], [0, 0, 0, 1], J.EMotionType_Static, STILL, (b) => {
        b.mFriction = 0.35;
        b.mRestitution = 0.12;
      }),
    );
    shape.Release();
  }
  const dropCell = (key) => {
    const b = P.still.get(key);
    if (b) remove(b);
    P.still.delete(key);
  };

  /* ---------------- the car ---------------- */
  const curve = (c, pts) => {
    c.Clear();
    c.Reserve(pts.length);
    for (const [x, y] of pts) c.AddPoint(x, y);
  };
  function spawn(x, z, hx, hz) {
    if (P.car) {
      place(x, z, hx, hz);
      return P.car;
    }
    const hull = new J.StaticCompoundShapeSettings();
    for (const [x, y, z, a, b, c, r] of K.hull)
      hull.AddShape(setV(x, y, z), setQ(0, 0, 0, 1), new J.BoxShapeSettings(size(a, b, c), r), 0);
    const inner = made(hull),
      shape = new J.OffsetCenterOfMassShape(inner, setV(...K.sink));
    shape.AddRef();
    const s = stand(x, z, hx, hz, K.spawn),
      b = body(shape, s.p, s.q, J.EMotionType_Dynamic, MOVING, (c) => {
        c.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia;
        c.mMassPropertiesOverride.mMass = K.mass;
        c.mEnhancedInternalEdgeRemoval = true;
        c.mFriction = 0.35;
        c.mRestitution = 0.1;
        c.mLinearDamping = 0;
        c.mAngularDamping = 0.12;
        c.mMotionQuality = J.EMotionQuality_LinearCast;
        c.mAllowSleeping = false;
      });
    inner.Release();
    shape.Release();
    const vs = new J.VehicleConstraintSettings();
    vs.mMaxPitchRollAngle = (70 * Math.PI) / 180;
    vs.mWheels.clear();
    for (let i = 0; i < 4; i++) {
      const f = i < 2,
        w = new J.WheelSettingsWV();
      w.mPosition = setV((i % 2 ? -1 : 1) * K.track, K.hub, f ? K.front : -K.rear);
      w.mRadius = K.wheelR;
      w.mWidth = K.wheelW;
      w.mSuspensionMinLength = K.travel[0];
      w.mSuspensionMaxLength = K.travel[1];
      w.mSuspensionSpring.mFrequency = K.spring[f ? 0 : 1];
      w.mSuspensionSpring.mDamping = K.damping;
      w.mMaxSteerAngle = f ? K.lock : 0;
      w.mMaxBrakeTorque = K.brakes[f ? 0 : 1];
      w.mMaxHandBrakeTorque = f ? 0 : K.brakes[2];
      w.mInertia = K.inertia[f ? 0 : 1];
      w.mAngularDamping = 0.12;
      curve(w.mLongitudinalFriction, K.tyre.along);
      curve(w.mLateralFriction, K.tyre.side);
      vs.mWheels.push_back(w);
    }
    const cs = new J.WheeledVehicleControllerSettings(),
      e = cs.mEngine,
      t = cs.mTransmission;
    e.mMaxTorque = K.engine.torque;
    e.mMinRPM = K.engine.idle;
    e.mMaxRPM = K.engine.most;
    e.mInertia = K.engine.inertia;
    e.mAngularDamping = 0.25;
    curve(e.mNormalizedTorque, K.engine.curve);
    t.mGearRatios.clear();
    for (const r of K.gears) t.mGearRatios.push_back(r);
    t.mReverseGearRatios.clear();
    t.mReverseGearRatios.push_back(K.back);
    t.mShiftUpRPM = K.up[0] + K.up[1];
    t.mShiftDownRPM = K.down[0] + K.down[1];
    t.mSwitchTime = K.change;
    t.mClutchReleaseTime = 0.12;
    t.mSwitchLatency = 0.35;
    t.mClutchStrength = K.clutch;
    cs.mDifferentials.clear();
    for (const [l, r, q] of K.drive) {
      const d = new J.VehicleDifferentialSettings();
      d.mLeftWheel = l;
      d.mRightWheel = r;
      d.mDifferentialRatio = K.final;
      d.mEngineTorqueRatio = q;
      d.mLimitedSlipRatio = 1.4;
      cs.mDifferentials.push_back(d);
      free(d);
    }
    cs.mDifferentialLimitedSlipRatio = 1.4;
    vs.mController = cs;
    vs.mAntiRollBars.clear();
    for (const [l, r, k] of [
      [0, 1, K.bars[0]],
      [2, 3, K.bars[1]],
    ]) {
      const a = new J.VehicleAntiRollBar();
      a.mLeftWheel = l;
      a.mRightWheel = r;
      a.mStiffness = k;
      vs.mAntiRollBars.push_back(a);
      free(a);
    }
    const con = new J.VehicleConstraint(b, vs);
    con.SetVehicleCollisionTester(new J.VehicleCollisionTesterCastCylinder(MOVING, 0.05));
    const cb = own(new J.VehicleConstraintCallbacksJS());
    cb.GetCombinedFriction = (i, dir, f) => f * (car.grip[i] || 1);
    cb.OnPreStepCallback = cb.OnPostCollideCallback = cb.OnPostStepCallback = () => {};
    cb.SetVehicleConstraint(con);
    sys.AddConstraint(con);
    sys.AddStepListener(new J.VehicleConstraintStepListener(con));
    const ctl = J.castObject(con.GetController(), J.WheeledVehicleController),
      eng = ctl.GetEngine(),
      gb = ctl.GetTransmission();
    const wheels = [0, 1, 2, 3].map((i) => J.castObject(con.GetWheel(i), J.WheelWV)),
      axR = own(v3(0, 1, 0)),
      axU = own(v3(1, 0, 0));
    const mk = () => ({
      x: 0,
      y: 0,
      z: 0,
      q: [0, 0, 0, 1],
      w: Array.from({ length: 4 }, () => ({ p: [0, 0, 0], q: [0, 0, 0, 1] })),
    });
    const car = (P.car = {
      body: b,
      con,
      ctl,
      eng,
      gb,
      wheels,
      axR,
      axU,
      input: { throttle: 0, brake: 0, steer: 0, hand: 0 },
      steer: 0,
      dirn: 1,
      grip: [1, 1, 1, 1],
      surf: ['road', 'road', 'road', 'road'],
      foot: [
        [0, 0],
        [0, 0],
        [0, 0],
        [0, 0],
      ], // where each wheel stands
      bump: [0, 0, 0, 0], // how far uneven ground lifts each wheel, metres (rough.js)
      soft: [0, 0, 0, 0], // 1 once a wheel is off the road for good
      prev: mk(),
      now: mk(),
      speed: 0,
      fwd: 0,
      rpm: K.engine.idle,
      gear: 1,
      load: 0,
      slip: [0, 0, 0, 0],
      side: [0, 0, 0, 0],
      touch: [0, 0, 0, 0],
      air: 0,
      v: [0, 0, 0],
      g: [0, 0],
    });
    read(car.now);
    read(car.prev);
    return car;
  }
  /** put the car down somewhere, upright and standing still, or already rolling at v m/s */
  function place(x, z, hx, hz, v = 0) {
    const id = P.car.body.GetID(),
      { p, q, f } = stand(x, z, hx, hz, K.place),
      go = f.map((a) => a * v);
    BI.SetPositionRotationAndVelocity(id, setR(...p), setQ(...q), setV(...go), size(0, 0, 0));
    BI.ActivateBody(id);
    const turn = v / K.wheelR,
      shaft = ((turn * 60) / (2 * Math.PI)) * K.final;
    let g = 0;
    if (v > 1) {
      g = 1;
      while (g < K.gears.length && shaft * K.gears[g - 1] > K.up[0] + 100) g++;
    }
    for (const w of P.car.wheels) w.SetAngularVelocity(turn);
    P.car.eng.SetCurrentRPM(Math.max(K.engine.idle, g ? shaft * K.gears[g - 1] : 0));
    P.car.gb.Set(g, g ? 1 : 0);
    Object.assign(P.car, {
      dirn: 1,
      steer: 0,
      speed: v,
      fwd: v,
      v: go,
      f,
      flipped: 0,
      air: 0,
    });
    read(P.car.now);
    read(P.car.prev);
  }
  function read(o) {
    const c = P.car,
      p = c.body.GetPosition(),
      q = c.body.GetRotation();
    o.x = p.GetX();
    o.y = p.GetY();
    o.z = p.GetZ();
    o.q = [q.GetX(), q.GetY(), q.GetZ(), q.GetW()];
    for (let i = 0; i < 4; i++) {
      const m = c.con.GetWheelLocalTransform(i, c.axR, c.axU),
        t = m.GetTranslation(),
        r = m.GetRotation().GetQuaternion();
      o.w[i].p = [t.GetX(), t.GetY(), t.GetZ()];
      o.w[i].q = [r.GetX(), r.GetY(), r.GetZ(), r.GetW()];
    }
  }

  /* ---------------- other traffic: solid boxes steered along by the street simulation, until something hits them ---------------- */
  /** list: { id, x, z, hx, hz, v, L, W, H } within reach of the car, positions in this frame */
  function traffic(list) {
    const seen = new Set();
    for (const c of list) {
      seen.add(c.id);
      let o = P.others.get(c.id);
      const y = heightAt(c.x, c.z);
      if (!o) {
        // engines and axles sit low: lorries do not topple at a nudge
        const box = made(new J.BoxShapeSettings(size(c.W / 2, c.H / 2 - 0.1, c.L / 2), 0.1)),
          shape = new J.OffsetCenterOfMassShape(box, setV(0, -c.H * 0.24, 0));
        shape.AddRef();
        box.Release();
        o = {
          id: c.id,
          L: c.L,
          W: c.W,
          H: c.H,
          loose: 0,
          seen: 1,
          body: body(
            shape,
            [c.x, y + c.H / 2 + 0.05, c.z],
            facing(c.hx, c.hz),
            J.EMotionType_Dynamic,
            OTHER,
            (b) => {
              b.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia;
              b.mMassPropertiesOverride.mMass = c.L < 3 ? 260 : c.L > 6 ? 8500 : 1450;
              b.mGravityFactor = 0;
              b.mFriction = 0.55;
              b.mAngularDamping = 0.6;
            },
          ),
        };
        shape.Release();
        P.others.set(c.id, o);
        continue;
      }
      if (o.loose) continue;
      const p = o.body.GetPosition(),
        ex = c.x - p.GetX(),
        ez = c.z - p.GetZ(),
        ey = y + c.H / 2 + 0.05 - p.GetY(),
        id = o.body.GetID();
      if (Math.hypot(ex, ez) > 6) {
        BI.SetPositionAndRotation(
          id,
          setR(c.x, y + c.H / 2 + 0.05, c.z),
          setQ(...facing(c.hx, c.hz)),
          J.EActivation_Activate,
        );
        continue;
      }
      BI.SetLinearVelocity(id, setV(c.hx * c.v + ex * 6, ey * 6, c.hz * c.v + ez * 6));
      const f = facing(c.hx, c.hz),
        q = o.body.GetRotation();
      const now = 2 * Math.atan2(q.GetY(), q.GetW()),
        want = 2 * Math.atan2(f[1], f[3]);
      let d = want - now;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      BI.SetAngularVelocity(id, setV(0, d * 6, 0));
    }
    for (const [id, o] of P.others)
      if (!seen.has(id) && !o.loose) {
        remove(o.body);
        P.others.delete(id);
      }
  }
  /** a hit car stops obeying the simulation and slides, spins and rolls on its own */
  function loosen(o) {
    if (o.loose) return;
    o.loose = P.t;
    BI.SetGravityFactor(o.body.GetID(), 1);
  }
  const looseCars = () =>
    [...P.others.values()]
      .filter((o) => o.loose)
      .map((o) => {
        const p = o.body.GetPosition(),
          q = o.body.GetRotation();
        return {
          id: o.id,
          t: P.t - o.loose,
          x: p.GetX(),
          y: p.GetY() - o.H / 2,
          z: p.GetZ(),
          q: [q.GetX(), q.GetY(), q.GetZ(), q.GetW()],
        };
      });
  const dropLoose = (id) => {
    const o = P.others.get(id);
    if (o) {
      remove(o.body);
      P.others.delete(id);
    }
  };

  /* ---------------- contacts ---------------- */
  const hits = [],
    cl = own(new J.ContactListenerJS());
  cl.OnContactValidate = () => J.ValidateResult_AcceptAllContactsForThisBodyPair;
  cl.OnContactRemoved = () => {};
  /** where the two touch: the middle (x, y, z), from there to either end (wx, wz), and which way leads from the thing that was hit to the car (nx, nz) */
  const touching = (mf, carFirst) => {
    const n = mf.mWorldSpaceNormal,
      s = carFirst ? -1 : 1,
      o = { x: 0, y: 0, z: 0, wx: 0, wz: 0, nx: n.GetX() * s, nz: n.GetZ() * s },
      many = Math.max(1, mf.mRelativeContactPointsOn1.size()),
      at = [];
    for (let i = 0; i < many; i++) {
      const p = mf.GetWorldSpaceContactPointOn1(i);
      at.push([p.GetX(), p.GetY(), p.GetZ()]); // Jolt hands out the same vector each time
      o.x += at[i][0] / many;
      o.y += at[i][1] / many;
      o.z += at[i][2] / many;
    }
    for (const [x, , z] of at)
      if (Math.hypot(x - o.x, z - o.z) > Math.hypot(o.wx, o.wz)) {
        o.wx = x - o.x;
        o.wz = z - o.z;
      }
    return o;
  };
  /** the car touches something upright: where, seen from its middle (ox, oz), which way is out, and when */
  const rub = (at) => {
    const n = P.car && P.car.now;
    if (n) P.rub = { ox: at.x - n.x, oz: at.z - n.z, nx: at.nx, nz: at.nz, t: P.t };
  };
  cl.OnContactPersisted = (a, b, m) => {
    const la = J.wrapPointer(a, J.Body).GetObjectLayer();
    if (la !== MOVING && J.wrapPointer(b, J.Body).GetObjectLayer() !== MOVING) return;
    const mf = J.wrapPointer(m, J.ContactManifold);
    if (Math.abs(mf.mWorldSpaceNormal.GetY()) < 0.75) rub(touching(mf, la === MOVING));
  };
  cl.OnContactAdded = (a, b, m) => {
    const A = J.wrapPointer(a, J.Body),
      B = J.wrapPointer(b, J.Body),
      la = A.GetObjectLayer(),
      lb = B.GetObjectLayer();
    if (la !== MOVING && lb !== MOVING) return;
    const mf = J.wrapPointer(m, J.ContactManifold),
      n = mf.mWorldSpaceNormal,
      va = A.GetLinearVelocity(),
      ax = va.GetX(),
      ay = va.GetY(),
      az = va.GetZ(),
      vb = B.GetLinearVelocity(),
      k = Math.abs((ax - vb.GetX()) * n.GetX() + (ay - vb.GetY()) * n.GetY() + (az - vb.GetZ()) * n.GetZ()),
      at = touching(mf, la === MOVING);
    if (Math.abs(n.GetY()) < 0.75) rub(at);
    hits.push({
      speed: k,
      other: la === MOVING ? lb : la,
      body: J.getPointer(la === MOVING ? B : A),
      up: Math.abs(n.GetY()),
      at,
    });
  };
  sys.SetContactListener(cl);

  /* ---------------- one step ---------------- */
  function drive(c, dt) {
    const q = c.body.GetRotation(),
      v = c.body.GetLinearVelocity(),
      vx = v.GetX(),
      vy = v.GetY(),
      vz = v.GetZ(),
      qx = q.GetX(),
      qy = q.GetY(),
      qz = q.GetZ(),
      qw = q.GetW(),
      fx = 2 * (qx * qz + qw * qy),
      fy = 2 * (qy * qz - qw * qx),
      fz = 1 - 2 * (qx * qx + qy * qy),
      rx = 1 - 2 * (qy * qy + qz * qz),
      ry = 2 * (qx * qy + qw * qz),
      rz = 2 * (qx * qz - qw * qy);
    const fwd = vx * fx + vy * fy + vz * fz,
      lat = vx * rx + vy * ry + vz * rz,
      was = c.fwd,
      i = c.input;
    c.fwd = fwd;
    c.speed = Math.hypot(vx, vy, vz);
    c.v = [vx, vy, vz];
    c.f = [fx, fy, fz];
    c.l = [rx, ry, rz];
    c.lat = lat;
    c.g = [(fwd - was) / dt / G, 0];
    // steering: quick at walking pace, gentler and smaller at speed, as a driver's hands are
    const top = 1 / (1 + (Math.abs(fwd) / K.calm) ** 1.7),
      want = Math.max(-1, Math.min(1, i.steer)) * Math.max(0.09, top),
      rate = K.hands[Math.abs(want) < Math.abs(c.steer) ? 0 : 1] * dt;
    c.steer += Math.max(-rate, Math.min(rate, want - c.steer));
    // one pedal pair does everything: brake to a stop, then the same pedal reverses
    let f = 0,
      br = 0;
    if (i.throttle > 0.02) {
      if (fwd < -0.6) br = i.throttle;
      else {
        c.dirn = 1;
        f = i.throttle;
      }
    }
    if (i.brake > 0.02) {
      if (fwd > 0.6) {
        br = Math.max(br, i.brake);
        f = 0;
      } else if (!f) {
        c.dirn = -1;
        f = -i.brake * 0.6;
      }
    }
    if (!f && !br && !i.hand && Math.abs(fwd) < K.hold[0]) br = K.hold[1]; // it does not creep away on a slope
    if (f > 0) f *= clamp(K.limit - fwd, 0, 1);
    c.load = Math.abs(f);
    // a light foot changes up early
    c.gb.mShiftUpRPM = K.up[0] + K.up[1] * c.load;
    c.gb.mShiftDownRPM = K.down[0] + K.down[1] * c.load;
    c.braking = br > 0.05 || i.hand > 0.1;
    c.ctl.SetDriverInput(f, c.steer, br, i.hand);
    // air drag, and the drag of soft ground
    const share = (k) => c.surf.filter((q, j) => c.touch[j] && q === k).length / 4,
      D =
        K.drag * c.speed * c.speed +
        (share('off') * 420 + share('wet') * 4200) * Math.min(1, c.speed) * (K.mass / VEHICLES.car.mass),
      u = 1 / Math.max(0.1, c.speed);
    BI.AddForce(c.body.GetID(), setV(-vx * u * D, 0, -vz * u * D));
    if (c.speed > 8 && K.press) BI.AddForce(c.body.GetID(), setV(0, -K.press * c.speed * c.speed, 0));
    if (P.rough) bumps(c, STEP);
  }
  /* Uneven ground, pressed into the springs: a wheel that is lifted by z pushes the body above it up by what spring and damper make of
     z, as if the ground were there. The ground of the physics itself is a height map with a point every 4 m. */
  const BEAT = Math.PI * (K.spring[0] + K.spring[1]),
    SPRING = (K.mass / 4) * BEAT ** 2,
    DAMPER = 2 * K.damping * (K.mass / 4) * BEAT,
    MOST = (K.mass / 4) * 9.81 * 0.85; // a wheel that loses the ground pulls no harder than it weighed on it
  function bumps(c, h) {
    for (let k = 0; k < 4; k++) {
      const off = c.touch[k] && c.surf[k] === 'off';
      c.soft[k] = clamp(c.soft[k] + (off ? h : -h) * 5, 0, 1);
      if (!c.soft[k]) {
        c.bump[k] = 0;
        continue;
      }
      const [x, z] = c.foot[k],
        was = c.bump[k];
      c.bump[k] = P.rough(x - P.ox, z - P.oz) * c.soft[k];
      if (!c.touch[k]) continue;
      const f = clamp(SPRING * c.bump[k] + (DAMPER * (c.bump[k] - was)) / h, -MOST, MOST);
      BI.AddForce(c.body.GetID(), setV(0, f, 0), setR(x, c.now.y, z), J.EActivation_Activate);
    }
  }
  function after(c) {
    c.rpm = c.eng.GetCurrentRPM();
    const g = c.gb.GetCurrentGear();
    c.shifted = g !== c.gear;
    c.gear = g;
    let on = 0;
    for (let k = 0; k < 4; k++) {
      const w = c.wheels[k];
      c.touch[k] = w.HasContact() ? 1 : 0;
      on += c.touch[k];
      // how fast the tyre rubs, m/s; Jolt's own slip number is from before friction has acted
      c.slip[k] = c.touch[k] ? Math.abs(w.GetAngularVelocity() * K.wheelR - c.fwd) : 0;
      c.side[k] = c.touch[k] ? Math.abs(w.mLateralSlip) : 0;
    }
    c.air = on ? 0 : c.air + STEP;
    const n = c.now,
      q = n.q;
    for (let k = 0; k < 4; k++) {
      const [x, y, z] = n.w[k].p,
        tx = 2 * (q[1] * z - q[2] * y),
        ty = 2 * (q[2] * x - q[0] * z),
        tz = 2 * (q[0] * y - q[1] * x),
        wx = n.x + x + q[3] * tx + q[1] * tz - q[2] * ty,
        wz = n.z + z + q[3] * tz + q[0] * ty - q[1] * tx;
      c.foot[k][0] = wx;
      c.foot[k][1] = wz;
      c.surf[k] = surfaceAt(wx, wz);
      c.grip[k] = GRIP[c.surf[k]] || 1;
    }
    const uy = 1 - 2 * (q[0] * q[0] + q[2] * q[2]);
    c.flipped = uy < 0.35 && c.speed < 1.5 ? (c.flipped || 0) + STEP : 0;
    c.upright = uy;
  }
  /** advances real time in fixed steps; pose(k) then blends the last two for smooth drawing */
  function step(dt, before = () => {}) {
    P.acc = Math.min(P.acc + dt, STEP * 6);
    let n = 0;
    while (P.acc >= STEP) {
      P.acc -= STEP;
      before(STEP);
      const c = P.car;
      if (c) {
        const t = c.prev;
        c.prev = c.now;
        c.now = t;
        drive(c, STEP);
      }
      jolt.Step(STEP, 1);
      P.t += STEP;
      P.steps++;
      n++;
      if (c) {
        read(c.now);
        after(c);
      }
      if (hits.length) {
        const by = new Map([...P.others.values()].map((o) => [J.getPointer(o.body), o]));
        for (const h of hits.splice(0)) {
          const o = by.get(h.body);
          if (o && h.speed > 1.2) loosen(o);
          if (h.up < 0.75 || h.other !== STILL)
            onHit({
              speed: h.speed,
              kind: o ? 'car' : 'wall',
              id: o && o.id,
              at: h.at,
            });
          else if (h.speed > 2.5) onHit({ speed: h.speed * 0.6, kind: 'ground' });
        }
      }
    }
    return n;
  }
  const mix = (a, b, k) => a + (b - a) * k,
    mixQ = (a, b, k) => {
      const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1,
        q = [0, 1, 2, 3].map((i) => a[i] * (1 - k) + b[i] * k * s),
        l = Math.hypot(...q) || 1;
      return q.map((v) => v / l);
    };
  function pose() {
    const c = P.car,
      k = P.acc / STEP,
      a = c.prev,
      b = c.now;
    return {
      x: mix(a.x, b.x, k),
      y: mix(a.y, b.y, k),
      z: mix(a.z, b.z, k),
      q: mixQ(a.q, b.q, k),
      w: b.w.map((w, i) => ({ p: w.p.map((v, j) => mix(a.w[i].p[j], v, k)), q: mixQ(a.w[i].q, w.q, k) })),
    };
  }
  /** is there a clear line from a point along a direction? (used to dim the key light in a building's shade, and to keep the camera out of walls) */
  let ray = null;
  function clear(x, y, z, dx, dy, dz) {
    ray ||= {
      bp: own(new J.SpecifiedBroadPhaseLayerFilter(bp0)),
      ob: own(new J.SpecifiedObjectLayerFilter(STILL)),
      body: own(new J.BodyFilter()),
      shape: own(new J.ShapeFilter()),
      how: own(new J.RayCastSettings()),
      hit: own(new J.CastRayClosestHitCollisionCollector()),
    };
    const r = new J.RRayCast(setR(x, y, z), setV(dx, dy, dz));
    ray.hit.Reset();
    sys.GetNarrowPhaseQuery().CastRay(r, ray.how, ray.hit, ray.bp, ray.ob, ray.body, ray.shape);
    free(r);
    return ray.hit.HadHit() ? ray.hit.mHit.mFraction : 1;
  }
  /** move the whole world by (dx, dz): far from the middle, numbers lose precision */
  function shift(dx, dz) {
    P.ox += dx;
    P.oz += dz;
    for (const k of [...P.still.keys()]) dropCell(k);
    for (const [id, o] of [...P.others]) {
      remove(o.body);
      P.others.delete(id);
    }
    remove(P.ground);
    P.ground = null;
    const c = P.car;
    if (c) {
      const p = c.body.GetPosition();
      BI.SetPosition(c.body.GetID(), setR(p.GetX() + dx, p.GetY(), p.GetZ() + dz), J.EActivation_Activate);
      for (const o of [c.prev, c.now]) {
        o.x += dx;
        o.z += dz;
      }
      for (const f of c.foot) {
        f[0] += dx;
        f[1] += dz;
      }
    }
  }
  function destroy() {
    for (const k of [...P.still.keys()]) dropCell(k);
    for (const o of P.others.values()) remove(o.body);
    P.others.clear();
    if (P.ground) remove(P.ground);
    if (P.car) {
      sys.RemoveConstraint(P.car.con);
      remove(P.car.body);
    }
    P.car = P.ground = null;
    free(jolt);
  }
  return {
    P,
    K,
    STEP,
    spawn,
    place,
    ground,
    addCell,
    dropCell,
    traffic,
    looseCars,
    dropLoose,
    step,
    pose,
    clear,
    shift,
    destroy,
  };
}
