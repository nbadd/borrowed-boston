import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyItem, matchBranch, parseAvailability, isAdultBook } from '../src/catalog.js';
import { rbo, pressure } from '../src/score.js';
import { simulate } from '../src/sample.js';
import { BRANCHES } from '../src/config.js';

test('branch names map to the right location', () => {
  assert.equal(matchBranch('West Roxbury Branch'), 'west-roxbury');
  assert.equal(matchBranch('Roxbury Branch'), 'roxbury');
  assert.equal(matchBranch('Faneuil Branch (Brighton)'), 'faneuil');
  assert.equal(matchBranch('Brighton Branch'), 'brighton');
  assert.equal(matchBranch('Central Library in Copley Square'), 'central');
  assert.equal(matchBranch('Honan-Allston Branch'), 'honan-allston');
  assert.equal(matchBranch('Connolly Branch'), 'connolly');
  assert.equal(matchBranch('Jamaica Plain Branch'), 'jamaica-plain');
  assert.equal(matchBranch('Somewhere Else'), null);
  assert.equal(BRANCHES.length, 26);
});

test('copy statuses are classified', () => {
  assert.equal(classifyItem({ availability: { status: 'AVAILABLE' } }), 'available');
  assert.equal(classifyItem({ availability: { status: 'UNAVAILABLE', localisedStatus: 'Checked out' } }), 'out');
  assert.equal(classifyItem({ status: 'UNAVAILABLE', dueDate: '2026-12-01' }), 'out');
  assert.equal(classifyItem({ availability: { localisedStatus: 'Holdshelf' } }), 'held');
  assert.equal(classifyItem({ availability: { localisedStatus: 'In transit' } }), 'transit');
  assert.equal(classifyItem({ availability: { status: 'UNAVAILABLE', localisedStatus: 'Missing' } }), 'other');
});

test('availability parsing skips reference copies and counts holds', () => {
  const snap = parseAvailability('S1', {
    entities: {
      bibs: { S1: { holds: 12 } },
      bibItems: {
        a: { branch: { name: 'Mattapan Branch' }, availability: { status: 'AVAILABLE' } },
        b: { branch: { name: 'Mattapan Branch' }, availability: { localisedStatus: 'Checked out' } },
        c: { branch: { name: 'Central Library' }, collection: 'Reference', availability: { status: 'AVAILABLE', libraryUseOnly: true } },
        d: { branch: { name: 'Mars Branch' }, availability: { status: 'AVAILABLE' } },
      },
    },
  });
  assert.equal(snap.holds, 12);
  assert.deepEqual(snap.branches.mattapan, { total: 2, available: 1, out: 1, held: 0, transit: 0 });
  assert.equal(snap.total, 2);
  assert.deepEqual(snap.unmatched, ['Mars Branch']);
});

test('adult filter', () => {
  assert.equal(isAdultBook({ format: 'BK', audiences: ['adult'] }), true);
  assert.equal(isAdultBook({ format: 'BK', audiences: ['juvenile'] }), false);
  assert.equal(isAdultBook({ format: 'DVD', audiences: ['adult'] }), false);
});

test('rbo and pressure', () => {
  assert.ok(Math.abs(rbo(['a', 'b', 'c'], ['a', 'b', 'c']) - 1) < 1e-9);
  assert.equal(rbo(['a', 'b'], ['c', 'd']), 0);
  assert.ok(rbo(['a', 'b', 'c'], ['a', 'c', 'b']) > rbo(['a', 'b', 'c'], ['c', 'b', 'a']));
  assert.equal(pressure(0, 0), 0);
  assert.ok(pressure(20, 0) >= 79);
  assert.ok(pressure(20, 20) === 0);
});

test('full pipeline on the simulated catalog', async () => {
  const { r, sim } = await simulate({ days: 63 });
  assert.equal(r.provisional, false);
  assert.equal(r.popular.length, 10);
  assert.ok(r.rising.length >= 3);
  const risingTrend = new Set(sim.books.filter((b) => b.trend === 'rising').map((b) => b.id));
  const hits = r.rising.filter((s) => risingTrend.has(s.id)).length;
  assert.ok(hits >= 3, `expected the simulated risers to surface, got ${hits}`);
  for (const s of r.popular) assert.ok(r.books[s.id], 'every ranked book has details');
  assert.equal(Object.keys(r.branches).length, 26);
  for (const b of Object.values(r.branches)) assert.ok(b.popular.length > 0, `${b.name} has a list`);
  // ranks are in order
  for (let i = 1; i < r.popular.length; i++) assert.ok(r.popular[i - 1].score >= r.popular[i].score);
});

