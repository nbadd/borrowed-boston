// Checks that the catalog answers in the shape this project expects, and saves
// the raw responses to probe-output/ so they can be inspected.
//   npm run probe                      (searches recent adult fiction)
//   npm run probe -- "ann patchett"    (any search words)

import fs from 'node:fs';
import { get, parseAvailability, parseSearch, isLendable, classifyItem, matchBranch } from './catalog.js';
import { FIELD_PATHS } from './config.js';

const OUT = 'probe-output';

function findNumbers(obj, re, prefix = '', out = []) {
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      const p = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object') findNumbers(v, re, p, out);
      else if (re.test(k)) out.push(`${p} = ${JSON.stringify(v)}`);
    }
  }
  return out;
}

export async function probe(client, query) {
  fs.mkdirSync(OUT, { recursive: true });
  const save = (name, json) => fs.writeFileSync(`${OUT}/${name}.json`, JSON.stringify(json, null, 2));

  const params = { query: query || 'fiction', searchType: 'smart', f_FORMAT: 'BK', f_AUDIENCE: 'adult', limit: 5 };
  if (!query) params.sort = 'newly_acquired';
  console.log(`Searching the BPL catalog: ${JSON.stringify(params)}`);
  const raw = await client.request('/bibs/search', params);
  save('search', raw);
  const { bibs } = parseSearch(raw);
  console.log(`Got ${bibs.length} titles: ${bibs.map((b) => b.title).join(' | ')}`);
  if (!bibs.length) { console.log('No titles found. Top-level keys:', Object.keys(raw)); return; }

  for (const [i, b] of bibs.slice(0, 3).entries()) {
    const avail = await client.request(`/bibs/${b.id}/availability`);
    save(`availability-${i + 1}`, avail);
    const items = Object.values(get(avail, 'entities.bibItems') || {});
    const snap = parseAvailability(b.id, avail);
    console.log(`\n${i + 1}. ${b.title} (${b.id}): ${items.length} copies in the response`);
    const names = {};
    for (const it of items) {
      const n = get(it, 'branch.name') || it.branchName || '?';
      const k = `${n} → ${matchBranch(n) || 'UNMATCHED'} · ${isLendable(it) ? classifyItem(it) : 'skipped (not lendable)'}`;
      names[k] = (names[k] || 0) + 1;
    }
    for (const [k, n] of Object.entries(names)) console.log(`   ${n} × ${k}`);
    console.log(`   Parsed: holds=${snap.holds}, copies=${snap.total}, available=${snap.available}, out=${snap.out}`);
  }

  const holdLike = [
    ...findNumbers(raw, /hold/i, 'search'),
    ...findNumbers(JSON.parse(fs.readFileSync(`${OUT}/availability-1.json`, 'utf8')), /hold/i, 'availability'),
  ];
  console.log(`\nFields with "hold" in the name:\n   ${holdLike.slice(0, 30).join('\n   ') || 'none'}`);
  const found = FIELD_PATHS.holds.find((p) => get(get(raw, `entities.bibs.${bibs[0].id}`) || {}, p) != null);
  console.log(`Holds count: ${found ? `found at "${found}"` : 'not found yet'}`);
  console.log(`\nFull responses saved in ${OUT}/.`);
}
