// Client for the public BiblioCommons catalog that BPL runs on.
// Only public, anonymous catalog data is read: titles, copy statuses and hold counts.

import { LIBRARY, DISCOVERY, SCAN, FIELD_PATHS, BRANCHES, SKIP_LOCATIONS } from './config.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function get(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

export function firstNumber(obj, paths) {
  for (const p of paths) {
    const v = get(obj, p);
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && /^\d+$/.test(v)) return Number(v);
  }
  return null;
}

export function createClient({ fetchImpl = globalThis.fetch, base = LIBRARY.gateway, delayMs = SCAN.delayMs, pauseMs = SCAN.rateLimitPauseMs } = {}) {
  // The catalog answers 403 or 429 when requests come too fast. The client then
  // pauses and tries once more; if it's still refused, it sets `blocked` and
  // callers stop for this run rather than keep knocking.
  const client = { blocked: false, refusals: 0 };
  async function request(path, params = {}) {
    if (client.blocked) { const e = new Error('catalog is refusing requests; stopped for this run'); e.rateLimited = true; throw e; }
    const url = new URL(base + path);
    for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, String(v));
    let lastErr;
    let refusedOnce = false;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const res = await fetchImpl(url.toString(), {
          headers: { accept: 'application/json', 'user-agent': SCAN.userAgent },
        });
        if (res.status === 403 || res.status === 429) {
          client.refusals++;
          if (refusedOnce) { client.blocked = true; const e = new Error(`HTTP ${res.status}: catalog is refusing requests`); e.rateLimited = true; e.fatal = true; throw e; }
          refusedOnce = true;
          await sleep(pauseMs);
          continue;
        }
        if (res.status >= 500) throw new Error(`HTTP ${res.status}`);
        if (!res.ok) { const e = new Error(`HTTP ${res.status} for ${url}`); e.fatal = true; throw e; }
        const json = await res.json();
        if (delayMs) await sleep(delayMs);
        return json;
      } catch (e) {
        lastErr = e;
        if (e.fatal) break;
        await sleep(Math.max(delayMs, 500) * 2 ** (attempt + 1));
      }
    }
    throw lastErr;
  }

  return Object.assign(client, {
    request,
    search: (query, { page = 1, sort, searchType = 'smart', filters = DISCOVERY.filters, limit = DISCOVERY.pageSize } = {}) =>
      request('/bibs/search', { query, searchType, page, limit, sort, ...filters }).then(parseSearch),
    availability: (bibId) => request(`/bibs/${encodeURIComponent(bibId)}/availability`).then((j) => parseAvailability(bibId, j)),
  });
}

// ---------- parsing ----------

export function parseBib(bib) {
  const info = bib.briefInfo || bib;
  const authors = info.authors || info.primaryAuthors || [];
  const isbns = info.isbns || info.isbn || [];
  return {
    id: bib.id || info.id,
    title: cleanTitle(info.title || ''),
    subtitle: info.subtitle || '',
    author: (Array.isArray(authors) ? authors[0] : authors) || '',
    isbn: (Array.isArray(isbns) ? isbns[0] : isbns) || null,
    year: info.publicationDate ? String(info.publicationDate).slice(0, 4) : null,
    format: info.format || null,
    audiences: info.audiences || info.audience || [],
    groupKey: info.groupKey || null,
    cover: (info.jacket && (info.jacket.medium || info.jacket.large)) || null,
    description: cleanDescription(info.description),
    tags: makeTags(info),
    holds: firstNumber(bib, FIELD_PATHS.holds),
    totalCopies: firstNumber(bib, ['availability.totalCopies']),
    availableCopies: firstNumber(bib, ['availability.availableCopies']),
    onOrderCopies: firstNumber(bib, ['availability.onOrderCopies']) ?? 0,
  };
}