test('a new deployment shows provisional rankings within days', async () => {
  const { r } = await simulate({ days: 5 });
  assert.equal(r.provisional, true);
  assert.ok(r.popular.length > 0);
});

test('real BPL catalog responses parse correctly', async () => {
  const fs = await import('node:fs');
  const { parseSearch } = await import('../src/catalog.js');
  const avail = JSON.parse(fs.readFileSync(new URL('./fixtures/bpl-availability-whistler.json', import.meta.url)));
  const snap = parseAvailability('S75C9634569', avail);
  assert.equal(snap.holds, 161);
  assert.equal(snap.total, 170); // 178 copies minus 8 at Malden and Chelsea
  assert.equal(snap.available, 5);
  assert.deepEqual(snap.branches.central, { total: 31, available: 0, out: 22, held: 4, transit: 5 });
  assert.equal(snap.branches.roxbury.total, 6); // "BPL- Shaw-Roxbury"
  assert.equal(snap.branches['west-roxbury'].total, 10);
  assert.deepEqual(snap.unmatched.sort(), ['Chelsea Public Library', 'Malden Public Library']);
  const search = parseSearch(JSON.parse(fs.readFileSync(new URL('./fixtures/bpl-search-whistler.json', import.meta.url))));
  assert.equal(search.bibs[0].title, 'Whistler');
  assert.equal(search.bibs[0].holds, 161);
  assert.ok(isAdultBook(search.bibs[0]));
  assert.ok(search.bibs[0].cover.startsWith('https://'));
  assert.deepEqual(search.bibs[0].tags, ['Fiction', 'Literary', 'Fathers and daughters', 'Stepfathers']);
  assert.ok(search.bibs[0].description.startsWith('When Daphne Fuller'));
  assert.ok(!search.bibs[0].description.includes('Provided by publisher'));
});

test('real status words are classified', () => {
  const s = (libraryStatus, status = 'UNAVAILABLE') => classifyItem({ availability: { status, statusType: status, libraryStatus } });
  assert.equal(s('Out'), 'out');
  assert.equal(s('Held'), 'held');
  assert.equal(s('Transferred'), 'transit');
  assert.equal(s('In', 'AVAILABLE'), 'available');
  assert.equal(matchBranch('BPL - Central'), 'central');
  assert.equal(matchBranch('BPL - Central Delivery Desk'), null);
  assert.equal(matchBranch('BPL- Shaw-Roxbury'), 'roxbury');
});

test('refusals pause, retry once, then stop the run without marking titles failed', async () => {
  const { createClient } = await import('../src/catalog.js');
  const { createSimCatalog } = await import('../src/sim.js');
  const { createStore } = await import('../src/store.js');
  const { discover } = await import('../src/discover.js');
  const { scan } = await import('../src/scan.js');
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const sim = createSimCatalog();
  let calls = 0, refuseAfter = Infinity;
  const fetchImpl = async (url) => (++calls > refuseAfter ? { ok: false, status: 403, json: async () => ({}) } : sim.fetchImpl(url));
  const store = createStore(fs.mkdtempSync(path.join(os.tmpdir(), 'bib-rl-')));
  const quiet = () => {};
  await discover({ client: createClient({ fetchImpl, delayMs: 0, pauseMs: 0 }), store, now: sim.now, nytKey: null, log: quiet });
  const pool = Object.keys(store.readPool().titles).length;
  assert.ok(pool > 10);
  refuseAfter = calls + 5;
  const client = createClient({ fetchImpl, delayMs: 0, pauseMs: 0 });
  const r = await scan({ client, store, now: sim.now, clock: () => sim.now, log: quiet });
  assert.equal(client.blocked, true);
  assert.equal(r.scanned, 5);
  assert.equal(r.failed, 0);
  const state = store.readState();
  assert.equal(Object.keys(state.scans).length, 5, 'unscanned titles stay due for the next run');
});

