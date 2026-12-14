// Plain-file storage, so the whole thing can run from a scheduled GitHub Action
// that commits the data back to the repo. No database needed.

import fs from 'node:fs';
import path from 'node:path';

export function createStore(root = process.env.DATA_DIR || path.resolve('data')) {
  const snapDir = path.join(root, 'snapshots');
  fs.mkdirSync(snapDir, { recursive: true });
  const poolFile = path.join(root, 'pool.json');
  const stateFile = path.join(root, 'state.json');

  const readJson = (f, fallback) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : fallback);
  const writeJson = (f, v) => { fs.writeFileSync(f + '.tmp', JSON.stringify(v, null, 1)); fs.renameSync(f + '.tmp', f); };

  return {
    root,
    readPool: () => readJson(poolFile, { titles: {}, admissions: [] }),
    writePool: (p) => writeJson(poolFile, p),
    readState: () => readJson(stateFile, { scans: {} }),
    writeState: (s) => writeJson(stateFile, s),

    // One JSON line per observation, one file per UTC day.
    appendSnapshots(rows) {
      const byDay = {};
      for (const r of rows) (byDay[new Date(r.t).toISOString().slice(0, 10)] ||= []).push(r);
      for (const [day, list] of Object.entries(byDay)) {
        fs.appendFileSync(path.join(snapDir, `${day}.jsonl`), list.map((r) => JSON.stringify(r)).join('\n') + '\n');
      }
    },

    readSnapshots(sinceMs = 0) {
      const out = [];
      const sinceDay = new Date(sinceMs).toISOString().slice(0, 10);
      for (const f of fs.readdirSync(snapDir).filter((f) => f.endsWith('.jsonl')).sort()) {
        if (f.slice(0, 10) < sinceDay) continue;
        for (const line of fs.readFileSync(path.join(snapDir, f), 'utf8').split('\n')) {
          if (!line) continue;
          const r = JSON.parse(line);
          if (r.t >= sinceMs) out.push(r);
        }
      }
      return out;
    },

    prune(beforeMs) {
      const cutoff = new Date(beforeMs).toISOString().slice(0, 10);
      for (const f of fs.readdirSync(snapDir)) if (f.endsWith('.jsonl') && f.slice(0, 10) < cutoff) fs.unlinkSync(path.join(snapDir, f));
    },
  };
}

// Compact form written to disk: branch counts as [total, available, out, held, transit].
export function toRow(t, snap) {
  const br = {};
  for (const [code, c] of Object.entries(snap.branches)) br[code] = [c.total, c.available, c.out, c.held, c.transit];
  return { t, id: snap.id, h: snap.holds, br };
}

export function fromRow(r) {
  const branches = {};
  for (const [code, [total, available, out, held, transit]] of Object.entries(r.br)) branches[code] = { total, available, out, held, transit };
  return { t: r.t, id: r.id, holds: r.h, branches };
}
