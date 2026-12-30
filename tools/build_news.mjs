#!/usr/bin/env node
/* News snapshots for the site: the latest English headlines for every country, written to news/<cc>.json
   and served from GitHub Pages next to the page, so a phone never has to reach a news API itself.

   Runs in GitHub Actions (.github/workflows/pages.yml), hourly and on every push to main.
   Source: Google News RSS. Countries with an English Google News edition get that edition's top stories;
   every other country gets a search for its name over the last day. A country whose fetch fails keeps the
   snapshot already on the live site, so a bad run never empties the panel.

     node tools/build_news.mjs [--out news] [--only sg,us] [--fixtures dir] [--delay 300] [--site URL]
   --fixtures reads <dir>/<cc>.xml (or <dir>/default.xml) instead of the network: used by tests/run.py. */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce(
      (a, v, i, all) =>
        v.startsWith('--')
          ? [...a, [v.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]]
          : a,
      [],
    ),
);
const OUT = path.resolve(args.out || 'news');
const SITE = String(args.site || process.env.SITE_URL || 'https://jardani1x.github.io/world').replace(
  /\/$/,
  '',
);
const DELAY = Number(args.delay ?? 300);
const MAX_ITEMS = 30;
const UA = 'Mozilla/5.0 (compatible; world-3d-news/1.0; +https://github.com/jardani1x/world)';

/* ISO 3166-1 alpha-2 (plus XK, Kosovo, which OpenStreetMap uses), minus places with no population */
const CODES =
  'AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'.split(
    ' ',
  );
/* Google News editions in English: their own top stories are the best "news here" */
const EDITIONS = new Set('AU BW CA ET GH IN IE IL KE MY NA NZ NG PK PH SG ZA TZ UG GB US ZW'.split(' '));
/* how people (and headlines) name these, where the standard English name would match little */
const NAMES = {
  CD: 'DR Congo',
  CG: 'Republic of the Congo',
  CI: 'Ivory Coast',
  MM: 'Myanmar',
  HK: 'Hong Kong',
  MO: 'Macau',
  PS: 'Palestine',
  XK: 'Kosovo',
  KP: 'North Korea',
  KR: 'South Korea',
  VA: 'Vatican',
  FM: 'Micronesia',
  BQ: 'Caribbean Netherlands',
  SZ: 'Eswatini',
  TL: 'Timor-Leste',
  CZ: 'Czech Republic',
  US: 'United States',
  GB: 'United Kingdom',
};

const display = new Intl.DisplayNames(['en'], { type: 'region' });
export function countryName(cc) {
  if (NAMES[cc]) return NAMES[cc];
  return String(display.of(cc) || cc)
    .replace(/\s+SAR China$/, '')
    .replace(/^St\.\s/, 'Saint ')
    .replace(/\s&\s/g, ' and ')
    .replace(/\s*\(.*\)$/, '');
}
export function feedFor(cc) {
  if (EDITIONS.has(cc))
    return { kind: 'top', url: `https://news.google.com/rss?hl=en-${cc}&gl=${cc}&ceid=${cc}:en` };
  return {
    kind: 'search',
    url: `https://news.google.com/rss/search?q=${encodeURIComponent(`"${countryName(cc)}" when:1d`)}&hl=en-US&gl=US&ceid=US:en`,
  };
}

/* ---- RSS → items, without dependencies (Google News RSS is regular and small) ---- */
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decodeXml = (s) =>
  String(s || '')
    .replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) =>
      e[0] === '#'
        ? String.fromCodePoint(
            parseInt(
              e[1].toLowerCase() === 'x' ? e.slice(2) : e.slice(1),
              e[1].toLowerCase() === 'x' ? 16 : 10,
            ),
          )
        : (ENT[e.toLowerCase()] ?? m),
    )
    .replace(/<[^>]*>/g, '') // titles are plain text; drop any markup
    .replace(/\s+/g, ' ')
    .trim();
const tag = (xml, name) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(xml);
  return m ? m[1].trim() : '';
};
export function parseRss(xml) {
  const out = [];
  for (const m of String(xml || '').matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const it = m[1];
    const source = decodeXml(tag(it, 'source'));
    let title = decodeXml(tag(it, 'title'));
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3)).trim(); // "Headline - Publisher"
    const url = decodeXml(tag(it, 'link'));
    const when = new Date(decodeXml(tag(it, 'pubDate')));
    if (!title || !/^https:\/\//.test(url)) continue;
    out.push({ t: title, u: url, s: source, p: Number.isNaN(when.getTime()) ? null : when.toISOString() });
  }
  // newest first, one copy of each headline
  out.sort((a, b) => (b.p || '').localeCompare(a.p || ''));
  const seen = new Set();
  return out
    .filter((x) => {
      const k = x.t.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, MAX_ITEMS);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getText(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml, text/xml, */*' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}
async function previous(cc) {
  // the snapshot already live on the site, if any
  try {
    const res = await fetch(`${SITE}/news/${cc.toLowerCase()}.json`, { signal: AbortSignal.timeout(10000) });
    return res.ok ? await res.json() : null;
  } catch (e) {
    return null;
  }
}

async function main() {
  const only = args.only ? String(args.only).toUpperCase().split(',') : null;
  const codes = only || CODES;
  fs.mkdirSync(OUT, { recursive: true });
  const index = { v: 1, updated: new Date().toISOString(), source: 'Google News', countries: {} };
  let fresh = 0,
    kept = 0,
    missing = 0;
  for (const [i, cc] of codes.entries()) {
    const { kind, url } = feedFor(cc);
    let items = [],
      error = '';
    try {
      let xml;
      if (args.fixtures) {
        const f = [
          path.join(args.fixtures, `${cc.toLowerCase()}.xml`),
          path.join(args.fixtures, 'default.xml'),
        ].find((p) => fs.existsSync(p));
        if (!f) throw new Error('no fixture');
        xml = fs.readFileSync(f, 'utf8');
      } else xml = await getText(url);
      items = parseRss(xml);
      if (!items.length) error = 'no items';
    } catch (e) {
      error = e.message || String(e);
    }
    let snap;
    if (items.length) {
      snap = {
        v: 1,
        cc: cc.toLowerCase(),
        name: countryName(cc),
        kind,
        source: 'Google News',
        updated: new Date().toISOString(),
        items,
      };
      fresh++;
    } else {
      const prev = args.fixtures ? null : await previous(cc);
      if (prev && Array.isArray(prev.items) && prev.items.length) {
        snap = { ...prev, stale: error };
        kept++;
      } else {
        missing++;
        console.warn(`[news] ${cc}: ${error}`);
      }
    }
    if (snap) {
      fs.writeFileSync(path.join(OUT, `${cc.toLowerCase()}.json`), JSON.stringify(snap));
      index.countries[cc.toLowerCase()] = { n: snap.items.length, updated: snap.updated, kind: snap.kind };
    }
    if (!args.fixtures && DELAY && i < codes.length - 1) await sleep(DELAY);
  }
  index.summary = { fresh, kept, missing };
  fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index));
  console.log(
    `[news] ${fresh} fresh, ${kept} kept from the live site, ${missing} missing → ${path.relative(process.cwd(), OUT) || '.'}`,
  );
  if (!fresh && !kept) process.exitCode = 1; // nothing at all: let the workflow show a failed step (the site still deploys)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
