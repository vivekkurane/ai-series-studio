// Phase 2 test helpers: temporary engine folders, fake hardware, a fake Stable Diffusion server and cloud service (no network, no cost).
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { tmp } from "./helpers.mjs";

// sharp is installed in video-engine/, so tests load it through that package
export const sharp = createRequire(new URL("../video-engine/package.json", import.meta.url))("sharp");

export const hwNone = { ramTotalGB: 15.6, ramFreeGB: 8, diskFreeGB: 200, gpu: { nvidia: false, name: "Intel UHD Graphics", vramMB: null } };
export const hwGood = { ramTotalGB: 32, ramFreeGB: 24, diskFreeGB: 300, gpu: { nvidia: true, name: "NVIDIA RTX 4070", vramMB: 12288, driver: "551.1", cuda: "12.4" } };
export const hw4gb = { ramTotalGB: 16, ramFreeGB: 10, diskFreeGB: 200, gpu: { nvidia: true, name: "NVIDIA GTX 1650", vramMB: 4096, driver: "551.1", cuda: "12.1" } };

export function engineRoot() {
  const root = tmp("p2root");
  mkdirSync(join(root, "src", "characters"), { recursive: true });
  return root;
}

export const e02 = () => JSON.parse(readFileSync(new URL("./fixtures/e02-storyboard.json", import.meta.url), "utf8"));
export const e02Timing = () => JSON.parse(readFileSync(new URL("./fixtures/e02-voice-timing.json", import.meta.url), "utf8")).durations;

const png = async (w = 576, h = 1024) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 90, g: 60, b: 160 } } })
  .composite([{ input: Buffer.from(`<svg width="${w}" height="${h}"><circle cx="${w / 2}" cy="${h / 2}" r="${w / 4}" fill="#ffcc66"/></svg>`) }]).png().toBuffer();

// A fake AUTOMATIC1111-style server. `up:false` behaves like nothing is listening.
export function fakeSdServer({ up = true, models = [{ title: "animagine-xl.safetensors", model_name: "animagine-xl" }] } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method || "GET" });
    if (!up) throw new Error("connect ECONNREFUSED 127.0.0.1:7860");
    const path = new URL(url).pathname, ok = (j) => ({ ok: true, status: 200, json: async () => j, text: async () => JSON.stringify(j) });
    if (path === "/sdapi/v1/options") return ok({});
    if (path === "/sdapi/v1/sd-models") return ok(models);
    if (path === "/sdapi/v1/txt2img" || path === "/sdapi/v1/img2img") return ok({ images: [(await png()).toString("base64")] });
    return { ok: false, status: 404, json: async () => ({}), text: async () => "not found" };
  };
  return { fetchImpl, calls };
}

// A fake hosted image service. Returns real PNG bytes, or an error status.
export function fakeCloud({ status = 200, contentType = "image/png" } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (status !== 200) return { ok: false, status, headers: { get: () => "" }, arrayBuffer: async () => new ArrayBuffer(0) };
    const buf = contentType.startsWith("image/") ? await png(1080, 1920) : Buffer.from("<html>nope</html>");
    return { ok: true, status: 200, headers: { get: () => contentType }, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
  };
  return { fetchImpl, calls };
}
