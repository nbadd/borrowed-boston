{
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
let D = null;

const REGION_ORDER = () => D.regions.map((r) => r.id);
const branch = (code) => D.branches[code];

function ago(ms) {
  if (!ms) return 'never';
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)} days ago`;
}

// ---------- covers ----------
const PALETTE = ['#0d3b66', '#e4572e', '#2a9d8f', '#6a4c93', '#b5838d', '#386641', '#bc6c25', '#1d3557', '#9d0208', '#457b9d'];
function hue(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; }
function genCover(b) {
  return `<span class="gen" style="background:${hue(b.title)}">${esc(b.title)}<small>${esc(lastName(b.author))}</small></span>`;
}
function cover(b) {
  if (!b) return '';
  const img = b.cover && !D.sample
    ? `<img src="${esc(b.cover)}" alt="" loading="lazy" onerror="this.parentNode.innerHTML=this.parentNode.dataset.gen">`
    : genCover(b);
  return `<span class="cover" data-gen="${esc(genCover(b))}">${img}</span>`;
}
function lastName(a) { const s = String(a || ''); return s.includes(',') ? s.split(',')[0] : s; }
function author(a) { const s = String(a || '').replace(/[,.]\s*\d{4}-?(\d{4})?\.?$/, ''); const [l, f] = s.split(/,\s*/); return f ? `${f.replace(/\.$/, '')} ${l}` : s; }

// ---------- pieces ----------
function rows(list, { why = false } = {}) {
  if (!list || !list.length) return '<p class="empty">Nothing qualifies yet. Lists fill in as scans build up history.</p>';
  return `<ol class="list">${list.map((s, i) => {
    const b = D.books[s.id];
    if (!b) return '';
    const pct = s.total ? Math.round((s.available / s.total) * 100) : 0;
    return `<li class="row"><span class="n">${i + 1}</span>${cover(b)}
      <span><a class="t" href="#book-${esc(b.id)}">${esc(b.title)}</a><span class="a"> · ${esc(author(b.author))}</span>
      ${why && s.reason ? `<br><span class="why">${esc(s.reason)}</span>` : ''}</span>
      <span class="stat"><b>${fmt(s.available)} of ${fmt(s.total)}</b>on the shelf${s.holds != null && !why ? ` · ${fmt(s.holds)} holds` : ''}<span class="shelf"><i style="width:${pct}%"></i></span></span></li>`;
  }).join('')}</ol>`;
}

function setNav(name) {
  document.querySelectorAll('.top nav a').forEach((a) => {
    const target = a.getAttribute('href').slice(1);
    if (target === name || (name === 'branch' && target.startsWith('branch-'))) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

function branchSelect(id, current) {
  return `<select id="${id}" aria-label="Choose a location">${D.regions.map((r) => `<optgroup label="${esc(r.name)}">${
    r.branches.map((c) => `<option value="${esc(c)}"${c === current ? ' selected' : ''}>${esc(branch(c).name)}</option>`).join('')}</optgroup>`).join('')}</select>`;
}

// ---------- views ----------
function overview() {
  const t = D.totals;
  const outPct = t.copies ? Math.round((t.out / t.copies) * 100) : 0;
  return `<div class="hero"><div class="wrap">
      <div><h1>What Boston is reading right now</h1>
      <p>The adult books Boston Public Library readers are borrowing and waiting for, across Central and all 25 branches.</p></div>
      <div class="figs">
        <div class="fig"><b>${fmt(t.titles)}</b><span>titles tracked</span></div>
        <div class="fig"><b>${outPct}%</b><span>of their ${fmt(t.copies)} copies are out${t.onOrder ? `, with ${fmt(t.onOrder)} more on order` : ''}</span></div>
        <div class="fig"><b>${fmt(t.holds)}</b><span>holds waiting</span></div>
      </div></div></div>
    <section class="cols">
      <div><h2>Most popular</h2><p class="sub">Ranked by checkouts seen over the last eight weeks, with copies out now and the holds list adding a little.</p>${rows(D.popular)}</div>
      <div><h2>On the rise</h2><p class="sub">Borrowed faster than two weeks ago, or with a holds list that is growing quickly.</p>${rows(D.rising, { why: true })}
        <h2 style="margin-top:32px">Hardest to find</h2><p class="sub">Availability pressure: how few copies are on a shelf, 0 to 100.</p>
        ${D.scarce.map((s) => `<div class="press"><a href="#book-${esc(s.id)}">${esc(D.books[s.id]?.title)}</a><span class="meter"><i style="width:${s.pressure}%"></i></span><b>${s.pressure}</b></div>`).join('')}
        ${(D.comingSoon || []).length ? `<h2 style="margin-top:32px">Most requested, not out yet</h2><p class="sub">Copies still on order or being processed, with holds already lining up.</p>
        ${D.comingSoon.map((s) => `<div class="press"><a href="#book-${esc(s.id)}">${esc(D.books[s.id]?.title)}</a><span class="sub" style="margin:0">${fmt(s.onOrder)} copies coming</span><b>${fmt(s.holds)}</b></div>`).join('')}
        <p class="sub" style="margin-top:6px">Number on the right is holds.</p>` : ''}
      </div>
    </section>
    <section><h2>Around the neighborhoods</h2><p class="sub">Books in the top five at two or more branches in the same part of the city.</p>${regionCards()}</section>`;
}

function regionCards() {
  return `<div class="regions">${D.regions.map((r) => `<div class="region"><h3>${esc(r.name)}</h3>
    <div class="chips">${r.branches.map((c) => `<a href="#branch-${esc(c)}">${esc(branch(c).name)}</a>`).join('')}</div>
    ${r.favorites.length ? r.favorites.map((f) => { const b = D.books[f.id]; return `<div class="fav">${cover(b)}<div><a href="#book-${esc(b.id)}">${esc(b.title)}</a><span>Top five at ${f.branches.map((c) => esc(branch(c).name)).join(', ')}</span></div></div>`; }).join('')
    : '<p class="empty">No shared favorite yet.</p>'}</div>`).join('')}</div>`;
}

function neighborhoods() {
  return `<section><h1>Neighborhoods</h1><p class="sub">All 26 Boston Public Library locations, grouped by part of the city. Pick a branch to see its own lists.</p>${regionCards()}</section>`;
}

function branchView(code) {
  const b = branch(code) || branch('central');
  const similar = D.regions.flatMap((r) => r.branches).filter((c) => c !== b.code)
    .map((c) => ({ c, v: sim(b.code, c) })).filter((x) => x.v != null).sort((x, y) => y.v - x.v).slice(0, 3);
  return `<section><div class="pick"><h1 style="margin:0">${esc(b.name)}</h1>${branchSelect('bsel', b.code)}</div>
    <p class="sub">${esc(D.regions.find((r) => r.id === b.region)?.name || '')}. Counts are copies whose home is this location.</p>
    <div class="kpis"><div><b>${fmt(b.copies)}</b><span>copies of tracked titles</span></div>
      <div><b>${b.copies ? Math.round((b.out / b.copies) * 100) : 0}%</b><span>checked out now</span></div>
      ${similar.length ? `<div><b>${esc(branch(similar[0].c).name)}</b><span>most similar reading (${similar[0].v} of 100)</span></div>` : ''}</div>
    <div class="cols" style="margin-top:20px"><div><h2>Most popular here</h2>${rows(b.popular)}</div>
      <div><h2>On the rise here</h2>${rows(b.rising)}
      ${similar.length ? `<h3 style="margin-top:28px">Reads most like</h3>${similar.map((x) => `<div class="press"><a href="#compare" data-cmp="${esc(b.code)}|${esc(x.c)}">${esc(branch(x.c).name)}</a><span class="meter"><i style="width:${x.v}%"></i></span><b>${x.v}</b></div>`).join('')}` : ''}</div></div></section>`;
}

function sim(a, b) { const [x, y] = a < b ? [a, b] : [b, a]; return D.similarity[x]?.[y] ?? null; }

let cmp = ['central', 'jamaica-plain'];
function compareView() {
  const [a, b] = cmp;
  const v = sim(a, b);
  const idsA = new Set(branch(a).popular.map((s) => s.id)), idsB = new Set(branch(b).popular.map((s) => s.id));
  const shared = [...idsA].filter((id) => idsB.has(id)).length;
  const col = (c, other) => `<div><h2>${esc(branch(c).name)}</h2>${rows(branch(c).popular)}</div>`;
  return `<section><h1>Compare two branches</h1>
    <div class="pick">${branchSelect('ca', a)}<span>and</span>${branchSelect('cb', b)}</div>
    <div class="sim"><b>${v ?? '–'}</b><span>Reading similarity out of 100, from how much their top 20 lists overlap, weighted toward the top. ${shared} of the top 10 titles appear at both; they are highlighted.</span></div>
    <div class="cols" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr))">${col(a)}${col(b)}</div></section>`;
}

