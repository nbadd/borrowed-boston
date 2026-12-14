#!/usr/bin/env bash
# Ship any pending changes, then run full updates back to back for a few hours,
# pausing 10 minutes between runs. Keeps the Mac awake while it runs.
#   ./scripts/overnight.sh          (4 hours)
#   ./scripts/overnight.sh 2        (2 hours)
cd "$(dirname "$0")/.."
HOURS=${1:-4}
END=$(( $(date +%s) + HOURS * 3600 ))
LOG=.status/overnight.txt
mkdir -p .status
echo "== overnight started $(date), until $(date -r $END) ==" | tee -a $LOG
caffeinate -i -w $$ &

if [ -n "$(git status --porcelain)" ]; then
  echo "-- shipping pending changes" | tee -a $LOG
  if ! ./scripts/ship.sh "Cap 500 and relegation" >/dev/null 2>&1; then
    echo "Shipping failed; see .status/last-ship.txt. Stopping." | tee -a $LOG
    cp .status/last-ship.txt .status/ship-failed.txt; exit 1
  fi
  grep -E "pass|Pushed|deploy in" .status/last-ship.txt | tee -a $LOG
  sleep 60
fi

n=0
while [ $(( $(date +%s) + 30 * 60 )) -lt $END ]; do
  n=$((n + 1))
  echo "-- run $n at $(date +%H:%M)" | tee -a $LOG
  ./scripts/ship.sh --update >/dev/null 2>&1
  grep -E "^(✓|X) main|update in|deploy in|generated|checkouts seen|books with|added .*swapped|swap:|HTTP [0-9]{3}  final" .status/last-ship.txt | tee -a $LOG
  cp .status/last-ship.txt ".status/run-$n.txt"
  [ $(( $(date +%s) + 40 * 60 )) -lt $END ] && sleep 600
done
echo "== overnight finished $(date) after $n runs ==" | tee -a $LOG
