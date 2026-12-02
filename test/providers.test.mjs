import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { getImageProvider, generateImage, cacheKey } from "../video-engine/scripts/providers/image/image-provider.mjs";
import { getVideoProvider, generateClip } from "../video-engine/scripts/providers/video/video-provider.mjs";
import { createLedger } from "../video-engine/scripts/providers/usage.mjs";
import { tmp } from "./helpers.mjs";

const req = (extra = {}) => ({ sceneId: "scene-001", prompt: "a cinematic wide shot of a futuristic city at dawn", negativePrompt: "text, watermark", width: 1080, height: 1920, seed: 7, label: "scene-001", ...extra });

test("mock image provider makes a 1080x1920 PNG with no cost", async () => {
  const dir = tmp("img"), ledger = createLedger(join(dir, "u.json"));
  const p = await getImageProvider("mock");
  const meta = await generateImage(p, req(), { assetsDir: join(dir, "assets"), ledger });
  const info = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,width,height", "-of", "json", meta.file], { encoding: "utf8" })).streams[0];
  assert.deepEqual([info.width, info.height, info.codec_name], [1080, 1920, "png"]);
  assert.equal(meta.estimatedCostUSD, 0);
  assert.equal(meta.cached, false);
  assert.ok(existsSync(meta.file + ".json"), "asset metadata is recorded");
});

test("an identical request is served from the cache and is not regenerated", async () => {
  const dir = tmp("cache"), ledgerFile = join(dir, "u.json"), ledger = createLedger(ledgerFile), assetsDir = join(dir, "a");
  const p = await getImageProvider("mock");
  let calls = 0; const render = p.render.bind(p); p.render = async (r) => { calls++; return render(r); };
  const a = await generateImage(p, req(), { assetsDir, ledger });
  const b = await generateImage(p, req(), { assetsDir, ledger });
  assert.equal(calls, 1, "provider called once");
  assert.equal(b.cached, true);
  assert.equal(a.file, b.file);
  const row = JSON.parse(readFileSync(ledgerFile, "utf8")).providers["image:mock"];
  assert.deepEqual([row.calls, row.cacheHits], [1, 1]);

  await generateImage(p, req({ prompt: "a different prompt" }), { assetsDir, ledger });
  assert.equal(calls, 2, "a changed prompt makes a new asset");
  await generateImage(p, req(), { assetsDir, ledger, force: true });
  assert.equal(calls, 3, "force regenerates");
});

test("the cache key changes with the prompt, size and provider", () => {
  assert.notEqual(cacheKey("mock", req()), cacheKey("mock", req({ prompt: "x" })));
  assert.notEqual(cacheKey("mock", req()), cacheKey("local", req()));
  assert.notEqual(cacheKey("mock", req()), cacheKey("mock", req({ width: 720, height: 1280 })));
  assert.equal(cacheKey("mock", req()), cacheKey("mock", req()));
});

test("the local provider is deterministic and free", async () => {
  const dir = tmp("loc"), p = await getImageProvider("local");
  const one = await generateImage(p, req(), { assetsDir: join(dir, "a"), force: true });
  const bytes1 = readFileSync(one.file);
  const two = await generateImage(p, req(), { assetsDir: join(dir, "b"), force: true });
  assert.ok(bytes1.equals(readFileSync(two.file)), "same request, same image");
  assert.equal(one.estimatedCostUSD, 0);
});

test("a provider that does not exist, or would cost money, is refused", async () => {
  await assert.rejects(getImageProvider("openai"), /unknown image provider/);
  await assert.rejects(getVideoProvider("runway"), /unknown video provider/);
});

test("mock video provider makes a clip from a still, cached, at no cost", async () => {
  const dir = tmp("vid"), ledger = createLedger(join(dir, "u.json")), assetsDir = join(dir, "a");
  const image = await generateImage(await getImageProvider("mock"), req(), { assetsDir });
  const p = await getVideoProvider("mock");
  const r = { sceneId: "scene-001", prompt: "slow push in", imageFile: image.file, duration: 2, width: 1080, height: 1920 };
  const clip = await generateClip(p, r, { assetsDir, ledger });
  const info = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=width,height", "-of", "json", clip.file], { encoding: "utf8" }));
  assert.equal(info.streams[0].width, 1080);
  assert.ok(Math.abs(parseFloat(info.format.duration) - 2) < 0.3);
  assert.equal(clip.estimatedCostUSD, 0);
  const again = await generateClip(p, r, { assetsDir, ledger });
  assert.equal(again.cached, true);
  await assert.rejects(p.render({ duration: 1, width: 1080, height: 1920, outFile: join(dir, "x.mp4") }), /start image/);
});

test("a provider cannot silently retry: a failing render is called once and the error surfaces", async () => {
  const dir = tmp("fail"), p = await getImageProvider("mock");
  let calls = 0; p.render = async () => { calls++; throw new Error("provider is down"); };
  await assert.rejects(generateImage(p, req(), { assetsDir: join(dir, "a") }), /provider is down/);
  assert.equal(calls, 1);
});