function bookView(id) {
  const b = D.books[id];
  if (!b) return `<section><h1>Book not found</h1><p>This title isn't in the current rankings. <a href="#overview">Back to the overview</a>.</p></section>`;
  return `<div class="book"><div class="big">${cover(b)}</div><div>
    <h1>${esc(b.title)}</h1><p class="sub" style="font-size:17px">${esc(author(b.author))}${b.year ? ` · ${esc(b.year)}` : ''}</p>
    <div class="kpis"><div><b>${fmt(b.holds)}</b><span>${b.holds === 1 ? 'hold' : 'holds'}</span></div><div><b>${fmt(b.available)} of ${fmt(b.total)}</b><span>copies on the shelf</span></div>
    ${b.onOrder ? `<div><b>${fmt(b.onOrder)}</b><span>more copies on order</span></div>` : ''}
    <div><b>${fmt(b.borrows28)}</b><span>checkouts seen, last 28 days</span></div><div><b>${b.pressure}</b><span>availability pressure</span></div></div>
    <a class="btn" href="${esc(b.url)}" target="_blank" rel="noopener">Place a hold at BPL</a></div></div>
    <section style="padding-top:0"><h2>Last eight weeks</h2>
    <div class="legend"><span><i style="background:var(--coral)"></i>Holds</span><span><i style="background:var(--out)"></i>Copies checked out</span><span><i style="background:var(--shelf)"></i>On the shelf</span></div>
    <svg id="chart" role="img" aria-label="Holds and copies over time"></svg></section>
    <section><h2>Where the copies are</h2><table class="stack"><thead><tr><th>Location</th><th class="r">Copies</th><th class="r">On shelf</th><th class="r">Out</th><th class="r">Holdshelf</th><th class="r">On order</th></tr></thead><tbody>
    ${b.branches.map((x) => `<tr><td><a href="#branch-${esc(x.code)}">${esc(branch(x.code)?.name || x.code)}</a></td><td class="r">${x.total}</td><td class="r">${x.available}</td><td class="r">${x.out}</td><td class="r">${x.held}</td><td class="r">${x.onOrder || ''}</td></tr>`).join('')}
    </tbody></table></section>`;
}

