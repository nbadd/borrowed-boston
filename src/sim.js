// A pretend BiblioCommons catalog for tests and for sample data.
// It answers the same URLs as the real gateway, with copies being borrowed,
// returned and held over simulated time. Titles and authors are invented.

import { BRANCHES } from './config.js';

const TITLES = [
  ['The Lantern Keepers', 'Okafor, Adaeze'], ['Salt Marsh Summer', 'Lindqvist, Maren'], ['A Small Hour', 'Reyes, Tomás'],
  ['Everything the Tide Took', 'Hale, Corinne'], ['The Cartographer\'s Daughter', 'Mbeki, Sipho'], ['Night Ferry to Nahant', 'Doyle, Fiona'],
  ['How We Learned to Wait', 'Park, Jiwoo'], ['The Glass Orchard', 'Varga, Eszter'], ['Copper and Bone', 'Whitlock, James'],
  ['Small Mercies of Winter', 'Abara, Ngozi'], ['The Last Good Map', 'Castellanos, Inés'], ['Quiet Fire', 'Bergström, Ola'],
  ['The Weight of Rivers', 'Kaur, Simran'], ['Under the Elevated', 'Murphy, Declan'], ['Paper Lanterns, Iron Bells', 'Tanaka, Rei'],
  ['A House on Fort Hill', 'Baptiste, Marie-Claire'], ['The Understudy', 'Novak, Petra'], ['Breadcrumbs', 'Osei, Kwame'],
  ['The Long Commute', 'Delgado, Ana'], ['Winter Light Over Dorchester', 'O\'Brien, Kathleen'], ['Signal and Static', 'Rahman, Farid'],
  ['Mothers of Invention', 'Greene, Alice'], ['The Patient Garden', 'Moreau, Hélène'], ['The Year of Open Doors', 'Nguyen, Bao'],
  ['Saltbox', 'Pierce, Hannah'], ['What the Heron Saw', 'Achebe, Ifeoma'], ['The Borrowed Room', 'Sørensen, Kasper'],
  ['Small Town, Big Sky', 'Holloway, Ben'], ['Forty Days of Rain', 'Silva, Beatriz'], ['The Tenant Upstairs', 'Kowalski, Marta'],
  ['Hymns for the Ordinary', 'Ellison, Grace'], ['Common Ground', 'Fitzgerald, Liam'], ['The Second Spring', 'Ito, Haruki'],
  ['North of Everything', 'Larsen, Ingrid'], ['A Map of Lost Things', 'Adeyemi, Tolu'], ['The Coldest Case', 'Brennan, Sean'],
  ['Sweet Water', 'Jackson, Imani'], ['Rooms Without Windows', 'Haddad, Leila'], ['The Ninth Floor', 'Weiss, Daniel'],
  ['All the Clocks in Boston', 'Coleman, Ruth'], ['Ember Season', 'Quinn, Maeve'], ['The Inheritance Problem', 'Chen, Wei'],
];

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

