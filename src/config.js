// Everything you might want to tune lives here.

export const LIBRARY = {
  id: 'bpl', // BiblioCommons library id (bpl.bibliocommons.com)
  name: 'Boston Public Library',
  gateway: 'https://gateway.bibliocommons.com/v2/libraries/bpl',
  recordUrl: (bibId) => `https://bpl.bibliocommons.com/v2/record/${bibId}`,
};

// All 26 BPL locations, grouped into neighborhoods. `match` holds lower-case
// fragments looked for in the branch name the catalog reports for each copy.
// Order matters: the first branch whose fragment matches wins, so more specific
// names (West Roxbury, Faneuil) come before broader ones (Roxbury, Brighton).
export const REGIONS = [
  { id: 'downtown', name: 'Downtown & the South End', branches: [
    { code: 'central', name: 'Central Library', match: ['bpl central', 'central library', 'copley'] },
    { code: 'chinatown', name: 'Chinatown', match: ['chinatown'] },
    { code: 'north-end', name: 'North End', match: ['north end'] },
    { code: 'west-end', name: 'West End', match: ['west end'] },
    { code: 'south-end', name: 'South End', match: ['south end'], closed: 'Closed since April 2021 after repeated flooding.' },
  ] },
  { id: 'harbor', name: 'Charlestown & East Boston', branches: [
    { code: 'charlestown', name: 'Charlestown', match: ['charlestown'] },
    { code: 'east-boston', name: 'East Boston', match: ['east boston'] },
  ] },
  { id: 'allston-brighton', name: 'Allston-Brighton', branches: [
    { code: 'faneuil', name: 'Faneuil', match: ['faneuil', 'oak square'] },
    { code: 'honan-allston', name: 'Honan-Allston', match: ['honan', 'allston'] },
    { code: 'brighton', name: 'Brighton', match: ['brighton'] },
  ] },
  { id: 'roxbury-jp', name: 'Roxbury & Jamaica Plain', branches: [
    { code: 'west-roxbury', name: 'West Roxbury', match: ['west roxbury'], region: 'southwest' },
    { code: 'roxbury', name: 'Roxbury', match: ['shaw roxbury', 'roxbury', 'dudley', 'nubian'] },
    { code: 'egleston', name: 'Egleston Square', match: ['egleston'] },
    { code: 'parker-hill', name: 'Parker Hill', match: ['parker hill'] },
    { code: 'grove-hall', name: 'Grove Hall', match: ['grove hall'] },
    { code: 'connolly', name: 'Connolly', match: ['connolly'] },
    { code: 'jamaica-plain', name: 'Jamaica Plain', match: ['jamaica plain'] },
  ] },
  { id: 'dorchester', name: 'Dorchester & South Boston', branches: [
    { code: 'adams-street', name: 'Adams Street', match: ['adams'] },
    { code: 'codman-square', name: 'Codman Square', match: ['codman'] },
    { code: 'fields-corner', name: 'Fields Corner', match: ['fields corner'] },
    { code: 'lower-mills', name: 'Lower Mills', match: ['lower mills'] },
    { code: 'uphams-corner', name: 'Uphams Corner', match: ['uphams'] },
    { code: 'south-boston', name: 'South Boston', match: ['south boston'] },
  ] },
  { id: 'southwest', name: 'Hyde Park, Mattapan & Roslindale', branches: [
    { code: 'hyde-park', name: 'Hyde Park', match: ['hyde park'] },
    { code: 'mattapan', name: 'Mattapan', match: ['mattapan'] },
    { code: 'roslindale', name: 'Roslindale', match: ['roslindale'] },
  ] },
];

// West Roxbury sits in the Roxbury list only so it is matched before "roxbury";
// it is displayed with the southwest neighborhoods.
export const BRANCHES = REGIONS.flatMap((r) => r.branches.map((b) => ({ ...b, region: b.region || r.id })));
export const BRANCH_BY_CODE = Object.fromEntries(BRANCHES.map((b) => [b.code, b]));
export const DISPLAY_REGIONS = REGIONS.map((r) => ({
  id: r.id, name: r.name,
  branches: BRANCHES.filter((b) => b.region === r.id).map((b) => b.code),
}));

