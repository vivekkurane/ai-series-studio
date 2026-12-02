// Cloud image provider: free or low-cost hosted generation. OFF until config.visualGeneration.cloud.enabled is true.
// Using it sends your PROMPTS to a third-party service, so it is never switched on silently.
// No API key is stored in source: tokens are read from environment variables (put them in .env, which is not committed).
// A paid service is NOT built in. To add one, create its adapter here with a real costPerImageUSD and raise the budget limits in config.
import { writeFileSync } from "node:fs";
import sharp from "sharp";
import { ImageProvider } from "./image-provider.mjs";

const clip = (s, n) => String(s || "").slice(0, n);
// A URL cannot carry a long prompt. Cutting only the end would drop the style direction that the prompt builder puts last,
// so a long prompt keeps its beginning (the scene) and its end (the style), and the middle is shortened.
export const compactPrompt = (s, n = 700) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length <= n ? t : `${t.slice(0, Math.round(n * 0.6))} ... ${t.slice(-Math.round(n * 0.38))}`; };
// Hosted free services are slow and fragile at full size, so ask for a smaller picture with the same shape; it is upscaled to 1080x1920 afterwards.
export const cappedSize = (w, h, maxSide = 1280) => { const k = Math.min(1, maxSide / Math.max(w, h)); return { width: Math.round((w * k) / 8) * 8, height: Math.round((h * k) / 8) * 8 }; };

export const ADAPTERS = {
  // Free, no key. Prompts go in the URL, so they are shortened.
  pollinations: {
    label: "Pollinations (free, no key)", defaultModel: "flux", costPerImageUSD: 0, tokenEnv: null, supportsNegative: false,
    limitations: ["the free Pollinations service stamps its own logo on images (checked on a real image), so check the licence and the picture before publishing", "the service ignores the negative prompt", "the picture it returns is smaller than the video frame (about 576x1024) and is upscaled"],
    request: (req, o) => { const { width, height } = cappedSize(req.width, req.height); return { url: `https://image.pollinations.ai/prompt/${encodeURIComponent(compactPrompt(req.prompt, 700))}?width=${width}&height=${height}&seed=${req.seed ?? 0}&model=${encodeURIComponent(o.model)}&nologo=true&enhance=false`, init: {} }; },
  },
  // Free tier with a (free) account token. The tier is rate limited and may bill beyond it, so check your own plan.
  huggingface: {
    label: "Hugging Face Inference (free tier, needs HF_TOKEN)", defaultModel: "black-forest-labs/FLUX.1-schnell", costPerImageUSD: 0, tokenEnv: "HF_TOKEN", supportsNegative: true,
    request: (req, o, env) => ({ url: `https://api-inference.huggingface.co/models/${o.model}`, init: { method: "POST", headers: { Authorization: `Bearer ${env.HF_TOKEN}`, "content-type": "application/json", accept: "image/png" },
      body: JSON.stringify({ inputs: clip(req.prompt, 1500), parameters: { negative_prompt: clip(req.negativePrompt, 500), width: req.width, height: req.height, seed: req.seed ?? 0 } }) } }),
  },
};

export class CloudImageProvider extends ImageProvider {
  constructor(opts = {}) {
    super();
    const adapter = ADAPTERS[opts.provider || "pollinations"];
    if (!adapter) throw new Error(`unknown cloud adapter "${opts.provider}". Built in: ${Object.keys(ADAPTERS).join(", ")}`);
    this.adapterName = opts.provider || "pollinations";
    this.adapter = adapter;
    this.o = { enabled: false, model: opts.model || adapter.defaultModel, timeoutMs: 180000, costPerImageUSD: undefined, fetchImpl: globalThis.fetch, env: process.env, ...opts };
    this.o.model = opts.model || adapter.defaultModel;
  }
  get name() { return "cloud"; }
  get model() { return `${this.adapterName}:${this.o.model}`; }
  get supportsReferences() { return false; }
  get estimatedCostUSD() { return this.o.costPerImageUSD ?? this.adapter.costPerImageUSD; }
  get knownLimitations() { return this.adapter.limitations || []; }
  getProviderInfo() { return { ...super.getProviderInfo(), adapter: this.adapterName, label: this.adapter.label, requiresNetwork: true, sendsPromptsToThirdParty: true, tokenEnv: this.adapter.tokenEnv, enabled: !!this.o.enabled }; }

  async checkAvailability() {
    if (!this.o.enabled) return { available: false, reason: "cloud generation is off (set visualGeneration.cloud.enabled to true to allow sending prompts to a hosted service)" };
    if (this.adapter.tokenEnv && !this.o.env[this.adapter.tokenEnv]) return { available: false, reason: `${this.adapter.tokenEnv} is not set (add it to .env)` };
    return { available: true, reason: "" }; // no network ping: availability must not itself call an external service
  }

  async render(req) {
    if (!this.o.enabled) throw new Error("cloud generation is turned off");
    const { url, init } = this.adapter.request(req, this.o, this.o.env);
    let r;
    try { r = await this.o.fetchImpl(url, { ...init, signal: AbortSignal.timeout(this.o.timeoutMs) }); }
    catch (e) { throw Object.assign(new Error(`cloud request failed: ${e.message}`), { retryable: true }); }
    if (!r.ok) throw Object.assign(new Error(`cloud service returned HTTP ${r.status}`), { retryable: r.status === 429 || r.status >= 500 });
    const type = r.headers?.get?.("content-type") || "";
    if (type && !/image\//.test(type)) throw new Error(`the service did not return an image (content-type ${type})`);
    await sharp(Buffer.from(await r.arrayBuffer())).png().toFile(req.outFile);
  }
}