export function createSimCatalog({ seed = 7, start = Date.UTC(2026, 9, 10), titles = TITLES.length } = {}) {
  const rand = rng(seed);
  const pois = (lambda) => { let k = 0, p = 1; const L = Math.exp(-lambda); do { k++; p *= rand(); } while (p > L); return k - 1; };
  const branchWeight = Object.fromEntries(BRANCHES.map((b) => [b.code, b.code === 'central' ? 3 : 0.6 + rand()]));
  let now = start;

  const books = TITLES.slice(0, titles).map(([title, author], i) => {
    const demand = 0.4 + 2.6 * rand() ** 2; // checkouts per copy-week when everything is available
    const trend = i % 7 === 3 ? 'rising' : i % 9 === 4 ? 'fading' : 'steady';
    const copies = [];
    const nCopies = Math.round(8 + demand * 14 + rand() * 10);
    const codes = BRANCHES.map((b) => b.code);
    for (let c = 0; c < nCopies; c++) {
      // weighted branch choice
      const total = codes.reduce((s, k) => s + branchWeight[k], 0);
      let x = rand() * total, code = codes[0];
      for (const k of codes) { x -= branchWeight[k]; if (x <= 0) { code = k; break; } }
      copies.push({ code, state: rand() < 0.6 ? 'out' : 'available', until: 0 });
    }
    return {
      id: `S75C${(4100000 + i * 7919).toString()}`, title, author,
      isbn: `97800000${String(10000 + i).padStart(5, '0')}`,
      year: 2025 + (i % 2), demand, trend, holds: Math.round(demand * 25 * rand()), copies,
      addedOrder: i,
    };
  });

  function factor(b) {
    const days = (now - start) / 86400000;
    if (b.trend === 'rising') return days < 40 ? 0.35 : 0.35 + Math.min(2.2, (days - 40) / 8);
    if (b.trend === 'fading') return Math.max(0.25, 1.4 - days / 50);
    return 1;
  }

  function advance(hours) {
    const end = now + hours * 3600000;
    const step = 3 * 3600000;
    while (now < end) {
      now += step;
      for (const b of books) {
        const f = factor(b);
        const newHolds = pois(b.demand * f * 0.9 * (step / 3600000) / 24);
        b.holds += newHolds;
        for (const c of b.copies) {
          if (c.state === 'out' && rand() < (step / 3600000) / (21 * 24)) {
            if (b.holds > 0) { c.state = 'transit'; c.until = now + 24 * 3600000; } else c.state = 'available';
          } else if (c.state === 'transit' && now >= c.until) { c.state = 'held'; c.until = now + 2 * 86400000; }
          else if (c.state === 'held' && now >= c.until) { c.state = 'out'; b.holds = Math.max(0, b.holds - 1); }
          else if (c.state === 'available') {
            const rate = b.demand * f * branchWeight[c.code] * 0.12 / (7 * 24);
            if (rand() < rate * (step / 3600000)) c.state = 'out';
          }
        }
      }
    }
  }

  const branchLabel = Object.fromEntries(BRANCHES.map((b) => [b.code,
    b.code === 'central' ? 'Central Library in Copley Square' : `${b.name} Branch`]));
  const STATUS = {
    available: { status: 'AVAILABLE', localisedStatus: 'Available' },
    out: { status: 'UNAVAILABLE', localisedStatus: 'Checked out' },
    held: { status: 'UNAVAILABLE', localisedStatus: 'Holdshelf' },
    transit: { status: 'UNAVAILABLE', localisedStatus: 'In transit' },
  };
  const bibJson = (b) => ({
    briefInfo: { id: b.id, title: b.title, authors: [b.author], contentType: 'FICTION', genreForm: ['Novels'], subjectHeadings: ['Fiction/Literary', 'Families Fiction'],
      description: `"A sample description of ${b.title}."--Provided by publisher.`, isbns: [b.isbn], format: 'BK', audiences: ['adult'], publicationDate: String(b.year), groupKey: `g-${b.id}` },
    availability: { totalCopies: b.copies.length, availableCopies: b.copies.filter((c) => c.state === 'available').length },
    holds: b.holds,
  });

  async function fetchImpl(url) {
    const u = new URL(url);
    const respond = (body, status = 200) => ({ ok: status < 400, status, json: async () => JSON.parse(JSON.stringify(body)) });
    const m = u.pathname.match(/\/bibs\/([^/]+)\/availability$/);
    if (m) {
      const b = books.find((x) => x.id === decodeURIComponent(m[1]));
      if (!b) return respond({ error: 'not found' }, 404);
      const bibItems = {};
      b.copies.forEach((c, i) => {
        bibItems[`${b.id}|${i}`] = {
          branch: { name: branchLabel[c.code], code: c.code.toUpperCase() },
          collection: 'Adult Fiction', callNumber: 'FIC',
          availability: { ...STATUS[c.state], libraryUseOnly: false },
          ...(c.state === 'out' ? { dueDate: '2026-12-30' } : {}),
        };
      });
      // a reference copy that should be ignored
      bibItems[`${b.id}|ref`] = { branch: { name: branchLabel.central }, collection: 'Reference', availability: { status: 'AVAILABLE', libraryUseOnly: true } };
      return respond({ entities: { bibItems, bibs: { [b.id]: bibJson(b) } } });
    }
    if (u.pathname.endsWith('/bibs/search')) {
      const q = (u.searchParams.get('query') || '').toLowerCase();
      const page = Number(u.searchParams.get('page') || 1), limit = Number(u.searchParams.get('limit') || 30);
      let list = books;
      if (q && q !== '*' && !['fiction', 'mystery', 'romance', 'memoir', 'history', 'biography', 'science fiction fantasy'].includes(q)) {
        list = books.filter((b) => b.isbn === q || b.title.toLowerCase().includes(q));
      }
      const slice = list.slice((page - 1) * limit, page * limit);
      return respond({
        catalogSearch: { results: slice.map((b) => ({ representative: b.id })), pagination: { page, pages: Math.max(1, Math.ceil(list.length / limit)), count: list.length } },
        entities: { bibs: Object.fromEntries(slice.map((b) => [b.id, bibJson(b)])) },
      });
    }
    return respond({ error: 'unknown' }, 404);
  }

  return { fetchImpl, advance, books, get now() { return now; } };
}