function drawChart(b) {
  const svg = $('#chart');
  if (!svg || !b.history.length) return;
  const draw = () => {
    const W = svg.clientWidth, H = svg.clientHeight, P = { l: 36, r: 8, t: 8, b: 24 };
    const h = b.history, n = h.length;
    const max = Math.max(1, ...h.flatMap((r) => [r[1] || 0, r[2], r[3]]));
    const x = (i) => P.l + (n === 1 ? 0 : (i / (n - 1)) * (W - P.l - P.r));
    const y = (v) => P.t + (1 - v / max) * (H - P.t - P.b);
    const line = (k, color) => `<polyline fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" points="${h.map((r, i) => `${x(i).toFixed(1)},${y(r[k] || 0).toFixed(1)}`).join(' ')}"/>`;
    const ticks = [0, Math.round(max / 2), max].map((v) => `<text x="${P.l - 6}" y="${y(v) + 4}" text-anchor="end" font-size="12" fill="currentColor" opacity=".6">${v}</text><line x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}" stroke="currentColor" opacity=".1"/>`).join('');
    const dates = [0, n - 1].map((i) => `<text x="${x(i)}" y="${H - 6}" text-anchor="${i ? 'end' : 'start'}" font-size="12" fill="currentColor" opacity=".6">${esc(new Date(h[i][0] + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))}</text>`).join('');
    svg.innerHTML = ticks + dates + line(3, 'var(--shelf)') + line(2, 'var(--out)') + line(1, 'var(--coral)');
  };
  draw();
  const chartObserver = new ResizeObserver(draw);
  chartObserver.observe(svg);
}

