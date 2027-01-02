#!/usr/bin/env node
/* Runs every check that needs no browser: node tests/check.mjs [name ...]. The ground checks need decoded pictures, so those run
   with the photo group of tests/run.py. Exits 1 if a check fails, or if one of the files breaks off early. */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)),
  ALL = [
    'core',
    'models',
    'citygen',
    'facades',
    'streets',
    'rail',
    'landmarks',
    'sun',
    'life',
    'drive',
    'follow',
    'flights',
    'real',
    'unity',
  ],
  names = process.argv.slice(2);
const run = (name) =>
  new Promise((done) => {
    const p = spawn(process.execPath, [path.join(HERE, `${name}_check.mjs`)]);
    let out = '',
      err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => done({ out, err, code }));
  });

let passed = 0,
  failed = 0;
for (const name of names.length ? names : ALL) {
  const { out, err, code } = await run(name);
  for (const [what, ok, detail] of out.trim().split('\n').filter(Boolean).map(JSON.parse)) {
    if (ok) passed++;
    else failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : `  ${JSON.stringify(detail)}`}`);
  }
  if (code) {
    failed++;
    console.log(`FAIL  ${name}: ran to its end\n${err}`);
  }
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
