// Builds and maintains the pool of titles that get scanned.

import fs from 'node:fs';
import path from 'node:path';
import { DISCOVERY, POOL } from './config.js';
import { isAdultBook, demand, cleanTags } from './catalog.js';

const DAY = 86400000;

export function workKey(b) {
  if (b.groupKey) return b.groupKey;
  const n = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  return `${n(b.title)}|${n(String(b.author).split(',')[0])}`;
}

// Demand of each tracked title at its latest scan: holds plus copies that are
// checked out, on a holdshelf or in transit.
function latestDemand(store, now) {
  const latest = {};
  for (const r of store.readSnapshots(now - 4 * DAY)) if (!latest[r.id] || r.t > latest[r.id].t) latest[r.id] = r;
  const out = {};
  for (const [id, r] of Object.entries(latest)) {
    out[id] = (r.h ?? 0) + Object.values(r.br).reduce((s, [, , o, h, tr]) => s + o + h + tr, 0);
  }
  return out;
}

function fillDetails(t, b) {
  if (!t.cover && b.cover) t.cover = b.cover;
  if (!t.description && b.description) t.description = b.description;
  else if (t.description === undefined) t.description = b.description ?? null;
  // Rebuild tags when today's are better (e.g. the old ones were mostly junk).
  if (b.tags && b.tags.length > cleanTags(t.tags, t.author).length) t.tags = b.tags;
}

async function nytIsbns(fetchImpl, key) {
  const isbns = new Set();
  for (const list of DISCOVERY.nytLists) {
    try {
      const res = await fetchImpl(`https://api.nytimes.com/svc/books/v3/lists/current/${list}.json?api-key=${key}`);
      if (!res.ok) continue;
      const j = await res.json();
      for (const b of j.results?.books || []) if (b.primary_isbn13) isbns.add(b.primary_isbn13);
      await new Promise((r) => setTimeout(r, 12000)); // NYT allows ~5 requests a minute
    } catch { /* seeds are optional */ }
  }
  return [...isbns];
}

function readWatchlist(root) {
  const f = path.join(root, 'watchlist.txt');
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean);
}