function methodology() {
  return `<section class="prose"><h1>How popularity is measured</h1>
  <p>Borrowed in Boston reads Boston Public Library's public catalog a few times a day. For each tracked title it records the system-wide holds count and the status of every lending copy at each location: on the shelf, checked out, waiting on a holdshelf, or in transit. Nothing about any borrower is collected.</p>
  <h3>Counting checkouts</h3>
  <p>The catalog doesn't publish checkout counters, so checkouts are observed: whenever more copies of a title are checked out at a branch than at the previous scan, those copies were just borrowed. A copy returned and borrowed again between two scans is missed, so these counts are a floor, not a full tally. Scans less than a minute or more than three days apart are ignored. A day counts as covered when it falls between two usable scans.</p>
  <h3>Most popular</h3>
  <p>Borrowing score B = two-thirds of the checkouts seen in the latest 28 days plus one-third of those in the 28 days before. Each 28-day window needs at least 24 covered days, or it adds nothing.</p>
  <p>Branch score = ln(1 + B) + 0.25 × ln(1 + copies checked out now). The citywide score also adds 0.25 × ln(1 + holds). Editions of the same work are merged after scoring. Activity is credited to the branch a copy belongs to, not where it was picked up.</p>
  <h3>On the rise</h3>
  <p>Compares the latest 14 days with the 14 before (each needs 11 covered days). A title qualifies with at least 2 checkouts, more checkouts and a faster daily rate than before, or with at least 10 more holds than two weeks ago and a holds list up by a quarter or more. Order = momentum × proximity: momentum is ln(1 + 14 × gain in daily checkout rate), plus half of ln(1 + new holds); proximity is the title's popularity score divided by that score plus the score of the 10th most popular title. Titles already in Most popular are left out.</p>
  <h3>Availability pressure</h3>
  <p>Only copies that exist count here: on a shelf, checked out, on a holdshelf or in transit. Copies still on order or being processed are listed separately, and a title with none in circulation yet appears under Most requested, not out yet instead of the rankings.</p>
  <p>Up to 80 points for the share of copies not on a shelf, scaled down for titles with few copies, plus up to 20 for copies disappearing from shelves over the past week. It measures how hard a book is to find, not how much it is read.</p>
  <h3>Which books</h3>
  <p>Adult physical books only. The pool holds up to 360 titles, found through recent catalog additions, genre searches, the New York Times bestseller lists and a hand-kept watchlist. A candidate needs at least 5 holds to join. New titles are protected for 28 days; a title leaves after a month with fewer than 10 holds, fewer than 10 checkouts and no change on the shelves.</p>
  <h3>Neighborhoods and similarity</h3>
  <p>Neighborhood favorites are books in the top five at two or more of an area's branches. Branch similarity is rank-biased overlap of the two top 20 lists (p = 0.9), scaled 0 to 100.</p>
  <h3>Caveats</h3>
  <p>Scores are a ranking index, not counts of readers. Titles outside the pool aren't ranked. Data older than 72 hours is left out. ${D.provisional ? 'Until four weeks of scans exist, rankings are provisional: checkouts per covered day are scaled up to a 28-day window.' : ''}</p>
  <p>This is an independent project and is not affiliated with Boston Public Library.</p></section>`;
}

// ---------- router ----------
function render() {
  const h = location.hash.slice(1) || 'overview';
  let html, name = h;
  if (h.startsWith('branch-')) { html = branchView(h.slice(7)); name = 'branch'; }
  else if (h.startsWith('book-')) { html = bookView(h.slice(5)); name = 'book'; }
  else html = ({ overview, neighborhoods, compare: compareView, methodology }[h] || overview)();
  $('#view').innerHTML = html;
  setNav(name);
  if (name === 'book') drawChart(D.books[h.slice(5)]);
  if (name === 'compare') {
    const shared = new Set(branch(cmp[0]).popular.map((s) => s.id).filter((id) => branch(cmp[1]).popular.some((s) => s.id === id)));
    document.querySelectorAll('#view .row').forEach((r) => { const id = r.querySelector('a.t')?.getAttribute('href').slice(6); if (shared.has(id)) r.classList.add('shared'); });
  }
  window.scrollTo(0, 0);
}

document.addEventListener('change', (e) => {
  if (e.target.id === 'bsel') location.hash = `branch-${e.target.value}`;
  if (e.target.id === 'ca' || e.target.id === 'cb') { cmp = [$('#ca').value, $('#cb').value]; render(); }
});
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-cmp]');
  if (a) cmp = a.dataset.cmp.split('|');
});
window.addEventListener('hashchange', render);

fetch('data/rankings.json').then((r) => r.json()).then((data) => {
  D = data;
  const notes = [];
  if (D.sample) notes.push('Sample data: invented titles from a simulated catalog, shown until the scraper has collected real scans.');
  else if (D.provisional) notes.push(`Provisional rankings: ${D.historyDays} days of scans so far. Lists settle once four weeks of history exist.`);
  if (!D.sample && D.lastScanAt && Date.now() - D.lastScanAt > 72 * 3600000) notes.push('The last scan is more than three days old, so these lists may be out of date.');
  $('#notice').innerHTML = notes.map((n) => `<div class="note"><div class="wrap">${esc(n)}</div></div>`).join('');
  $('#stamp').textContent = D.sample ? 'Sample data.' : `Last scan ${ago(D.lastScanAt)}.`;
  render();
}).catch(() => { $('#view').innerHTML = '<p class="loading">The rankings file could not be loaded. Run <code>npm run sample</code> or <code>npm run update</code> first.</p>'; });
}
