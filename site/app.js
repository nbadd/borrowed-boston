{
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
let D = null;

function author(a) {
  const s = String(a || '').replace(/[,.]\s*\d{4}-?(\d{4})?\.?$/, '');
  const [last, first] = s.split(/,\s*/);
  return first ? `${first.replace(/\.$/, '')} ${last}` : s;
}
function title(id) {
  const b = D.books[id];
  return b ? `<a href="#book-${esc(b.id)}">${esc(b.title)}</a>` : '';
}
// Cover from the library's catalog, then Open Library by ISBN, then a blank box.
// The catalog's image service sends a 1-pixel image when it has no cover.
function cover(b, cls = 'thumb') {
  if (!b) return '';
  const ol = b.isbn ? `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(b.isbn)}-M.jpg?default=false` : '';
  const src = b.cover || ol;
  if (!src) return `<span class="${cls} none"></span>`;
  return `<img class="${cls}" src="${esc(src)}" data-alt="${esc(src === ol ? '' : ol)}" alt="" loading="lazy" onload="coverCheck(this)" onerror="coverFail(this)">`;
}
window.coverFail = (img) => {
  const alt = img.dataset.alt;
  if (alt) { img.dataset.alt = ''; img.src = alt; } else img.replaceWith(Object.assign(document.createElement('span'), { className: img.className + ' none' }));
};
window.coverCheck = (img) => { if (img.naturalWidth < 10) window.coverFail(img); };
const tags = (b) => (b?.tags || []).length ? `<br><span class="tags">${b.tags.map(esc).join(' &middot; ')}</span>` : '';
const branchLink = (code) => `<a href="#branch-${esc(code)}">${esc(branchName(code))}</a>`;
function ago(ms) {
  if (!ms) return 'never';
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 60) return `${m} minutes ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} hours ago` : `${Math.round(h / 24)} days ago`;
}
const branchName = (code) => D.branchNames[code] || code;

function home() {
  const t = D.totals;
  const outPct = t.copies ? Math.round((t.out / t.copies) * 100) : 0;
  const popular = D.popular.length ? `<table>
    <tr><th class="n">#</th><th></th><th>Title</th><th class="hide-sm">Author</th><th class="n">On shelf</th><th class="n">Holds</th></tr>
    ${D.popular.map((s, i) => `<tr><td class="n">${i + 1}</td><td class="c">${cover(D.books[s.id])}</td><td>${title(s.id)}${tags(D.books[s.id])}</td><td class="hide-sm">${esc(author(D.books[s.id]?.author))}</td>
      <td class="n">${fmt(s.available)} of ${fmt(s.total)}</td><td class="n">${fmt(s.holds)}</td></tr>`).join('')}
    </table>` : '<p>Nothing to rank yet.</p>';
  const soon = (D.comingSoon || []).length ? `<h2>Most requested, not out yet</h2>
    <p class="small">Copies are still on order or being processed, and holds are already lining up.</p>
    <table><tr><th></th><th>Title</th><th class="hide-sm">Author</th><th class="n">Holds</th><th class="n">Copies coming</th></tr>
    ${D.comingSoon.map((s) => `<tr><td class="c">${cover(D.books[s.id])}</td><td>${title(s.id)}${tags(D.books[s.id])}</td><td class="hide-sm">${esc(author(D.books[s.id]?.author))}</td><td class="n">${fmt(s.holds)}</td><td class="n">${fmt(s.onOrder)}</td></tr>`).join('')}
    </table>` : '';
  return `<p>Tracking <b>${fmt(t.titles)}</b> titles. <b>${outPct}%</b> of their ${fmt(t.copies)} copies are checked out${t.onOrder ? `, ${fmt(t.onOrder)} more copies are on order` : ''}, and <b>${fmt(t.holds)}</b> holds are waiting.</p>
    <h2>Most popular</h2>
    <p class="small">Ranked by checkouts seen over the last eight weeks, with copies out now and the holds list adding a little. Click a title to see where its copies are.</p>
    ${popular}${soon}`;
}