test('demand counts holds plus copies out, not copies on order', async () => {
  const { demand } = await import('../src/catalog.js');
  assert.equal(demand({ holds: 2, totalCopies: 20, availableCopies: 4, onOrderCopies: 6 }), 12);
  assert.equal(demand({ holds: 161, totalCopies: 178, availableCopies: 6, onOrderCopies: 0 }), 333);
  assert.equal(demand({ holds: null }), 0);
});

test('a full pool swaps its weakest titles for candidates with clearly more demand', async () => {
  const { createClient } = await import('../src/catalog.js');
  const { createSimCatalog } = await import('../src/sim.js');
  const { createStore } = await import('../src/store.js');
  const { discover } = await import('../src/discover.js');
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const sim = createSimCatalog();
  const store = createStore(fs.mkdtempSync(path.join(os.tmpdir(), 'bib-rel-')));
  const now = sim.now;
  // A full pool of 5 quiet titles, added two days ago, each last seen with demand 1.
  const pool = { titles: {}, admissions: [] };
  for (let i = 0; i < 5; i++) {
    const id = `QUIET${i}`;
    pool.titles[id] = { id, title: `Quiet ${i}`, author: 'Nobody', admittedAt: now - 2 * 86400000, source: 'search:x' };
    store.appendSnapshots([{ t: now - 3600000, id, h: 1, br: { central: [2, 2, 0, 0, 0] } }]);
  }
  store.writePool(pool);
  await discover({ client: createClient({ fetchImpl: sim.fetchImpl, delayMs: 0, pauseMs: 0 }), store, now, nytKey: null, log: () => {}, cap: 5 });
  const after = store.readPool();
  assert.equal(Object.keys(after.titles).length, 5, 'pool stays at the cap');
  const quietLeft = Object.keys(after.titles).filter((id) => id.startsWith('QUIET')).length;
  assert.ok(quietLeft < 5, 'some quiet titles were replaced');
  assert.equal(Object.keys(after.relegated).length, 5 - quietLeft);
  assert.ok(store.readState().lastDiscovery.relegated > 0);
});

test('edition noise is stripped from titles', async () => {
  const { cleanTitle } = await import('../src/catalog.js');
  assert.equal(cleanTitle('Friend Request (Deluxe Limited Edition) (Original)'), 'Friend Request');
  assert.equal(cleanTitle('Bad Idea (Standard Edition)'), 'Bad Idea');
  assert.equal(cleanTitle('The Society Of Forgotten Wives (Original)'), 'The Society Of Forgotten Wives');
  assert.equal(cleanTitle('Whistler [Large Print]'), 'Whistler');
  assert.equal(cleanTitle('To Grieve Is To Carry Another Time: A Memoir'), 'To Grieve Is To Carry Another Time');
  assert.equal(cleanTitle('The Witch Of Wall Street: A Novel Of The Gilded Age'), 'The Witch Of Wall Street: A Novel Of The Gilded Age');
  assert.equal(cleanTitle("27 Stars: A Women's Murder Club Thriller"), "27 Stars: A Women's Murder Club Thriller");
  assert.equal(cleanTitle('The Occidental Book[s] of the Dead'), 'The Occidental Book[s] of the Dead');
});

test('junk tags are dropped and names tidied', async () => {
  const { cleanTags, makeTags } = await import('../src/catalog.js');
  assert.deepEqual(cleanTags(['Fiction', 'Id.oclc.org', 'Worldcat', 'Entity', 'Rwo', '0000000109024891', 'Literary']), ['Fiction', 'Literary']);
  assert.deepEqual(cleanTags(['Churchill, Winston, 1874-1965', 'Perry, Sarah, 1979- Family', 'Romans, Nouvelles, Etc']), ['Winston Churchill']);
  assert.deepEqual(cleanTags(['Thrillers (Fiction)', 'Arab-Israeli conflict 1993-']), ['Thrillers', 'Arab-Israeli conflict']);
  assert.deepEqual(cleanTags(['Nonfiction', 'Franklyn, Sofia', 'Future, The'], 'Franklyn, Sofia'), ['Nonfiction', 'The Future']);
  const tags = makeTags({ contentType: 'FICTION', subjectHeadings: ['http://id.oclc.org/worldcat/entity/E39PBJ', 'Fiction/Literary', 'Korean Americans Fiction'] });
  assert.deepEqual(tags, ['Fiction', 'Literary', 'Korean Americans']);
});
