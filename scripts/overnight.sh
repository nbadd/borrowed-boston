#!/usr/bin/env bash
# Run full updates back to back for a few hours, with a pause between runs so
# the library's catalog isn't hit continuously. Keeps the Mac awake while it runs.
#   ./scripts/overnight.sh          (4 hours)
#   ./scripts/overnight.sh 2        (2 hours)
cd "$(dirname "$0")/.."
HOURS=${1:-4}
END=$(( $(date +%s) + HOURS * 3600 ))
LOG=.status/overnight.txt
mkdir -p .status
echo "== overnight started $(date), until $(date -r $END) ==" | tee -a $LOG
# caffeinate keeps the Mac from sleeping for as long as this script runs.
caffeinate -i -w $$ &
n=0
while [ $(( $(date +%s) + 25 * 60 )) -lt $END ]; do
  n=$((n + 1))
  echo "-- run $n at $(date +%H:%M)" | tee -a $LOG
  ./scripts/ship.sh --update >/dev/null 2>&1
  grep -E "^(✓|X) main|update in|deploy in|generated|books with|HTTP [0-9]{3}  final" .status/last-ship.txt | tee -a $LOG
  cp .status/last-ship.txt ".status/run-$n.txt"
  [ $(( $(date +%s) + 35 * 60 )) -lt $END ] && sleep 600
done
echo "== overnight finished $(date) after $n runs ==" | tee -a $LOG
