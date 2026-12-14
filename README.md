# Borrowed in Boston

What Boston is reading right now: the adult books Boston Public Library readers are borrowing and waiting for, across Central and all 25 branches. Inspired by [Borrowed in Brooklyn](https://borrowed-brooklyn.vercel.app/).

It's a static site plus a small scraper. A scheduled GitHub Action reads BPL's public catalog four times a day, saves what it saw to `data/`, rebuilds `site/data/rankings.json`, commits, and publishes `site/` to GitHub Pages. Everything runs on GitHub. No database, no server and no dependencies: Node 20+ only.

## How Boston differs from Brooklyn

Brooklyn's catalog publishes a lifetime checkout counter for every copy. BPL's catalog (BiblioCommons) doesn't. It shows hold counts and each copy's status at each location. So checkouts here are **observed**: when more copies of a title are checked out at a branch than at the last scan, those copies were just borrowed. It's a lower bound, which is why the scraper scans four times a day. The full method is on the site's Methodology page and in `src/score.js`.

## Set it up

1. **Check the catalog first.** The scraper was built and tested against a simulated copy of the BiblioCommons API (`src/sim.js`), because the real one couldn't be reached from where this was written. Run this once and read the output:

   ```
   npm run probe
   ```

   It searches the catalog, fetches one title's copies and tells you whether it found the holds count and matched every location to a branch. If not, it says what to change in `src/config.js` (`FIELD_PATHS.holds`, or a branch's `match` names).

2. **Try a real run locally.**

   ```
   npm run update     # discover titles, scan them, build rankings
   npm run serve      # http://localhost:4321
   ```

   The first runs give provisional lists built from copies out and holds. Borrowing counts fill in over the following days, and rankings settle after four weeks.

3. **Put it on GitHub.** Push this folder to a new repo on the `main` branch.

4. **Turn on Pages.** In the repo, open Settings, then Pages, and set Source to "GitHub Actions". Then open the Actions tab and run "Update rankings and deploy" by hand once, with "discover" ticked. The site appears at `https://<your-username>.github.io/<repo-name>/`, and every scheduled run updates it.

5. **Optional: bestseller seeds.** Add an `NYT_API_KEY` repository secret (free from developer.nytimes.com) so New York Times bestsellers are considered for the pool. You can also list titles in `data/watchlist.txt`.

## Commands

| Command | What it does |
| --- | --- |
| `npm run probe` | Check the live catalog's response shape |
| `npm run update` | Discovery (at most once a day), scan, score |
| `npm run discover` / `scan` / `score` | Each step on its own |
| `npm run sample` | Fill the site with 9 weeks of simulated data (invented titles) |
| `npm test` | Unit tests plus a full run against the simulated catalog |
| `npm run serve` | Local preview of `site/` |

## Files

- `src/config.js`: branches and neighborhoods, discovery searches, pool limits, scan pacing, scoring windows
- `src/catalog.js`: BiblioCommons client and parsing (copy status, branch matching, adult-book filter)
- `src/discover.js`: builds and trims the pool of up to 360 titles
- `src/scan.js`: reads copies and holds for every title in the pool
- `src/score.js`: Most popular, On the rise, availability pressure, neighborhood favorites, branch similarity
- `src/sim.js`: the simulated catalog used by tests and `npm run sample`
- `site/`: the website (plain HTML, CSS and JS; reads `data/rankings.json`)
- `data/`: pool, scan state and daily snapshot files, kept for 90 days

## Being a good citizen

Requests are paced (two at a time with a pause between each) and identify themselves with a user agent. Set yours in `src/config.js` to include a contact URL. Consider letting BPL know about the project. If the catalog starts refusing GitHub's servers, run the update from your own machine on a schedule instead (cron or launchd running `npm run update && git push`).

This project is independent of Boston Public Library and BiblioCommons. It reads only public catalog data and never anything about borrowers.