function neighborhoods() {
  return `<h2>Neighborhoods</h2>
    <p class="small">Books in the top five at two or more branches in the same part of the city.</p>
    ${D.regions.map((r) => `<h3>${esc(r.name)}</h3>
      <p class="small">${r.branches.map(branchLink).join(', ')}</p>
      ${r.favorites.length ? `<ul class="favs">${r.favorites.map((f) => `<li>${cover(D.books[f.id], 'mini')} ${title(f.id)} by ${esc(author(D.books[f.id]?.author))}: top five at ${f.branches.map(branchLink).join(', ')}</li>`).join('')}</ul>`
        : '<p class="small"><i>No shared favorite yet.</i></p>'}`).join('')}`;
}

function book(id) {
  const b = D.books[id];
  if (!b) return '<p>This book isn\'t in the current rankings. <a href="#home">Back to home</a>.</p>';
  return `<p class="small"><a href="#home" onclick="if (history.length > 1) { history.back(); return false; }">&laquo; Back</a></p>
    <div class="book">${cover(b, 'big')}<div>
    <h2>${esc(b.title)}</h2>
    <p>by ${esc(author(b.author))}${b.year ? `, ${esc(b.year)}` : ''}</p>
    ${(b.tags || []).length ? `<p class="tags">${b.tags.map(esc).join(' &middot; ')}</p>` : ''}
    <p><b>${fmt(b.holds)}</b> holds. <b>${fmt(b.available)}</b> of ${fmt(b.total)} copies on the shelf${b.onOrder ? `, ${fmt(b.onOrder)} more on order` : ''}.${b.borrows28 ? ` ${fmt(b.borrows28)} checkouts seen in the last 28 days.` : ''}</p>
    <p><a href="${esc(b.url)}" rel="noopener">Place a hold at Boston Public Library</a></p>
    </div></div>
    ${b.description ? `<h3>About the book</h3><p>${esc(b.description)}</p><p class="small">Description from the publisher, via the library catalog.</p>` : ''}
    <h3>Where the copies are</h3>
    <table><tr><th>Branch</th><th class="n">Copies</th><th class="n">On shelf</th><th class="n">Out</th><th class="n hide-sm">Holdshelf</th><th class="n hide-sm">On order</th></tr>
    ${b.branches.map((x) => `<tr><td>${branchLink(x.code)}</td><td class="n">${x.total}</td><td class="n">${x.available}</td><td class="n">${x.out}</td><td class="n hide-sm">${x.held}</td><td class="n hide-sm">${x.onOrder || ''}</td></tr>`).join('')}
    </table>`;
}

function branch(code) {
  const b = D.branches?.[code];
  if (!b) return '<p>Unknown branch. <a href="#neighborhoods">See all neighborhoods</a>.</p>';
  const region = D.regions.find((r) => r.branches.includes(code));
  const options = D.regions.map((r) => `<optgroup label="${esc(r.name)}">${r.branches.map((c) =>
    `<option value="${esc(c)}"${c === code ? ' selected' : ''}>${esc(branchName(c))}</option>`).join('')}</optgroup>`).join('');
  return `<p class="small"><a href="#home" onclick="if (history.length > 1) { history.back(); return false; }">&laquo; Back</a></p>
    <h2>${esc(b.name)}</h2>
    <p class="small">${region ? `${esc(region.name)}. ` : ''}Other branch: <select id="bsel" aria-label="Choose a branch">${options}</select></p>
    <p>${fmt(b.copies)} copies of tracked books belong to this branch, and ${b.copies ? Math.round((b.out / b.copies) * 100) : 0}% are checked out.</p>
    <h3>Most popular here</h3>
    ${b.popular.length ? `<table><tr><th class="n">#</th><th></th><th>Title</th><th class="hide-sm">Author</th><th class="n">On shelf here</th></tr>
    ${b.popular.map((s, i) => `<tr><td class="n">${i + 1}</td><td class="c">${cover(D.books[s.id])}</td><td>${title(s.id)}${tags(D.books[s.id])}</td><td class="hide-sm">${esc(author(D.books[s.id]?.author))}</td><td class="n">${fmt(s.available)} of ${fmt(s.total)}</td></tr>`).join('')}
    </table>` : '<p>Nothing to rank yet.</p>'}
    <p class="small">Counts only copies that belong to this branch.</p>`;
}

