// Local Stable Diffusion provider: talks to a server YOU run on this machine (AUTOMATIC1111, Forge or SD.Next API, default http://127.0.0.1:7860).
// Nothing is installed or downloaded by this project. If no server is running, checkAvailability() says so and the pipeline carries on.
// Reference images: the server's img2img is used with a moderate denoise. That is a WEAK form of conditioning (the result keeps the reference's
// colours and layout, not necessarily its face). Real identity conditioning needs an IP-Adapter or ControlNet setup on the server.
import { writeFileSync, readFileSync } from "node:fs";
import sharp from "sharp";
import { ImageProvider } from "./image-provider.mjs";

const netError = (msg) => Object.assign(new Error(msg), { retryable: true });

export class LocalSdProvider extends ImageProvider {
  constructor(opts = {}) {
    super();
    this.o = { baseUrl: "http://127.0.0.1:7860", model: "", steps: 25, cfgScale: 7, sampler: "DPM++ 2M", width: 576, height: 1024, timeoutMs: 600000, referenceDenoise: 0.55, fetchImpl: globalThis.fetch, ...opts };
  }
  get name() { return "local-sd"; }
  get model() { return this.o.model || "server default model"; }
  get isLocal() { return true; }
  get supportsReferences() { return true; }
  get nativeSize() { return { width: this.o.width, height: this.o.height }; }

  getProviderInfo() { return { ...super.getProviderInfo(), baseUrl: this.o.baseUrl, referenceMode: "img2img (weak identity conditioning)", requiresNetwork: false, runsOnYourHardware: true }; }

  async #get(path, ms = 2500) {
    const r = await this.o.fetchImpl(this.o.baseUrl + path, { signal: AbortSignal.timeout(ms) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
  async #post(path, body) {
    let r;
    try { r = await this.o.fetchImpl(this.o.baseUrl + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(this.o.timeoutMs) }); }
    catch (e) { throw netError(`local server did not respond: ${e.message}`); }
    if (!r.ok) throw new Error(`local server returned HTTP ${r.status}: ${(await r.text()).slice(0, 160)}`);
    return r.json();
  }

  async checkAvailability() {
    try { await this.#get("/sdapi/v1/options"); }
    catch (e) { return { available: false, reason: `no Stable Diffusion server answered at ${this.o.baseUrl} (${e.message}). Start AUTOMATIC1111 or Forge with --api if you want local generation.` }; }
    if (this.o.model) {
      try {
        const models = await this.#get("/sdapi/v1/sd-models");
        const found = models.some((m) => [m.title, m.model_name, m.filename].some((x) => String(x || "").toLowerCase().includes(this.o.model.toLowerCase())));
        if (!found) return { available: false, reason: `the server is running but model "${this.o.model}" is not installed there` };
      } catch (e) { return { available: false, reason: `could not list models: ${e.message}` }; }
    }
    return { available: true, reason: "" };
  }

  #payload(req) {
    const p = { prompt: req.prompt, negative_prompt: req.negativePrompt || "", steps: req.steps || this.o.steps, cfg_scale: this.o.cfgScale, sampler_name: this.o.sampler, seed: req.seed ?? -1, width: this.o.width, height: this.o.height, batch_size: 1 };
    if (this.o.model) p.override_settings = { sd_model_checkpoint: this.o.model };
    return p;
  }
  async #save(j, outFile) {
    const b64 = j.images?.[0];
    if (!b64) throw new Error("the server returned no image");
    await sharp(Buffer.from(b64, "base64")).png().toFile(outFile);
  }
  async render(req) { await this.#save(await this.#post("/sdapi/v1/txt2img", this.#payload(req)), req.outFile); }
  async renderWithReference(req) {
    const ref = (req.referenceFiles || [])[0];
    if (!ref) return this.render(req);
    const init = (await sharp(ref).resize(this.o.width, this.o.height, { fit: "cover" }).png().toBuffer()).toString("base64");
    await this.#save(await this.#post("/sdapi/v1/img2img", { ...this.#payload(req), init_images: [init], denoising_strength: this.o.referenceDenoise }), req.outFile);
  }
}
