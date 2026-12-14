#!/usr/bin/env bash
# Test, commit, push, wait for GitHub to publish, and check the live site.
# Everything is also written to .status/last-ship.txt, so it can be read
# without screenshots.
#   ./scripts/ship.sh "What changed"
#   ./scripts/ship.sh --check        (no commit: just report on the latest run and the site)
#   ./scripts/ship.sh --update       (no commit: start a full scan run now, wait for it, report)
set -uo pipefail
cd "$(dirname "$0")/.."
REPO=nbadd/borrowed-boston
SITE=https://nbadd.github.io/borrowed-boston/
# Load Node from nvm (bash doesn't read ~/.zshrc). nvm isn't safe under set -u.
export NVM_DIR="$HOME/.nvm"
if ! command -v npm >/dev/null && [ -s "$NVM_DIR/nvm.sh" ]; then set +u; . "$NVM_DIR/nvm.sh" >/dev/null 2>&1; nvm use --silent default >/dev/null 2>&1 || nvm use --silent node >/dev/null 2>&1; set -u; fi
if ! command -v npm >/dev/null; then
  latest=$(ls -d "$NVM_DIR"/versions/node/*/bin 2>/dev/null | tail -1); [ -n "$latest" ] && export PATH="$latest:$PATH"
fi
mkdir -p .status
exec > >(tee .status/last-ship.txt) 2>&1
echo "== $(date) =="
echo "node: $(command -v node || echo 'not found') $(node --version 2>/dev/null)"

if [ "${1:-}" = "--update" ]; then
  gh workflow run update.yml -R $REPO && echo "Started a full update run (about 15-25 minutes)."
  sleep 12
elif [ "${1:-}" != "--check" ]; then
  # GitHub only runs workflows from .github/workflows; updates arrive in setup/.
  if [ -f setup/update.yml ]; then
    mkdir -p .github/workflows && mv setup/update.yml .github/workflows/update.yml && rmdir setup 2>/dev/null
    echo "Installed the updated workflow."
  fi
  echo "-- tests"
  if T=$(npm test --silent 2>&1); then
    echo "$T" | grep -E "(pass|fail) [0-9]+$" | head -2
  else
    echo "Tests failed: not shipping. Output:"; echo "$T" | tail -40; exit 1
  fi
  echo "-- git"
  git add -A
  if git diff --cached --quiet; then echo "Nothing new to commit."; else git commit -q -m "${1:-Update}" && echo "Committed."; fi
  git pull --rebase -q && git push -q && echo "Pushed $(git rev-parse --short HEAD)."
  sleep 8
fi

echo "-- latest run"
RUN=$(gh run list -R $REPO --limit 1 --json databaseId --jq '.[0].databaseId')
gh run watch "$RUN" -R $REPO --exit-status --interval 10 >/dev/null 2>&1
gh run view "$RUN" -R $REPO
if [ "$(gh run view "$RUN" -R $REPO --json conclusion --jq .conclusion)" != "success" ]; then
  echo "-- failure log"
  gh run view "$RUN" -R $REPO --log-failed | tail -60
fi

echo "-- live site"
curl -s -o /dev/null -w "HTTP %{http_code}  final: %{url_effective}\n" -L --max-time 20 "$SITE"
curl -sI --max-time 20 "$SITE" | grep -iE "^(HTTP|location)"
echo "-- data"
curl -s --max-time 20 "${SITE}data/rankings.json" | node -e '
let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const r=JSON.parse(s);const b=Object.values(r.books);
console.log(`generated ${new Date(r.generatedAt).toLocaleString()}, ${r.totals.titles} titles, #1: ${r.books[r.popular[0]?.id]?.title}`);
console.log(`checkouts seen in last 28 days: ${r.totals.borrows28}, history: ${r.historyDays} days${r.provisional ? " (provisional)" : ""}`);
console.log(`books with covers ${b.filter(x=>x.cover).length}/${b.length}, descriptions ${b.filter(x=>x.description).length}, tags ${b.filter(x=>(x.tags||[]).length).length}`);
}catch(e){console.log("could not read rankings.json from the live site")}})'
echo "-- last discovery"
curl -s --max-time 20 "https://raw.githubusercontent.com/$REPO/main/data/state.json?$(date +%s)" | node -e '
let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const d=JSON.parse(s).lastDiscovery||{};
console.log(`added ${d.admitted ?? "?"}, swapped ${d.relegated ?? 0}, refusals ${d.refusals ?? 0}, search ${d.sweepProgress ?? "?"}`);
(d.relegatedExamples||[]).slice(0,3).forEach(x=>console.log("  swap: "+x));
}catch(e){console.log("could not read state.json")}})'
echo "== done =="