function methodology() {
  return `<h2>How it works</h2>
  <p>The site reads Boston Public Library's public catalog four times a day. For each tracked title it records the holds count and the status of every lending copy at each location: on the shelf, checked out, on a holdshelf, in transit, or still on order. Nothing about any borrower is collected.</p>
  <h3>Counting checkouts</h3>
  <p>The catalog doesn't publish checkout counts, so checkouts are observed: when more copies of a title are checked out at a branch than at the previous scan, those copies were just borrowed. A copy returned and borrowed again between two scans is missed, so these counts are a floor. Scans less than a minute or more than three days apart are ignored, and a day counts as covered when it falls between two usable scans.</p>
  <h3>Most popular</h3>
  <p>Borrowing score B = two-thirds of the checkouts seen in the latest 28 days plus one-third of those in the 28 days before. Each 28-day window needs at least 24 covered days, or it adds nothing.</p>
  <p>Score = ln(1 + B) + 0.25 &times; ln(1 + copies checked out now) + 0.25 &times; ln(1 + holds). A book needs at least one copy in circulation to be ranked. Editions of the same work are merged.</p>
  <h3>Most requested, not out yet</h3>
  <p>Titles with no copies in circulation yet, only copies on order or being processed, sorted by holds.</p>
  <h3>Neighborhoods</h3>
  <p>Each branch gets its own ranking: ln(1 + B) + 0.25 &times; ln(1 + copies out now), counting only copies that belong to that branch. A neighborhood favorite is a book in the top five at two or more of the area's branches.</p>
  <h3>Which books</h3>
  <p>Adult physical books only. Every day the site searches the catalog across dozens of genres and subjects, sees a few thousand recent titles, and keeps up to 360 with the most holds (at least 5 to join). A title leaves after a month with fewer than 10 holds, fewer than 10 checkouts and no change on the shelves. Copies at other libraries in the network, such as Malden and Chelsea, aren't counted.</p>
  <h3>Caveats</h3>
  <p>Scores are a ranking, not a count of readers. Books outside the 360 aren't ranked. ${D.provisional ? 'Until four weeks of scans exist, rankings are provisional: checkouts per covered day are scaled up to a 28-day window, and early lists lean on copies out and holds.' : ''}</p>`;
}

function render() {
  const h = location.hash.slice(1);
  $('#view').innerHTML = h.startsWith('book-') ? book(h.slice(5))
    : h.startsWith('branch-') ? branch(h.slice(7))
    : (h === 'neighborhoods' ? neighborhoods : h === 'methodology' ? methodology : home)();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', render);
document.addEventListener('change', (e) => { if (e.target.id === 'bsel') location.hash = `branch-${e.target.value}`; });

fetch('data/rankings.json').then((r) => r.json()).then((data) => {
  D = data;
  D.branchNames ||= Object.fromEntries(Object.entries(D.branches || {}).map(([c, b]) => [c, b.name]));
  const notes = [];
  if (D.sample) notes.push('Sample data: invented titles from a simulated catalog.');
  else if (D.provisional) notes.push(D.historyDays >= 2 ? `Early rankings: ${D.historyDays} days of scans so far. Lists settle once four weeks of history exist.` : 'Early rankings: scanning started this week, so lists lean on copies out and holds until checkouts build up.');
  if (!D.sample && D.lastScanAt && Date.now() - D.lastScanAt > 72 * 3600000) notes.push('The last scan is more than three days old, so these lists may be out of date.');
  $('#notice').innerHTML = notes.map((n) => `<p class="note">${esc(n)}</p>`).join('');
  $('#stamp').textContent = D.sample ? '' : `Last updated ${ago(D.lastScanAt)}.`;
  render();
}).catch(() => { $('#view').innerHTML = '<p>The rankings could not be loaded.</p>'; });
}
