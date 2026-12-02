// Hybrid provider selection. Order of preference, always:
//   1. a local Stable Diffusion server, if it answers, the hardware can run it and the requested model is installed
//   2. a free or low-cost cloud provider, only if it is switched on and inside the budget limits
//   3. the mock provider, only if allowMock is true (and its images are always labelled as mock)
//   4. otherwise nothing: the caller uses a clearly labelled procedural fallback. Nothing ever pretends to be AI.
import { getImageProvider } from "./image-provider.mjs";
import { detectHardware, localSuitability } from "../../hardware.mjs";

export const DEFAULTS = {
  enabled: false, style: "auto", allowMock: false, requireRealImages: false,
  providerOrder: ["local-sd", "cloud"], maxConcurrent: 1, maxRetries: 0,
  local: { enabled: false, baseUrl: "http://127.0.0.1:7860", model: "", steps: 25, forceLocal: false },
  cloud: { enabled: false, provider: "pollinations", model: "", monthlyBudgetUSD: 0, maxCostPerImageUSD: 0, costPerImageUSD: undefined },
  animation: { particles: true, parallax: true },
  characters: { generateReferences: true, views: ["front", "three-quarter"], expressions: ["happy"] },
};
export const withDefaults = (c = {}) => ({ ...DEFAULTS, ...c, local: { ...DEFAULTS.local, ...c.local }, cloud: { ...DEFAULTS.cloud, ...c.cloud }, animation: { ...DEFAULTS.animation, ...c.animation }, characters: { ...DEFAULTS.characters, ...c.characters } });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function limiter(max) {
  let active = 0; const queue = [];
  const next = () => { if (active >= max || !queue.length) return; active++; const { fn, resolve, reject } = queue.shift(); fn().then(resolve, reject).finally(() => { active--; next(); }); };
  return (fn) => new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); next(); });
}

export function createProviderManager({ config, hardware = null, ledger = null, fetchImpl, factory = getImageProvider } = {}) {
  const cfg = withDefaults(config);
  const hw = hardware || detectHardware();
  const run = limiter(Math.max(1, cfg.maxConcurrent));
  const cache = new Map();

  async function build(id) {
    if (cache.has(id)) return cache.get(id);
    let p = null;
    if (id === "local-sd") p = await factory("local-sd", { ...cfg.local, ...(fetchImpl ? { fetchImpl } : {}) });
    else if (id === "cloud") p = await factory("cloud", { ...cfg.cloud, ...(fetchImpl ? { fetchImpl } : {}) });
    else if (id === "mock") p = await factory("mock");
    else throw new Error(`unknown provider "${id}" in providerOrder`);
    cache.set(id, p); return p;
  }

  // Can this provider be used right now, and if not, exactly why not?
  async function evaluate(id) {
    const provider = await build(id), info = provider.getProviderInfo();
    const base = { id, provider, info };
    if (id === "mock") return { ...base, available: cfg.allowMock, reason: cfg.allowMock ? "" : "mock images are off (visualGeneration.allowMock is false)" };
    if (id === "local-sd") {
      if (!cfg.local.enabled) return { ...base, available: false, reason: "local generation is off (visualGeneration.local.enabled is false)" };
      const suit = localSuitability(hw);
      if (!suit.suitable && !cfg.local.forceLocal) return { ...base, available: false, reason: `${suit.summary} (set local.forceLocal to try anyway)` };
      const a = await provider.checkAvailability();
      return { ...base, available: a.available, reason: a.reason, hardware: suit.summary };
    }
    if (id === "cloud") {
      const a = await provider.checkAvailability();
      return { ...base, available: a.available, reason: a.reason };
    }
    return { ...base, available: false, reason: "unknown provider" };
  }

  // Spending guard. Free providers (estimate 0) pass; anything that could cost money needs an explicit budget in config.
  function costAllowed(provider, req) {
    const est = provider.estimateCost(req);
    if (!est) return { ok: true, estimate: 0 };
    const per = cfg.cloud.maxCostPerImageUSD || 0, month = cfg.cloud.monthlyBudgetUSD || 0, spent = ledger?.monthSpent?.() || 0;
    if (est > per) return { ok: false, estimate: est, reason: `estimated $${est.toFixed(3)} per image is above the approved limit of $${per.toFixed(3)} (cloud.maxCostPerImageUSD)` };
    if (spent + est > month) return { ok: false, estimate: est, reason: `this month's spend ($${spent.toFixed(2)}) plus $${est.toFixed(3)} would pass the approved monthly budget of $${month.toFixed(2)}` };
    return { ok: true, estimate: est };
  }

  return {
    config: cfg, hardware: hw,
    async status() {
      const ids = [...new Set([...cfg.providerOrder, ...(cfg.allowMock ? ["mock"] : [])])];
      return Promise.all(ids.map(async (id) => { const e = await evaluate(id); return { id, available: e.available, reason: e.reason, hardware: e.hardware, info: e.info }; }));
    },
    // Pick one provider for a request. Returns { provider: null, fallback: "procedural" } when none is usable.
    async select({ needReference = false, req = null } = {}) {
      const order = [...cfg.providerOrder, ...(cfg.allowMock ? ["mock"] : [])];
      const skipped = []; let chosen = null;
      for (const id of [...new Set(order)]) {
        const e = await evaluate(id);
        if (!e.available) { skipped.push({ id, reason: e.reason }); continue; }
        if (req) { const c = costAllowed(e.provider, req); if (!c.ok) { skipped.push({ id, reason: c.reason }); continue; } }
        if (needReference && !e.provider.supportsReferences) { if (!chosen) chosen = { e, limited: true }; skipped.push({ id, reason: "usable, but cannot use reference images" }); continue; }
        chosen = { e, limited: false }; break;
      }
      if (!chosen) return { provider: null, id: null, fallback: "procedural", reason: "no image provider is available", skipped };
      return { provider: chosen.e.provider, id: chosen.e.id, fallback: null, referenceLimited: chosen.limited, reason: `using ${chosen.e.id}`, skipped: skipped.filter((s) => s.id !== chosen.e.id) };
    },
    // One generation with the concurrency limit and a hard retry limit. Never throws: the result says success or failed.
    generate(provider, req, { withReference = false, episode = null } = {}) {
      return run(async () => {
        const attempts = 1 + Math.min(Math.max(cfg.maxRetries, 0), 2);
        let result;
        for (let i = 1; i <= attempts; i++) {
          const c = costAllowed(provider, req);
          if (!c.ok) return { ok: false, status: "failed", provider: provider.name, model: provider.model, error: `blocked: ${c.reason}`, estimatedCostUSD: 0, blocked: true, attempts: i - 1, referenceAssetIds: req.referenceAssetIds || [], limitations: [] };
          result = await (withReference ? provider.generateImageWithReference(req) : provider.generateImage(req));
          ledger?.record({ provider: provider.name, kind: "image", cached: false, estimatedCostUSD: result.ok ? result.estimatedCostUSD : 0, episode, failed: !result.ok });
          if (result.ok || !result.retryable || i === attempts) return { ...result, attempts: i };
          await sleep(1500 * i);
        }
        return result;
      });
    },
  };
}
