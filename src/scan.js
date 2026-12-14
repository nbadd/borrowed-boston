// Reads current copy status and holds for every title in the pool.

import { SCAN } from './config.js';
import { toRow } from './store.js';

export async function scan({ client, store, now = Date.now(), clock = () => now, log = console.log } = {}) {
  const pool = store.readPool();
  const state = store.readState();
  const started = clock();
  const due = Object.keys(pool.titles)
    .filter((id) => {
      const s = state.scans[id];
      if (!s) return true;
      const wait = s.ok ? SCAN.cooldownMs : SCAN.failureBackoffMs;
      return now - s.at >= wait;
    })
    .sort((a, b) => (state.scans[a]?.at || 0) - (state.scans[b]?.at || 0))
    .slice(0, SCAN.maxTitlesPerRun);

  const rows = [];
  const unmatched = new Set();
  const otherStatuses = {};
  let failed = 0;
  let i = 0;
  async function worker() {
    while (i < due.length) {
      if (clock() - started > SCAN.timeBudgetMs || client.blocked) return;
      const id = due[i++];
      try {
        const snap = await client.availability(id);
        snap.unmatched.forEach((u) => unmatched.add(u));
        for (const [k, n] of Object.entries(snap.otherStatuses || {})) otherStatuses[k] = (otherStatuses[k] || 0) + n;
        const t = clock();
        rows.push(toRow(t, snap));
        state.scans[id] = { at: t, ok: true };
      } catch (e) {
        if (e.rateLimited) { i--; due[i] = id; return; } // not the title's fault: leave it due
        failed++;
        state.scans[id] = { at: clock(), ok: false, error: e.message };
      }
    }
  }
  await Promise.all(Array.from({ length: SCAN.concurrency }, worker));

  rows.sort((a, b) => a.t - b.t);
  store.appendSnapshots(rows);
  state.lastScanAt = now;
  state.otherStatuses = otherStatuses; // copies neither on a shelf nor out, by status
  if (unmatched.size) state.unmatchedBranches = [...unmatched].slice(0, 50);
  store.writeState(state);
  if (client.blocked) log('scan: the catalog started refusing requests, so this run stopped early; remaining titles are scanned next run');
  log(`scan: ${rows.length} titles read, ${failed} failed, ${due.length - rows.length - failed} left for next run`);
  if (unmatched.size) log(`scan: copies at locations not matched to a branch: ${[...unmatched].slice(0, 10).join('; ')}`);
  return { scanned: rows.length, failed };
}
