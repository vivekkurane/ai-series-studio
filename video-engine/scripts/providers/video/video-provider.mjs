// Video provider interface, cache and factory. A provider turns a prompt (and optionally a start frame) into a short MP4 clip.
// Real AI video services are slow and costly, so nothing here retries on its own and every clip is cached.
import { createHash } from "node:crypto";
import { existsSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export class VideoProvider {
  get name() { return "base"; }
  get estimatedCostPerSecondUSD() { return 0; }
  // req: { prompt, imageFile, duration, width, height, seed, outFile } -> must write req.outFile (MP4, no audio)
  async render() { throw new Error(`${this.name}: render() not implemented`); }
}

export function clipKey(providerName, req) {
  const basis = JSON.stringify({ p: providerName, prompt: req.prompt || "", img: req.imageFile || "", d: req.duration, w: req.width, h: req.height, seed: req.seed ?? 0 });
  return createHash("sha1").update(basis).digest("hex").slice(0, 12);
}

export async function generateClip(provider, req, { assetsDir, force = false, ledger = null } = {}) {
  mkdirSync(assetsDir, { recursive: true });
  const hash = clipKey(provider.name, req);
  const file = join(assetsDir, `${req.sceneId || "clip"}-${hash}.mp4`);
  const cached = existsSync(file) && !force;
  if (!cached) await provider.render({ ...req, outFile: file });
  if (!existsSync(file)) throw new Error(`${provider.name} did not produce ${file}`);
  const cost = cached ? 0 : +(provider.estimatedCostPerSecondUSD * req.duration).toFixed(4);
  const meta = { kind: "video", provider: provider.name, hash, file, prompt: req.prompt || "", seconds: req.duration, cached, estimatedCostUSD: cost, createdAt: new Date().toISOString() };
  ledger?.record({ provider: provider.name, kind: "video", cached, estimatedCostUSD: cost });
  writeFileSync(file + ".json", JSON.stringify(meta, null, 2));
  return meta;
}

export async function getVideoProvider(name = "mock") {
  if (name === "mock") return new (await import("./mock-provider.mjs")).MockVideoProvider();
  throw new Error(`unknown video provider "${name}". Built in: mock. A paid provider needs its own provider file and your approval.`);
}
