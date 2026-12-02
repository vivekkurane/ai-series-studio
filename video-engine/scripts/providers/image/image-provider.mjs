// Image provider interface, cache and factory.
// A provider turns a prompt into a PNG. It must NOT retry on its own (no uncontrolled paid calls) and must be deterministic for the same request.
//
// Phase 1 contract (unchanged): render(req) writes req.outFile.
// Phase 2 additions are DEFAULTS on the base class, so existing providers keep working untouched:
//   generateImage(req), generateImageWithReference(req), checkAvailability(), estimateCost(req), getProviderInfo(), validateRequest(req)
import { createHash } from "node:crypto";
import { existsSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

export class ImageProvider {
  get name() { return "base"; }
  get model() { return this.name; }
  get isAI() { return true; }                 // false for procedural artwork and placeholders
  get isMock() { return false; }
  get isLocal() { return false; }
  get supportsReferences() { return false; }  // true only if generateImageWithReference really conditions on the reference
  get nativeSize() { return null; }           // { width, height } the model renders natively, when it differs from the request
  get estimatedCostUSD() { return 0; }        // per image, 0 for free providers
  get knownLimitations() { return []; }       // things every image from this provider has, reported with each result

  // req: { prompt, negativePrompt, width, height, seed, style, palette, label, outFile }  -> must write req.outFile (PNG)
  async render() { throw new Error(`${this.name}: render() not implemented`); }
  // req also has { referenceFiles: [path...] }. Default: the reference is ignored. generateImageWithReference() reports that.
  async renderWithReference(req) { return this.render(req); }

  async checkAvailability() { return { available: true, reason: "" }; }
  estimateCost() { return this.estimatedCostUSD; }
  getProviderInfo() {
    return { name: this.name, model: this.model, isAI: this.isAI, isMock: this.isMock, isLocal: this.isLocal, supportsReferences: this.supportsReferences, nativeSize: this.nativeSize, estimatedCostUSD: this.estimatedCostUSD };
  }
  validateRequest(req = {}) {
    const errors = [];
    if (!Number.isInteger(req.width) || req.width <= 0 || !Number.isInteger(req.height) || req.height <= 0) errors.push("width and height must be positive whole numbers");
    if (this.isAI && !(req.prompt || "").trim()) errors.push("an AI provider needs a prompt");
    if (!req.outFile) errors.push("outFile is required");
    return { valid: errors.length === 0, errors };
  }

  // Render and describe the result. Never throws for a provider failure: the result says status "failed" and why.
  async generateImage(req) { return this.#run(req, false); }
  async generateImageWithReference(req) { return this.#run(req, true); }

  async #run(req, withReference) {
    const started = new Date().toISOString();
    const v = this.validateRequest(req);
    const base = { provider: this.name, model: this.model, isAI: this.isAI, isMock: this.isMock, file: req.outFile, generatedAt: started,
      settings: { width: req.width, height: req.height, seed: req.seed ?? 0, style: req.style || "", steps: req.steps, nativeSize: this.nativeSize },
      referenceAssetIds: req.referenceAssetIds || [], estimatedCostUSD: this.estimateCost(req), limitations: [...this.knownLimitations] };
    if (!v.valid) return { ...base, ok: false, status: "failed", error: v.errors.join("; ") };
    const refs = (req.referenceFiles || []).filter(Boolean);
    try {
      if (withReference && refs.length) {
        if (this.supportsReferences) await this.renderWithReference(req);
        else { base.limitations.push(`${this.name} cannot condition on reference images; the character is described in the prompt only, so consistency is not guaranteed`); await this.render(req); }
      } else await this.render(req);
      const meta = await sharp(req.outFile).metadata();
      return { ...base, ok: true, status: "success", width: meta.width, height: meta.height };
    } catch (e) {
      return { ...base, ok: false, status: "failed", error: String(e.message || e).slice(0, 300), retryable: !!e.retryable };
    }
  }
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
  const meta = { kind: "image", provider: provider.name, model: provider.model, ai: provider.isAI, mock: provider.isMock, hash, file, prompt: req.prompt || "", cached, estimatedCostUSD: cached ? 0 : provider.estimatedCostUSD, createdAt: new Date().toISOString() };
  ledger?.record({ provider: provider.name, kind: "image", cached, estimatedCostUSD: meta.estimatedCostUSD });
  writeFileSync(file + ".json", JSON.stringify(meta, null, 2));
  return meta;
}

// Built in: mock (placeholder), local (procedural artwork, not AI), local-sd (your own Stable Diffusion server), cloud (hosted, off until configured).
// A paid provider must be added deliberately as its own file and approved before use.
export async function getImageProvider(name = "mock", options = {}) {
  if (name === "mock") return new (await import("./mock-provider.mjs")).MockImageProvider();
  if (name === "local") return new (await import("./local-provider.mjs")).LocalImageProvider();
  if (name === "local-sd") return new (await import("./local-sd-provider.mjs")).LocalSdProvider(options);
  if (name === "cloud") return new (await import("./cloud-provider.mjs")).CloudImageProvider(options);
  throw new Error(`unknown image provider "${name}". Built in: mock, local, local-sd, cloud. A paid provider needs its own provider file and your approval.`);
}
