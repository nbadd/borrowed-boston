#!/usr/bin/env node
// Usage: node src/run.js <discover|scan|score|update|probe> [args]

import fs from 'node:fs';
import path from 'node:path';
import { createClient } from './catalog.js';
import { createStore } from './store.js';
import { discover } from './discover.js';
import { scan } from './scan.js';
import { computeRankings } from './score.js';
import { SCORE } from './config.js';

const DAY = 86400000;
const OUT = process.env.SITE_DATA || path.resolve('site/data/rankings.json');

// Drop what the site doesn't show (smaller file, faster load on phones).
export function forSite(r) {
  const books = {};
  for (const [id, b] of Object.entries(r.books)) { const { history, pressure, ...rest } = b; books[id] = rest; }
  const branches = {};
  for (const [code, b] of Object.entries(r.branches)) { const { rising, ...rest } = b; branches[code] = rest; }
  const { rising, scarce, similarity, retire, ...rest } = r;
  return { ...rest, books, branches };
}

export function buildSite({ store, now = Date.now(), out = OUT, log = console.log }) {
  const rows = store.readSnapshots(now - 70 * DAY);
  const pool = store.readPool();
  const state = store.readState();
  const r = computeRankings({ rows, pool, now, lastScanAt: state.lastScanAt });
  const retired = r.retire(pool);
  if (retired.length) { store.writePool(pool); log(`retired: ${retired.join('; ')}`); }
  store.prune(now - SCORE.retentionDays * DAY);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(forSite(r)));
  log(`score: ${r.totals.titles} titles ranked, ${r.historyDays} days of history${r.provisional ? ' (provisional)' : ''}`);
  return r;
}

async function main() {
  const cmd = process.argv[2];
  const client = createClient();
  const store = createStore();
  if (cmd === 'discover') await discover({ client, store });
  else if (cmd === 'scan') await scan({ client, store, clock: Date.now });
  else if (cmd === 'score') buildSite({ store });
  else if (cmd === 'update') {
    // Scan first, so the rankings stay fresh even if discovery hits a refusal.
    await scan({ client, store, clock: Date.now });
    if (!client.blocked) await discover({ client, store });
    if (!client.blocked) await scan({ client, store, clock: Date.now }); // newly admitted titles
    buildSite({ store });
  } else if (cmd === 'probe') {
    const { probe } = await import('./probe.js');
    await probe(client, process.argv[3]);
  } else {
    console.log('Usage: node src/run.js <discover|scan|score|update|probe [query]>');
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