// The catalog's description is usually the publisher's blurb, in quotes,
// ending "--Provided by publisher." Keep it short.
export function cleanDescription(d) {
  if (!d || typeof d !== 'string') return null;
  let t = d.replace(/\s*--\s*(Provided by publisher|Publisher'?s? description|Amazon\.com)\.?\s*$/i, '').trim();
  t = t.replace(/^["“]+|["”]+$/g, '').trim();
  if (t.length > 900) t = t.slice(0, 900).replace(/\s+\S*$/, '') + '…';
  return t || null;
}

// A few readable tags: fiction or nonfiction, the bookstore-style category
// ("Fiction/Literary" becomes "Literary"), specific genres, then topics.
const GENERIC = /^(novels?|fiction|nonfiction|non-fiction|text|large type books|electronic books|books|print books|literature)$/i;
// Tidy one tag, or return null to drop it. Drops pieces of web links that some
// catalog subject entries contain (id.loc.gov, worldcat, ID numbers), French
// genre labels, and dates; turns "Churchill, Winston, 1874-1965" into
// "Winston Churchill".
const JUNK = /^(rwo|agents?|entity|worldcat|authorities|names|subjects|id|isni|fast|viaf|lcsh|etc)$/i;
export function cleanTag(tag) {
  let t = String(tag || '').replace(/\s+/g, ' ').trim();
  if (!t || /https?:|www\.|\.(org|gov|com|net|edu)\b|^\d[\d\s-]*$/i.test(t) || JUNK.test(t)) return null;
  if (/^romans?\b|nouvelles/i.test(t)) return null;
  const name = t.match(/^([^,]+), ([^,]+?),? \d{4}\??-(\d{4}\??)?(\s.*)?$/);
  if (name) return name[4] ? null : `${name[2]} ${name[1]}`; // skip "…, 1979- Family" variants
  t = t.replace(/\s*\((fiction|nonfiction)\)$/i, '').replace(/,?\s+\d{4}\??-(\d{4}\??)?$/, '').trim();
  return t || null;
}
export const cleanTags = (tags, author = '') => {
  const out = [];
  const a = String(author).replace(/[,.]?\s*\d{4}.*$/, '').trim().toLowerCase(); // "Franklyn, Sofia"
  for (const g of tags || []) {
    let c = cleanTag(g);
    if (c && a && c.toLowerCase().startsWith(a)) c = null; // the book's own author ("Franklyn, Sofia", "Hackney, Emilee Family")
    if (c) c = c.replace(/^(.+), (The|A|An)$/, '$2 $1'); // "Future, The" -> "The Future"
    if (c && !out.some((x) => x.toLowerCase() === c.toLowerCase())) out.push(c);
  }
  return out.slice(0, 4);
};

const BLAND = /interpersonal relations|man-woman relationships|social life and customs|manners and customs|united states|^women$|^men$/i;
export function makeTags(info) {
  const out = [];
  const add = (t) => {
    t = cleanTag(String(t || '').replace(/\s+/g, ' ').replace(/[.,;]$/, '').trim());
    if (!t || t.length > 32) return;
    if (!out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t[0].toUpperCase() + t.slice(1));
  };
  if (info.contentType === 'FICTION') add('Fiction');
  else if (info.contentType === 'NONFICTION') add('Nonfiction');
  const subjects = [].concat(info.subjectHeadings || []).filter((h) => typeof h === 'string' && !/:\/\/|https?:|www\./i.test(h));
  for (const h of subjects) if (h.includes('/')) h.split('/').slice(1).forEach((x) => { if (!GENERIC.test(x.trim()) && !/^general$/i.test(x.trim())) add(x); });
  for (const g of [].concat(info.genreForm || [])) if (!GENERIC.test(g.trim())) add(g.replace(/\s+fiction$/i, ' fiction'));
  for (const h of subjects) {
    if (out.length >= 4 || h.includes('/')) continue;
    const topic = h.replace(/\s+(Fiction|Juvenile fiction|Biography|History|Drama|Poetry)$/i, '').replace(/\s+--.*$/, '');
    if (topic.split(' ').length <= 4 && !BLAND.test(topic)) add(topic);
  }
  return out.slice(0, 4);
}

// Strip edition noise the catalog sometimes puts in titles: "(Deluxe Limited
// Edition) (Original)", "[Large Print]", and a trailing ": A Novel".
const EDITION = /\s*[(\[][^)\]]*\b(edition|original|large print|large type|paperback|hardcover|unabridged|book club|tie-in|export|international|reprint)\b[^)\]]*[)\]]/gi;
export function cleanTitle(t) {
  return String(t || '')
    .replace(EDITION, '')
    .replace(/\s*:\s*(a|an)\s+(novel|memoir|thriller|mystery|novella|love story|romance)\s*$/i, '')
    .replace(/\s*[/:;]\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function parseSearch(json) {
  const bibs = get(json, 'entities.bibs') || {};
  const results = get(json, 'catalogSearch.results') || [];
  const ids = results.length
    ? results.map((r) => r.representative || r.id || (r.manifestations && r.manifestations[0])).filter(Boolean)
    : Object.keys(bibs);
  return {
    bibs: ids.map((id) => bibs[id] && parseBib({ id, ...bibs[id] })).filter(Boolean),
    pages: get(json, 'catalogSearch.pagination.pages') || 1,
  };
}

// Demand visible in a search result: holds plus copies checked out (or
// otherwise off the shelf), not counting copies still on order. Lets a book
// that's out everywhere qualify even when few people are waiting for it.
export function demand(b) {
  const out = b.totalCopies == null ? 0 : Math.max(0, b.totalCopies - (b.availableCopies ?? 0) - (b.onOrderCopies ?? 0));
  return (b.holds ?? 0) + out;
}

export function isAdultBook(b) {
  if (b.format && !/^(BK|BOOK|LPRINT|PAPERBACK)$/i.test(b.format)) return false;
  const aud = [].concat(b.audiences || []).join(' ').toLowerCase();
  if (/adult|general/.test(aud)) return true; // explicit adult wins
  if (/juvenile|children|teen|young adult/.test(aud)) return false;
  return aud === ''; // no label: assume the adult filter on the search did its job
}

const STRING_FIELDS = ['availability.libraryStatus', 'status', 'localisedStatus', 'availability.status', 'availability.statusType', 'availability.localisedStatus', 'circulationStatus'];

export function classifyItem(item) {
  const s = STRING_FIELDS.map((p) => get(item, p)).filter((v) => typeof v === 'string').join(' | ').toLowerCase();
  if (/hold ?shelf|ready for pick|holdshelf|on hold for|\bheld\b/.test(s)) return 'held';
  if (/transit|transfer/.test(s)) return 'transit';
  if (/\bout\b|checked ?out|\bdue\b|on loan|borrowed|charged/.test(s) || item.dueDate) return 'out';
  if (/unavailable|not available|missing|lost|repair|mending|processing|on order|withdrawn|damaged/.test(s)) return 'other';
  if (/available|on shelf|check shelf|in library|\bin\b/.test(s)) return 'available';
  return 'other';
}

export function isLendable(item) {
  if (get(item, 'availability.libraryUseOnly') === true || item.libraryUseOnly === true) return false;
  const coll = `${item.collection || ''} ${get(item, 'location.name') || ''}`.toLowerCase();
  return !/reference|non-?circ|research|rare book|special collection|library use only/.test(coll);
}

const norm = (s) => ` ${String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;

export function matchBranch(name) {
  if (SKIP_LOCATIONS.test(String(name || ''))) return null;
  const n = norm(name);
  for (const b of BRANCHES) if (b.match.some((m) => n.includes(` ${m} `) || n.includes(` ${m}`))) return b.code;
  return null;
}

function branchName(item) {
  return get(item, 'branch.name') || item.branchName || get(item, 'location.branch') || get(item, 'branch') || '';
}

// Returns a compact snapshot of one title: system holds plus copy counts per branch.
export function parseAvailability(bibId, json) {
  const items = Object.values(get(json, 'entities.bibItems') || get(json, 'bibItems') || {});
  const bibEntity = get(json, `entities.availabilities.${bibId}`) || get(json, `entities.bibs.${bibId}`) || {};
  const br = {};
  const unmatched = new Set();
  const otherStatuses = {};
  for (const item of items) {
    if (!isLendable(item)) continue;
    const code = matchBranch(typeof branchName(item) === 'string' ? branchName(item) : '');
    if (!code) { unmatched.add(String(branchName(item) || '?')); continue; }
    const state = classifyItem(item);
    if (state === 'other') {
      const label = [get(item, 'availability.libraryStatus'), get(item, 'availability.status')].filter(Boolean).join(' / ') || '?';
      otherStatuses[label] = (otherStatuses[label] || 0) + 1;
    }
    const c = (br[code] ||= { total: 0, available: 0, out: 0, held: 0, transit: 0 });
    c.total++;
    if (state !== 'other') c[state]++;
  }
  const sum = (k) => Object.values(br).reduce((a, c) => a + c[k], 0);
  return {
    id: bibId,
    holds: firstNumber(bibEntity, FIELD_PATHS.holds) ?? firstNumber(json, FIELD_PATHS.holds),
    total: sum('total'),
    available: sum('available'),
    out: sum('out'),
    branches: br,
    unmatched: [...unmatched],
    otherStatuses,
    itemCount: items.length,
  };
}