export async function discover({ client, store, now = Date.now(), fetchImpl = globalThis.fetch, nytKey = process.env.NYT_API_KEY, log = console.log, cap = POOL.cap } = {}) {
  const pool = store.readPool();
  const candidates = new Map();
  const add = (b, source) => {
    if (!b || !b.id || !isAdultBook(b)) return;
    if (!candidates.has(b.id)) candidates.set(b.id, { ...b, source });
  };

  // Priority searches: read in full every run.
  const started = Date.now();
  let requests = 0;
  const report = {};
  for (const q of DISCOVERY.prioritySearches || []) {
    const r0 = (report[`${q.query}|${q.sort || ''}`] = { query: q.query, sort: q.sort || 'relevance', pages: 0, found: 0, withDemand: 0, error: null });
    for (let page = 1; page <= q.pages && !client.blocked; page++) {
      requests++;
      try {
        const r = await client.search(q.query, { page, sort: q.sort, searchType: q.searchType });
        r0.pages++;
        r.bibs.forEach((b) => { r0.found++; if (demand(b) >= DISCOVERY.minDemandToAdmit) r0.withDemand++; add(b, 'lucky-day'); });
        if (page >= r.pages) break;
      } catch (e) { r0.error = e.message; log(`priority search "${q.query}" p${page} failed: ${e.message}`); break; }
    }
  }

  // One flat list of search pages; each run picks up at the saved cursor.
  const tasks = DISCOVERY.searches.flatMap((q) => Array.from({ length: q.pages }, (_, i) => ({ ...q, page: i + 1 })));
  const state0 = store.readState();
  let cursor = (state0.discoveryCursor || 0) % tasks.length;
  const exhausted = new Set();
  let wrapped = false;
  for (let n = 0; n < tasks.length; n++) {
    if (Date.now() - started > DISCOVERY.timeBudgetMs || client.blocked) break;
    const t = tasks[cursor];
    cursor = (cursor + 1) % tasks.length;
    if (cursor === 0) wrapped = true;
    const key = `${t.query}|${t.sort}`;
    if (exhausted.has(key)) continue;
    const r0 = (report[key] ||= { query: t.query, sort: t.sort, pages: 0, found: 0, withDemand: 0, error: null });
    requests++;
    try {
      const r = await client.search(t.query, { page: t.page, sort: t.sort });
      r0.pages++;
      r.bibs.forEach((b) => { r0.found++; if (demand(b) >= DISCOVERY.minDemandToAdmit) r0.withDemand++; add(b, `search:${t.query}`); });
      if (t.page >= r.pages) exhausted.add(key);
    } catch (e) {
      r0.error = e.message;
      exhausted.add(key);
      log(`search "${t.query}" (${t.sort}) p${t.page} failed: ${e.message}`);
    }
  }
  if (client.blocked) log('discovery: the catalog started refusing requests, so this run stopped early; the next run continues from here');

  const seeds = [...readWatchlist(store.root)];
  if (nytKey) seeds.push(...(await nytIsbns(fetchImpl, nytKey)));
  for (const q of seeds) {
    if (client.blocked) break;
    try {
      const r = await client.search(q, { searchType: 'keyword', limit: 3 });
      r.bibs.slice(0, 1).forEach((b) => add({ ...b, seed: true }, 'seed'));
    } catch (e) { log(`seed "${q}" failed: ${e.message}`); }
  }

  // Mark rediscovered titles so they aren't retired, and fill in any details
  // (cover, description, tags) they were added without.
  for (const [id, b] of candidates) {
    const t = pool.titles[id];
    if (!t) continue;
    t.lastDiscoveredAt = now;
    fillDetails(t, b);
  }

  // Look up details for pool titles still missing them, a few per run.
  const missing = Object.values(pool.titles).filter((t) => t.description === undefined).slice(0, DISCOVERY.backfillPerRun);
  for (const t of missing) {
    if (client.blocked) break;
    try {
      const r = await client.search(t.isbn || `${t.title} ${String(t.author).split(',')[0]}`, { searchType: 'keyword', limit: 5, filters: { f_FORMAT: 'BK' } });
      const hit = r.bibs.find((b) => b.id === t.id) || r.bibs.find((b) => workKey(b) === workKey(t));
      if (hit) fillDetails(t, hit); else t.description = null; // looked, nothing found
    } catch (e) { log(`details for "${t.title}" failed: ${e.message}`); }
  }

  const inPool = new Set(Object.values(pool.titles).map(workKey));
  const fresh = [...candidates.values()]
    .filter((b) => !pool.titles[b.id] && !inPool.has(workKey(b)))
    .filter((b) => !(pool.relegated?.[b.id] && now - pool.relegated[b.id].at < POOL.relegation.cooldownDays * DAY))
    .filter((b) => b.seed || demand(b) >= DISCOVERY.minDemandToAdmit)
    .sort((a, b) => (b.seed ? Infinity : demand(b)) - (a.seed ? Infinity : demand(a)));

  pool.admissions = pool.admissions.filter((t) => t > now - 7 * DAY);
  const size = Object.keys(pool.titles).length;
  const today = pool.admissions.filter((t) => t > now - DAY).length;
  const bootstrap = size < Math.min(POOL.bootstrapBelow, cap);
  const room = Math.max(0, Math.min(
    cap - size,
    (bootstrap ? POOL.bootstrapPerDay : POOL.perDay) - today,
    bootstrap ? Infinity : POOL.perWeek - pool.admissions.length,
  ));

  const admitted = [];
  const admit = (b) => {
    pool.titles[b.id] = {
      id: b.id, title: b.title, subtitle: b.subtitle, author: b.author, isbn: b.isbn, year: b.year, groupKey: b.groupKey,
      cover: b.cover, description: b.description ?? null, tags: b.tags || [],
      source: b.source, admittedAt: now, lastDiscoveredAt: now,
    };
    pool.admissions.push(now);
    admitted.push(b.title);
  };
  const waiting = [];
  for (const b of fresh) {
    const k = workKey(b);
    if (inPool.has(k)) continue;
    if (admitted.length >= room) { waiting.push(b); continue; }
    inPool.add(k);
    admit(b);
  }

  // Relegation: when the pool is full, a candidate replaces the tracked title
  // with the least demand if it has clearly more (at least double, and at
  // least 5 more). This keeps the pool close to the books with the most demand
  // instead of whichever qualified first. Needs no extra requests: candidates'
  // demand comes from search results, tracked titles' from their latest scan.
  const relegated = [];
  const R = POOL.relegation;
  if (Object.keys(pool.titles).length >= cap && waiting.length) {
    const current = latestDemand(store, now);
    for (const [id, b] of candidates) if (pool.titles[id]) current[id] = demand(b); // fresher, from today's search
    const swappable = Object.values(pool.titles)
      .filter((t) => t.source !== 'seed' && now - t.admittedAt > R.minAgeHours * 3600000 && current[t.id] != null)
      .map((t) => ({ t, d: current[t.id] }))
      .sort((a, b) => a.d - b.d);
    for (const c of waiting) {
      if (relegated.length >= R.maxPerRun || !swappable.length) break;
      const k = workKey(c);
      if (inPool.has(k)) continue;
      const cd = c.seed ? Infinity : demand(c);
      const w = swappable[0];
      if (!(cd >= R.ratio * Math.max(w.d, 1) && cd - w.d >= R.minGain)) break; // best remaining candidate can't beat the weakest
      swappable.shift();
      delete pool.titles[w.t.id];
      inPool.delete(workKey(w.t));
      (pool.relegated ||= {})[w.t.id] = { at: now, demand: w.d, title: w.t.title, by: c.title };
      inPool.add(k);
      admit(c);
      relegated.push(`${w.t.title} (${w.d}) → ${c.title} (${cd})`);
    }
    // forget old relegations
    for (const [id, r] of Object.entries(pool.relegated || {})) if (now - r.at > 30 * DAY) delete pool.relegated[id];
  }
  store.writePool(pool);
  if (relegated.length) log(`relegation: ${relegated.length} swaps, e.g. ${relegated.slice(0, 3).join('; ')}`);
  const state = store.readState();
  const demandList = [...candidates.values()].map(demand);
  state.discoveryCursor = cursor;
  if (wrapped) state.lastFullSweepAt = now;
  state.lastDiscovery = {
    at: now, requests, minutes: +((Date.now() - started) / 60000).toFixed(1),
    sweepProgress: `${cursor}/${tasks.length} pages`, refusals: client.refusals,
    candidates: candidates.size,
    withDemand: demandList.filter((d) => d >= DISCOVERY.minDemandToAdmit).length,
    admitted: admitted.length, relegated: relegated.length, relegatedExamples: relegated.slice(0, 10),
    searches: Object.values(report),
  };
  store.writeState(state);
  log(`discovery: ${requests} searches, ${candidates.size} titles seen, ${state.lastDiscovery.withDemand} with demand ${DISCOVERY.minDemandToAdmit}+, ${admitted.length} admitted, pool now ${Object.keys(pool.titles).length}`);
  return { admitted, poolSize: Object.keys(pool.titles).length };
}

// Called by the score step with per-title stats from the last 28 days.
export function retire(pool, stats, now) {
  const { maxHolds, maxLoans, coveredDays, quietDays } = POOL.retire;
  const retired = [];
  for (const t of Object.values(pool.titles)) {
    const s = stats[t.id];
    if (!s) continue;
    if (now - t.admittedAt < POOL.protectedDays * DAY) continue;
    if (now - (t.lastDiscoveredAt || 0) < quietDays * DAY) continue;
    if (now - (s.lastAvailabilityChange || 0) < quietDays * DAY) continue;
    if (s.covered28 >= coveredDays && (s.holds ?? 0) < maxHolds && s.borrows28 < maxLoans) {
      delete pool.titles[t.id];
      retired.push(t.title);
    }
  }
  return retired;
}
