#!/usr/bin/env node
/* Checks the tools that build towns for the Unity project (tools/unity) and the example town in unity/, without Unity.
   Prints one JSON line per check: [name, ok, detail]. What the C# code does with the files is checked by its own tests:
   dotnet test tools/unity/tests, or the Test Runner in Unity. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { CIRC, PITCHED, regionOf, TILE_LAYERS, tileLat, tileLon } from '../src/photo/citygen.js';
import { decodeTile } from '../src/photo/vt.js';
import { cityFile, GRID, heightAt } from '../tools/unity/city.mjs';
import { around } from '../tools/unity/export.mjs';
import { fillIn, rectangles } from '../tools/unity/houses.mjs';
import { readPng } from '../tools/unity/png.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)),
  ROOT = path.dirname(HERE),
  TOWN = path.join(ROOT, 'unity/Assets/StreamingAssets/Cities/utrecht'),
  say = (n, ok, d = '') => console.log(JSON.stringify([n, !!ok, d])),
  raw = (x, y) => fs.readFileSync(path.join(HERE, `real-tiles/14/${x}/${y}.pbf`)),
  size = (y) => (CIRC * Math.cos((tileLat(y + 0.5, 14) * Math.PI) / 180)) / 2 ** 14;

{
  const square = rectangles([
      [0, 0],
      [10, 0],
      [10, 6],
      [0, 6],
    ]),
    bent = rectangles([
      [0, 0],
      [10, 0],
      [10, 4],
      [5, 4],
      [5, 8],
      [0, 8],
    ]);
  say(
    'unity: an outline is taken apart into rectangles that cover it',
    square && square.length === 1 && bent && bent.length === 2,
    [square, bent].map((q) => q && q.length),
  );
}
{
  const load = () => decodeTile(raw(8425, 5406), TILE_LAYERS),
    tile = load(),
    known = new Map(
      load()
        .building.features.filter((f) => f.id && f.props.render_height > 5.5)
        .map((f) => [f.id, f.props.render_height]),
    ),
    r = fillIn(tile, size(5406), PITCHED[regionOf(tileLon(8425.5, 14), tileLat(5406.5, 14))][1], 0.45),
    after = tile.building.features.filter((f) => !f.props._other),
    high = after.map((f) => f.props.render_height),
    kept = after.filter((f) => known.has(f.id)),
    changed = kept.filter((f) => f.props.render_height !== known.get(f.id));
  say(
    'unity: buildings of unknown height get one that fits a town, known heights stay',
    r.guessed > 1000 &&
      r.guessed <= r.buildings &&
      Math.min(...high) >= 2 &&
      Math.max(...high) < 120 &&
      kept.length &&
      !changed.length,
    { ...r, kept: kept.length, changed: changed.length, low: Math.min(...high), high: Math.max(...high) },
  );
}
{
  const city = JSON.parse(fs.readFileSync(path.join(TOWN, 'city.json'), 'utf8')),
    want = city.tiles.find((t) => t.file === '8425_5406.city'),
    made = cityFile(raw(8425, 5406), { z: 14, x: 8425, y: 5406 }, { size: city.size }),
    same = Object.keys(made.stats).filter((k) => made.stats[k] !== want[k]);
  say(
    'unity: the example town is what the generator makes today (else run tools/unity/export.mjs --name utrecht --tiles tests/real-tiles)',
    !same.length && made.bytes.length === want.bytes,
    same.map((k) => [k, made.stats[k], want[k]]),
  );
  say(
    'unity: every tile of the example town is there',
    city.tiles.every((t) => fs.statSync(path.join(TOWN, t.file)).size === t.bytes),
  );
  // a slope to the north-east: the ground and the feet of the walls follow it
  const H = new Float32Array((GRID + 1) ** 2);
  for (let j = 0; j <= GRID; j++) for (let i = 0; i <= GRID; i++) H[j * (GRID + 1) + i] = i * 0.5 + j * 0.25;
  const hill = cityFile(raw(8424, 5407), { z: 14, x: 8424, y: 5407 }, { size: city.size, heights: H });
  say(
    'unity: a town can stand on a slope',
    Math.abs(heightAt(H, city.size, 0, 0) - 24) < 1e-3 &&
      hill.stats.buildings > 100 &&
      hill.bytes.length > 1e5,
    [heightAt(H, city.size, 0, 0), hill.stats],
  );
}
{
  const t = around('52.09,5.12', 1.5),
    xs = new Set(t.map((q) => q.x)),
    ys = new Set(t.map((q) => q.y)),
    wrong = ['91,2', 'here', '52.09'].filter((at) => {
      try {
        around(at, 1);
        return true;
      } catch {
        return false;
      }
    });
  say(
    'unity: a square of map tiles around a place',
    t.length === xs.size * ys.size && t.length <= 16 && !wrong.length,
    [t.length, wrong],
  );
}
{
  // a picture of 2 × 2 dots, written by hand: the second row is stored as the difference to the first
  const part = (name, data) => {
      const b = Buffer.alloc(12 + data.length);
      b.writeUInt32BE(data.length, 0);
      b.write(name, 4, 'latin1');
      data.copy(b, 8);
      return b;
    },
    head = Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0, 0, 0]),
    rows = Buffer.from([0, 128, 0, 10, 128, 0, 20, 2, 1, 1, 1, 1, 1, 1]),
    png = readPng(
      Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]),
        part('IHDR', head),
        part('IDAT', zlib.deflateSync(rows)),
        part('IEND', Buffer.alloc(0)),
      ]),
    );
  say(
    'unity: pictures with heights are read right',
    png.width === 2 && [...png.data].join() === '128,0,10,128,0,20,129,1,11,129,1,21',
    [...png.data],
  );
}
{
  // Unity gives files its own numbers; the project keeps none, so nothing in git may refer to one
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'unity'], {
      cwd: ROOT,
      encoding: 'utf8',
    })
      .trim()
      .split('\n'),
    text = files.filter((f) => /\.(cs|shader|hlsl|json|asmdef|txt)$/.test(f)),
    bad = text.filter((f) => /guid:\s*[0-9a-f]{32}/i.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  say(
    'unity: the project is complete and refers to nothing that is not in git',
    !bad.length &&
      ['Packages/manifest.json', 'ProjectSettings/ProjectVersion.txt', 'Assets/World/Kit/parts.bytes'].every(
        (f) => files.includes(`unity/${f}`),
      ) &&
      !files.some((f) => f.endsWith('.meta') || f.includes('/Generated/')),
    bad,
  );
}
