// Turns the snapshot history into the rankings the site shows.
//
// Boston's catalog has no checkout counters, so borrowing is *observed*:
// each time the number of checked-out copies at a branch goes up between two
// scans, those copies were borrowed. Returns and new loans inside the same gap
// cancel out, so this is a lower bound — scanning often keeps it close.

import { SCORE, BRANCHES, BRANCH_BY_CODE, DISPLAY_REGIONS, LIBRARY } from './config.js';
import { fromRow } from './store.js';
import { workKey, retire } from './discover.js';
import { cleanTitle, cleanTags } from './catalog.js';

const DAY = 86400000;
const ln1p = Math.log1p;
const dayOf = (t) => Math.floor(t / DAY);

// ---------- per-title history ----------

export function analyseTitle(rows, now) {
  const obs = rows.map(fromRow).sort((a, b) => a.t - b.t);
  const covered = new Set();
  const events = []; // { day, branch, n }
  let lastAvailabilityChange = obs[0]?.t || 0;
  for (let i = 1; i < obs.length; i++) {
    const a = obs[i - 1], b = obs[i];
    const gap = b.t - a.t;
    if (gap < SCORE.minGapMs || gap > SCORE.maxGapMs) continue;
    for (let d = dayOf(a.t); d <= dayOf(b.t); d++) covered.add(d);
    for (const [code, cb] of Object.entries(b.branches)) {
      const ca = a.branches[code];
      if (!ca) continue;
      const n = cb.out - ca.out;
      if (n > 0) events.push({ day: dayOf(b.t), branch: code, n });
      if (cb.available !== ca.available) lastAvailabilityChange = b.t;
    }
  }
  const latest = obs[obs.length - 1];
  const today = dayOf(now);
  const inRange = (d, from, to) => d >= today - to + 1 && d <= today - from;
  const cov = (from, to) => [...covered].filter((d) => inRange(d, from, to)).length;
  const sumEvents = (from, to, branch) => events
    .filter((e) => inRange(e.day, from, to) && (!branch || e.branch === branch))
    .reduce((s, e) => s + e.n, 0);
  const holdsAt = (t) => { // last holds count at or before t
    let h = null;
    for (const o of obs) { if (o.t > t) break; if (o.holds != null) h = o.holds; }
    return h;
  };
  const availAt = (t) => {
    let a = null;
    for (const o of obs) { if (o.t > t) break; a = Object.values(o.branches).reduce((s, c) => s + c.available, 0); }
    return a;
  };
  return { obs, latest, covered, events, cov, sumEvents, holdsAt, availAt, lastAvailabilityChange };
}

function circulating(snap) {
  return Object.values(snap.branches).reduce((s, c) => s + c.available + c.out + c.held + c.transit, 0);
}

function sumBranches(snap, key) {
  return Object.values(snap.branches).reduce((s, c) => s + c[key], 0);
}

export function pressure(total, available, availableWeekAgo) {
  if (!total) return 0;
  const scarcity = 80 * (1 - available / total) * Math.min(1, ln1p(total) / ln1p(20));
  const drop = availableWeekAgo == null ? 0 : Math.max(0, Math.min(1, ((availableWeekAgo - available) / total) * 2));
  return Math.round(scarcity + 20 * drop);
}

// Rank-biased overlap of two ranked lists (extrapolated form, p = 0.9).
export function rbo(a, b, p = 0.9) {
  const k = Math.min(a.length, b.length);
  if (!k) return null;
  const seenA = new Set(), seenB = new Set();
  let overlap = 0, sum = 0;
  for (let d = 1; d <= k; d++) {
    const x = a[d - 1], y = b[d - 1];
    if (x === y) overlap++;
    else { if (seenB.has(x)) overlap++; if (seenA.has(y)) overlap++; }
    seenA.add(x); seenB.add(y);
    sum += (overlap / d) * p ** d;
  }
  return (overlap / k) * p ** k + ((1 - p) / p) * sum;
}

// ---------- main ----------

