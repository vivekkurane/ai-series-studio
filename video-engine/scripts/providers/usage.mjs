// Provider usage ledger: calls, cache hits and estimated cost per provider. Mock providers always cost 0.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export function createLedger(file) {
  const read = () => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { providers: {}, updatedAt: null });
  return {
    file,
    record({ provider, kind, cached = false, estimatedCostUSD = 0, episode = null, failed = false }) {
      const db = read();
      const key = `${kind}:${provider}`;
      const row = db.providers[key] || { calls: 0, cacheHits: 0, estimatedCostUSD: 0 };
      if (cached) row.cacheHits += 1;
      else { row.calls += 1; row.estimatedCostUSD = +(row.estimatedCostUSD + estimatedCostUSD).toFixed(4); }
      db.providers[key] = row;
      const month = new Date().toISOString().slice(0, 7);
      db.months = db.months || {}; db.episodes = db.episodes || {};
      const m = db.months[month] || { calls: 0, failures: 0, estimatedCostUSD: 0 };
      if (!cached) { m.calls += 1; m.estimatedCostUSD = +(m.estimatedCostUSD + estimatedCostUSD).toFixed(4); }
      if (failed) m.failures += 1;
      db.months[month] = m;
      if (episode) { const e = db.episodes[episode] || { calls: 0, cacheHits: 0, estimatedCostUSD: 0 }; if (cached) e.cacheHits += 1; else { e.calls += 1; e.estimatedCostUSD = +(e.estimatedCostUSD + estimatedCostUSD).toFixed(4); } db.episodes[episode] = e; }
      db.updatedAt = new Date().toISOString();
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(db, null, 2));
    },
    summary: read,
    monthSpent(month = new Date().toISOString().slice(0, 7)) { return read().months?.[month]?.estimatedCostUSD || 0; },
  };
}