export const DISCOVERY = {
  // Catalog searches that feed the candidate pool. Each runs with the adult
  // and book-format filters below.
  // Read in full on every run, before the sweep. BPL buys extra "Lucky Day"
  // copies of the titles it expects the most demand for, so this is the
  // library's own list of what's hot, including older titles still in demand.
  prioritySearches: [
    { query: 'callnumber:"LUCKY DAY"', searchType: 'bl', pages: 30 },
  ],
  // A wide daily sweep. Every search result already carries the holds count
  // and copy totals, so thousands of titles can be compared cheaply; only the
  // 360 with the most demand get the detailed branch-by-branch scans.
  // newly_acquired goes deep because its order is fine-grained; published_date
  // only knows the year (A to Z within it), so only its first pages, which hold
  // forthcoming titles, are read. The catalog returns 25 results a page.
  searches: [
    ...['fiction', 'novel', 'literary fiction', 'historical fiction', 'mystery', 'thriller', 'suspense',
      'detective', 'romance', 'romantasy', 'fantasy', 'science fiction', 'horror', 'humor', 'short stories',
      'graphic novels', 'poetry', 'nonfiction', 'memoir', 'biography', 'history', 'politics', 'current events',
      'true crime', 'science', 'health', 'psychology', 'self-help', 'business', 'cooking', 'travel', 'essays',
      'boston', 'massachusetts', 'race', 'religion', 'nature']
      .flatMap((query) => [
        { query, sort: 'newly_acquired', pages: 15 },
        { query, sort: 'published_date', pages: 3 },
      ]),
  ],
  // The sweep is spread over the day: each run continues where the last one
  // stopped and searches for at most this long, leaving time for a full scan
  // inside the 30-minute GitHub run. At ~30 requests a minute and four runs a
  // day, the whole sweep (~740 pages) completes about once a day.
  timeBudgetMs: 7 * 60 * 1000,
  filters: { f_FORMAT: 'BK', f_AUDIENCE: 'adult' },
  pageSize: 30,
  // NYT bestseller lists used as seeds when NYT_API_KEY is set.
  nytLists: ['hardcover-fiction', 'hardcover-nonfiction', 'trade-fiction-paperback', 'paperback-nonfiction'],
  backfillPerRun: 80, // titles per run whose cover, description and tags are looked up
  // A candidate joins the pool once holds plus copies checked out reach this.
  minDemandToAdmit: 8,
};

export const POOL = {
  cap: 500,
  perDay: 10,
  perWeek: 40,
  // Until the pool is full, fill it quickly; after that, turnover is slow so
  // rankings stay stable.
  bootstrapBelow: 500,
  bootstrapPerDay: 1000, // effectively no daily limit until the pool is full
  protectedDays: 28,
  relegation: {
    ratio: 2, // a candidate needs at least double the weakest tracked title's demand…
    minGain: 5, // …and at least 5 more
    minAgeHours: 6, // titles added in the last 6 hours can't be replaced yet
    maxPerRun: 60,
    cooldownDays: 3, // a replaced title can't come straight back
  },
  retire: { maxHolds: 10, maxLoans: 10, coveredDays: 24, quietDays: 30 },
};

export const SCAN = {
  maxTitlesPerRun: 520,
  timeBudgetMs: 22 * 60 * 1000, // ~500 titles at ~30 a minute
  // About 30 requests a minute. The catalog refused requests at roughly 45 a
  // minute sustained, so this leaves headroom.
  concurrency: 1,
  delayMs: 1500, // pause after each request
  rateLimitPauseMs: 90 * 1000, // wait this long after a refusal before one retry
  cooldownMs: 150 * 60 * 1000, // after a successful scan (runs are every 3 hours)
  failureBackoffMs: 3 * 60 * 60 * 1000,
  userAgent: 'BorrowedInBoston/1.0 (+https://github.com/nbadd/borrowed-boston)',
};

export const SCORE = {
  minGapMs: 60 * 1000,
  maxGapMs: 3 * 24 * 60 * 60 * 1000,
  popularWindowDays: 28,
  popularMinCovered: 24,
  risingWindowDays: 14,
  risingMinCovered: 11,
  topN: 10,
  risingN: 6,
  staleAfterMs: 72 * 60 * 60 * 1000,
  retentionDays: 90,
};

// Locations that hold copies but don't lend them in the usual way.
export const SKIP_LOCATIONS = /delivery desk|research|special collections|rare books/i;

// Where to find the holds count on a bib returned by the catalog. BiblioCommons
// calls it heldCopies ("161 holds on 178 copies"). The first
// path that holds a number wins. Run `npm run probe` to see the real fields.
export const FIELD_PATHS = {
  holds: ['heldCopies', 'availability.heldCopies', 'holds', 'holdsCount', 'availability.holds', 'availability.holdsCount', 'availability.totalHolds', 'circulation.holds', 'holdingsInformation.holds'],
};
