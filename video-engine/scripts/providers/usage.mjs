// Provider usage ledger: calls, cache hits and estimated cost per provider. Mock providers always cost 0.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export function createLedger(file) {
  const read = () => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { providers: {}, updatedAt: null });
  return {
    file,
    record({ provider, kind, cached = false, estimatedCostUSD = 0 }) {
      const db = read();
      const key = `${kind}:${provider}`;
      const row = db.providers[key] || { calls: 0, cacheHits: 0, estimatedCostUSD: 0 };
      if (cached) row.cacheHits += 1;
      else { row.calls += 1; row.estimatedCostUSD = +(row.estimatedCostUSD + estimatedCostUSD).toFixed(4); }
      db.providers[key] = row;
      db.updatedAt = new Date().toISOString();
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(db, null, 2));
    },
    summary: read,
  };
}
