#!/usr/bin/env node
/* Stamps index.html with a version made from the site's own files, so a browser never mixes a new page with old cached
   scripts (GitHub Pages lets browsers keep files for 10 minutes). Every module gets ?v=<version> through the import map.
     node tools/stamp.mjs           update index.html        node tools/stamp.mjs --check   exit 1 if the stamp is out of date
   Run it after changing anything in src/ or assets/. The deploy workflow runs it too. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  PAGE = path.join(ROOT, 'index.html');
const walk = (d) =>
  fs
    .readdirSync(path.join(ROOT, d), { withFileTypes: true })
    // what .gitignore leaves out, such as Blender's raw exports, is on one computer only: it must not count, or GitHub gets another number
    .filter((e) => !e.name.startsWith('.') && !/_raw\.\w+$/.test(e.name))
    .flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]))
    .sort();
const page = fs.readFileSync(PAGE, 'utf8'),
  src = walk('src'),
  map = /<script type="importmap">([\s\S]*?)<\/script>/;
if (!map.test(page) || !/<meta name="site-version" content="[^"]*">/.test(page))
  throw new Error('index.html has no import map or site-version tag to stamp');

function stamped(v) {
  const outside = Object.entries(JSON.parse(map.exec(page)[1]).imports).filter(
      ([k]) => !k.startsWith('./src/'),
    ),
    own = src.filter((f) => f.endsWith('.js')).map((f) => [`./${f}`, `./${f}?v=${v}`]);
  return page
    .replace(
      map,
      () =>
        `<script type="importmap">${JSON.stringify({ imports: Object.fromEntries([...outside, ...own]) })}</script>`,
    )
    .replace(/(<meta name="site-version" content=")[^"]*/, `$1${v}`)
    .replace(/(href="src\/style\.css)[^"]*/, `$1?v=${v}`)
    .replace(/(src="src\/main\.js)[^"]*/, `$1?v=${v}`);
}
const h = createHash('sha256').update(stamped('0'));
for (const f of [...src, ...walk('assets')]) h.update(f).update(fs.readFileSync(path.join(ROOT, f)));
const v = h.digest('hex').slice(0, 8),
  next = stamped(v);
if (process.argv.includes('--check')) {
  if (next !== page) {
    console.error(`index.html is out of date: run "node tools/stamp.mjs" (version ${v})`);
    process.exit(1);
  }
  console.log(`version ${v}, up to date`);
} else {
  if (next !== page) fs.writeFileSync(PAGE, next);
  console.log(`version ${v}${next === page ? ', already up to date' : ' written to index.html'}`);
}