export function computeRankings({ rows, pool, now = Date.now(), lastScanAt = null }) {
  const byTitle = {};
  for (const r of rows) (byTitle[r.id] ||= []).push(r);

  // How much history do we have? Until a full window exists, rankings are
  // provisional and use rates scaled to the window instead of raw counts.
  const allCovered = new Set();
  const titles = {};
  for (const [id, list] of Object.entries(byTitle)) {
    if (!pool.titles[id]) continue;
    const a = analyseTitle(list, now);
    if (!a.latest || now - a.latest.t > SCORE.staleAfterMs) continue;
    a.covered.forEach((d) => allCovered.add(d));
    titles[id] = a;
  }
  const historyDays = [...allCovered].filter((d) => d > dayOf(now) - 56).length;
  const provisional = historyDays < SCORE.popularMinCovered;

  const W = SCORE.popularWindowDays, RW = SCORE.risingWindowDays;
  const windowCount = (a, from, to, minCov, branch) => {
    const c = a.cov(from, to);
    const e = a.sumEvents(from, to, branch);
    if (c >= minCov) return e;
    if (provisional && c >= 3) return (e / c) * (to - from); // scaled estimate
    return null;
  };
  const borrowScore = (a, branch) => {
    const recent = windowCount(a, 0, W, SCORE.popularMinCovered, branch);
    const prior = windowCount(a, W, 2 * W, SCORE.popularMinCovered, branch);
    return (2 / 3) * (recent ?? 0) + (1 / 3) * (prior ?? 0);
  };

  // --- system-wide popularity ---
  const stats = {};
  const system = [];
  for (const [id, a] of Object.entries(titles)) {
    const L = a.latest;
    const loans = sumBranches(L, 'out');
    const allCopies = sumBranches(L, 'total');
    const total = circulating(L);
    const onOrder = allCopies - total;
    const available = sumBranches(L, 'available');
    const B = borrowScore(a);
    const holds = L.holds ?? 0;
    const score = ln1p(B) + 0.25 * ln1p(loans) + 0.25 * ln1p(holds);
    const weekAgo = a.availAt(now - 7 * DAY);
    stats[id] = {
      id, B, loans, holds, total, available, onOrder, score,
      borrows28: a.sumEvents(0, W), covered28: a.cov(0, W),
      pressure: pressure(total, available, weekAgo),
      lastAvailabilityChange: a.lastAvailabilityChange,
    };
    if (total > 0 && (B > 0 || loans > 0)) system.push(stats[id]);
  }

  const dedupe = (list) => {
    const seen = new Set();
    return list.filter((s) => { const k = workKey(pool.titles[s.id]); if (seen.has(k)) return false; seen.add(k); return true; });
  };
  const popular = dedupe(system.sort((x, y) => y.score - x.score)).slice(0, SCORE.topN);
  const cutoff = popular.length ? popular[popular.length - 1].score : 1;
  const popularIds = new Set(popular.map((s) => s.id));

  // --- on the rise (system) ---
  const rising = [];
  for (const [id, a] of Object.entries(titles)) {
    if (popularIds.has(id)) continue;
    const s = stats[id];
    if (!s.total) continue; // not out yet: listed under coming soon instead
    const cLast = a.cov(0, RW), cPrev = a.cov(RW, 2 * RW);
    const minCov = provisional ? 3 : SCORE.risingMinCovered;
    const eLast = a.sumEvents(0, RW), ePrev = a.sumEvents(RW, 2 * RW);
    const holdsThen = a.holdsAt(now - RW * DAY) ?? a.obs[0]?.holds ?? null;
    const holdsGain = holdsThen == null ? 0 : (s.holds - holdsThen);
    let momentum = 0;
    let reason = null;
    if (cLast >= minCov && cPrev >= minCov && eLast >= 2 && eLast > ePrev && eLast / cLast > ePrev / cPrev) {
      momentum += ln1p(RW * (eLast / cLast - ePrev / cPrev));
      reason = 'More checkouts than the two weeks before';
    }
    if (holdsGain >= 10 && holdsThen != null && holdsGain >= 0.25 * Math.max(holdsThen, 1)) {
      momentum += 0.5 * ln1p(holdsGain);
      reason = reason ? 'More checkouts and a growing holds list' : `${holdsGain} more holds than two weeks ago`;
    }
    if (!momentum) continue;
    rising.push({ ...s, momentum, holdsGain, reason, order: momentum * (s.score / (s.score + cutoff)) });
  }
  const risingTop = dedupe(rising.sort((x, y) => y.order - x.order)).slice(0, SCORE.risingN);

  const comingSoon = dedupe(Object.values(stats).filter((s) => s.total === 0 && s.onOrder > 0 && s.holds > 0)
    .sort((x, y) => y.holds - x.holds)).slice(0, 5);
  const scarce = dedupe(Object.values(stats).filter((s) => s.total >= 3)
    .sort((x, y) => y.pressure - x.pressure || y.holds - x.holds)).slice(0, 5);

  // --- branches ---
  const branches = {};
  const top20 = {};
  for (const b of BRANCHES) {
    const list = [];
    const risingB = [];
    let copies = 0, out = 0;
    for (const [id, a] of Object.entries(titles)) {
      const c0 = a.latest.branches[b.code];
      if (!c0) continue;
      const c = { ...c0, total: c0.available + c0.out + c0.held + c0.transit };
      if (!c.total) continue;
      copies += c.total; out += c.out;
      const B = borrowScore(a, b.code);
      // Holds are only known citywide. They're filled from every branch's
      // copies, so each branch takes a share in proportion to the copies it
      // owns. Branch scores then use the same ingredients as the citywide
      // score, and the branch shares add up to the citywide holds.
      const holdsShare = stats[id].total ? (stats[id].holds || 0) * (c.total / stats[id].total) : 0;
      const score = ln1p(B) + 0.25 * ln1p(c.out) + 0.25 * ln1p(holdsShare);
      if (score > 0) list.push({ id, score, B, loans: c.out, total: c.total, available: c.available, holdsShare: Math.round(holdsShare) });
      const eLast = a.sumEvents(0, RW, b.code), ePrev = a.sumEvents(RW, 2 * RW, b.code);
      const cLast = a.cov(0, RW), cPrev = a.cov(RW, 2 * RW);
      const minCov = provisional ? 3 : SCORE.risingMinCovered;
      if (cLast >= minCov && cPrev >= minCov && eLast >= 2 && eLast > ePrev && eLast / cLast > ePrev / cPrev) {
        risingB.push({ id, momentum: ln1p(RW * (eLast / cLast - ePrev / cPrev)), score, total: c.total, available: c.available });
      }
    }
    // Ties (common before checkouts build up) go to the book with more demand citywide.
    const ranked = dedupe(list.sort((x, y) => y.score - x.score || (stats[y.id]?.score ?? 0) - (stats[x.id]?.score ?? 0)));
    const bCut = ranked[SCORE.topN - 1]?.score ?? ranked[ranked.length - 1]?.score ?? 1;
    const topIds = new Set(ranked.slice(0, SCORE.topN).map((s) => s.id));
    top20[b.code] = ranked.slice(0, 20).map((s) => workKey(pool.titles[s.id]));
    branches[b.code] = {
      code: b.code, name: b.name, region: b.region, closed: b.closed || null,
      copies, out,
      popular: ranked.slice(0, SCORE.topN).map(slim),
      rising: dedupe(risingB.filter((s) => !topIds.has(s.id)).map((s) => ({ ...s, order: s.momentum * (s.score / (s.score + bCut)) }))
        .sort((x, y) => y.order - x.order)).slice(0, SCORE.risingN).map(slim),
    };
  }

  // --- neighborhoods ---
  const regions = DISPLAY_REGIONS.map((r) => {
    const counts = {};
    for (const code of r.branches) {
      branches[code].popular.slice(0, 5).forEach((s, i) => {
        const e = (counts[s.id] ||= { id: s.id, branches: [], rankSum: 0 });
        e.branches.push(code); e.rankSum += i + 1;
      });
    }
    const favorites = Object.values(counts).filter((e) => e.branches.length >= 2)
      .sort((x, y) => y.branches.length - x.branches.length || x.rankSum - y.rankSum)
      .slice(0, 3).map(({ id, branches: bs }) => ({ id, branches: bs, ...pick(stats[id], 'total', 'available') }));
    return { ...r, favorites };
  });

  const similarity = {};
  for (const x of BRANCHES) for (const y of BRANCHES) {
    if (x.code >= y.code) continue;
    const v = rbo(top20[x.code], top20[y.code]);
    if (v != null) (similarity[x.code] ||= {})[y.code] = Math.round(v * 100);
  }

  // --- books referenced anywhere get their details and a daily history ---
  const used = new Set([...popular, ...risingTop, ...scarce, ...comingSoon].map((s) => s.id));
  Object.values(branches).forEach((b) => [...b.popular, ...b.rising].forEach((s) => used.add(s.id)));
  const books = {};
  for (const id of used) {
    const t = pool.titles[id], s = stats[id], a = titles[id];
    const perBranch = Object.entries(a.latest.branches)
      .map(([code, c]) => ({ code, total: c.available + c.out + c.held + c.transit, onOrder: c.total - (c.available + c.out + c.held + c.transit), available: c.available, out: c.out, held: c.held }))
      .sort((x, y) => y.total - x.total);
    books[id] = {
      id, title: cleanTitle(t.title), author: t.author, year: t.year, isbn: t.isbn,
      description: t.description || null, tags: cleanTags(t.tags, t.author),
      url: LIBRARY.recordUrl(id),
      cover: t.cover || (t.isbn ? `https://covers.openlibrary.org/b/isbn/${t.isbn}-M.jpg?default=false` : null),
      holds: s.holds, total: s.total, onOrder: s.onOrder, available: s.available, loans: s.loans, pressure: s.pressure,
      borrows28: Math.round(a.sumEvents(0, W)),
      branches: perBranch,
      history: dailyHistory(a.obs, now),
    };
  }

  const tracked = Object.values(stats);
  return {
    generatedAt: now,
    lastScanAt,
    provisional,
    historyDays,
    totals: {
      titles: tracked.length,
      copies: tracked.reduce((s, x) => s + x.total, 0),
      onOrder: tracked.reduce((s, x) => s + x.onOrder, 0),
      out: tracked.reduce((s, x) => s + x.loans, 0),
      holds: tracked.reduce((s, x) => s + (x.holds || 0), 0),
      borrows28: Math.round(tracked.reduce((s, x) => s + x.borrows28, 0)),
    },
    popular: popular.map(slim),
    rising: risingTop.map((s) => ({ ...slim(s), reason: s.reason, holdsGain: s.holdsGain })),
    scarce: scarce.map((s) => ({ ...slim(s), pressure: s.pressure })),
    comingSoon: comingSoon.map((s) => ({ ...slim(s), onOrder: s.onOrder })),
    branches, regions, similarity, books,
    retire: (p) => retire(p, stats, now),
  };
}

function pick(o, ...keys) { return Object.fromEntries(keys.map((k) => [k, o?.[k]])); }
function slim(s) {
  return { id: s.id, score: +s.score.toFixed(3), total: s.total, available: s.available, loans: s.loans, holds: s.holds };
}

function dailyHistory(obs, now) {
  const from = dayOf(now) - 55;
  const byDay = new Map();
  for (const o of obs) if (dayOf(o.t) >= from) byDay.set(dayOf(o.t), o); // last scan of each day
  return [...byDay.entries()].map(([d, o]) => [
    new Date(d * DAY).toISOString().slice(0, 10), o.holds, sumBranches(o, 'out'), sumBranches(o, 'available'),
  ]);
}
