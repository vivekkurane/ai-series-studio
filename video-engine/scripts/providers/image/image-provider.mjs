// Image provider interface, cache and factory.
// A provider turns a prompt into a PNG. It must NOT retry on its own (no uncontrolled paid calls) and must be deterministic for the same request.
import { createHash } from "node:crypto";
import { existsSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export class ImageProvider {
  get name() { return "base"; }
  get estimatedCostUSD() { return 0; }       // per image, 0 for free providers
  // req: { prompt, negativePrompt, width, height, seed, style, palette, label, outFile }  -> must write req.outFile (PNG)
  async render() { throw new Error(`${this.name}: render() not implemented`); }
}

export function cacheKey(providerName, req) {
  const basis = JSON.stringify({ p: providerName, prompt: req.prompt || "", neg: req.negativePrompt || "", w: req.width, h: req.height, seed: req.seed ?? 0, style: req.style || "" });
  return createHash("sha1").update(basis).digest("hex").slice(0, 12);
}

// Generate once, reuse forever: an asset is regenerated only when the request changes or force is set.
export async function generateImage(provider, req, { assetsDir, force = false, ledger = null } = {}) {
  mkdirSync(assetsDir, { recursive: true });
  const hash = cacheKey(provider.name, req);
  const file = join(assetsDir, `${req.sceneId || "asset"}-${hash}.png`);
  const cached = existsSync(file) && !force;
  if (!cached) await provider.render({ ...req, outFile: file });
  if (!existsSync(file)) throw new Error(`${provider.name} did not produce ${file}`);
  const meta = { kind: "image", provider: provider.name, hash, file, prompt: req.prompt || "", cached, estimatedCostUSD: cached ? 0 : provider.estimatedCostUSD, createdAt: new Date().toISOString() };
  ledger?.record({ provider: provider.name, kind: "image", cached, estimatedCostUSD: meta.estimatedCostUSD });
  writeFileSync(file + ".json", JSON.stringify(meta, null, 2));
  return meta;
}

// Only free providers are built in. A paid provider must be added deliberately (and approved) as its own file.
export async function getImageProvider(name = "mock") {
  if (name === "mock") return new (await import("./mock-provider.mjs")).MockImageProvider();
  if (name === "local") return new (await import("./local-provider.mjs")).LocalImageProvider();
  throw new Error(`unknown image provider "${name}". Built in: mock, local. A paid provider needs its own provider file and your approval.`);
}
