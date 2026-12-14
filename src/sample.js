// Generates site/data/rankings.json from ~9 weeks of simulated scans, so the
// site can be previewed before the real scraper has collected anything.
//   npm run sample

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSimCatalog } from './sim.js';
import { createClient } from './catalog.js';
import { createStore } from './store.js';
import { discover } from './discover.js';
import { scan } from './scan.js';
import { buildSite } from './run.js';

export async function simulate({ days = 63, scansPerDay = 4, out, quiet = true, dir } = {}) {
  const sim = createSimCatalog();
  const client = createClient({ fetchImpl: sim.fetchImpl, delayMs: 0, pauseMs: 0 });
  const root = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'bib-sim-'));
  const store = createStore(root);
  const log = quiet ? () => {} : console.log;
  for (let d = 0; d < days; d++) {
    await discover({ client, store, now: sim.now, nytKey: null, log });
    for (let s = 0; s < scansPerDay; s++) {
      sim.advance(24 / scansPerDay);
      await scan({ client, store, now: sim.now, clock: () => sim.now, log });
    }
  }
  const r = buildSite({ store, now: sim.now, out: out || path.join(root, 'rankings.json'), log });
  return { r, sim, store };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = path.resolve('site/data/rankings.json');
  const { r } = await simulate({ out, quiet: false });
  const j = JSON.parse(fs.readFileSync(out, 'utf8'));
  j.sample = true;
  fs.writeFileSync(out, JSON.stringify(j));
  console.log(`Sample data written to ${out}: ${r.popular.length} popular, ${r.rising.length} rising.`);
}
