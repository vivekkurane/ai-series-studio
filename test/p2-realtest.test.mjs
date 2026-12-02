// Behaviour needed for a safe first real run on one scene. The hosted service is always faked here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { compactPrompt, cappedSize, CloudImageProvider } from "../video-engine/scripts/providers/image/cloud-provider.mjs";
import { prepareVisuals } from "../video-engine/scripts/visual-production.mjs";
import { tmp, fakeVoice, sampleStoryboard } from "./helpers.mjs";
import { engineRoot, hwNone, fakeCloud } from "./p2-helpers.mjs";

const story = () => {
  const { storyboard } = sampleStoryboard({ types: ["ai-image", "still-animation", "motion-graphics"], contentType: "ai-news" });
  storyboard.characters = [{ id: "aarav", name: "Aarav", appearance: "28-year-old man, short black hair, dark brown eyes, calm expression", wardrobe: "blue casual jacket" }];
  storyboard.scenes[0].characterReferences = ["aarav"]; storyboard.scenes[1].characterReferences = ["aarav"];
  return storyboard;
};

test("a long prompt keeps its scene description AND its style direction when shortened for a hosted service", () => {
  const long = "Aarav stands at a bus stop in the rain. " + "detail ".repeat(200) + " photorealistic cinematic still, shot on 50mm lens, golden hour grade, 9:16 vertical frame";
  const c = compactPrompt(long, 700);
  assert.ok(c.length <= 720 && c.startsWith("Aarav stands at a bus stop") && c.endsWith("9:16 vertical frame") && c.includes("50mm lens"), c.slice(-90));
  assert.equal(compactPrompt("short prompt", 700), "short prompt");
});

test("a hosted request is smaller than the final frame but has the same shape", () => {
  assert.deepEqual(cappedSize(1080, 1920), { width: 720, height: 1280 });
  assert.deepEqual(cappedSize(576, 1024), { width: 576, height: 1024 }, "already small enough");
  const r = cappedSize(1080, 1920); assert.ok(Math.abs(r.width / r.height - 9 / 16) < 0.01);
});

test("the hosted adapter sends the shortened prompt and capped size, and nothing else about you", async () => {
  const net = fakeCloud(), dir = tmp("rt1");
  const p = new CloudImageProvider({ enabled: true, fetchImpl: net.fetchImpl });
  const prompt = "Aarav at a bus stop. " + "x ".repeat(900) + " anime key visual, 9:16 vertical frame";
  const r = await p.generateImage({ prompt, width: 1080, height: 1920, seed: 5, outFile: join(dir, "i.png") });
  assert.equal(r.ok, true);
  const url = new URL(net.calls[0].url);
  assert.equal(url.searchParams.get("width"), "720"); assert.equal(url.searchParams.get("height"), "1280");
  assert.ok(decodeURIComponent(url.pathname).includes("anime key visual") && url.href.length < 2500);
  assert.equal(net.calls.length, 1, "exactly one request");
  assert.ok(!/Authorization/i.test(JSON.stringify(net.calls[0].init)), "the keyless adapter sends no credentials");
});

test("--scene generates only that scene; the others are left alone and nothing is sent for them", async () => {
  const root = engineRoot(), sb = story(), net = fakeCloud(), ledgerFile = join(root, "u.json");
  const cfg = { cloud: { enabled: true }, characters: { generateReferences: false } };
  const v = await prepareVisuals({ storyboard: sb, config: cfg, engineRoot: root, ledgerFile, only: ["scene-001"], hardware: hwNone, fetchImpl: net.fetchImpl });
  assert.equal(net.calls.length, 1, "one image, one request");
  assert.equal(v.report.scenes.find((s) => s.sceneId === "scene-001").provider, "cloud");
  assert.match(v.report.scenes.find((s) => s.sceneId === "scene-002").note, /not selected for this run/);
  assert.equal(v.assets.list({ role: "scene-image" }).length, 1);
  assert.equal(v.report.totals.aiImages, 1);
  // a later run for another scene keeps the first scene's image instead of regenerating it
  const v2 = await prepareVisuals({ storyboard: sb, config: cfg, engineRoot: root, ledgerFile, only: ["scene-002"], hardware: hwNone, fetchImpl: net.fetchImpl });
  assert.equal(net.calls.length, 2, "only one more request");
  assert.equal(v2.assets.list({ role: "scene-image", status: "ready" }).length, 2);
  assert.equal(v2.report.scenes.find((s) => s.sceneId === "scene-001").cached, true);
});

test("a provider that cannot use reference images does not get reference sheets generated for it", async () => {
  const root = engineRoot(), sb = story(), net = fakeCloud();
  const v = await prepareVisuals({ storyboard: sb, config: { cloud: { enabled: true } }, engineRoot: root, ledgerFile: join(root, "u.json"), only: ["scene-001"], hardware: hwNone, fetchImpl: net.fetchImpl });
  const c = v.report.characters[0];
  assert.equal(c.generated, 0); assert.match(c.note, /cannot use reference images/);
  assert.equal(net.calls.length, 1, "no extra requests were spent on reference sheets");
  assert.ok(v.report.scenes[0].notes.some((n) => /cannot use reference images/.test(n)), "the limit is reported on the scene");
});

test("the real-test flags never change config.json", () => {
  const src = require_text("video-engine/scripts/visual-production.mjs");
  assert.match(src, /if \(has\("--cloud"\)\) vg\.cloud = \{ \.\.\.vg\.cloud, enabled: true \}; \/\/ this run only/);
  assert.ok(!/writeFileSync\([^)]*config\.json/.test(src), "the production script never writes config.json");
});
import { readFileSync } from "node:fs";
function require_text(f) { return readFileSync(new URL("../" + f, import.meta.url), "utf8"); }
