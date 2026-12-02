// Phase 2 must leave Phase 1, the standard pipeline, the approval gate and publishing exactly as they were.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createAssetLibrary } from "../video-engine/scripts/asset-manager.mjs";
import { tmp } from "./helpers.mjs";
import { sharp } from "./p2-helpers.mjs";

const read = (f) => readFileSync(join(import.meta.dirname, "..", f), "utf8");
const cfg = JSON.parse(read("config.json"));

test("regression: a new version of a scene image can never reuse, or overwrite, an existing file path", async () => {
  const lib = createAssetLibrary(tmp("noover"));
  const mk = async (version) => {
    const file = lib.newFile({ role: "scene-image", episode: "e1", scene: "scene-001", version });
    await sharp({ create: { width: 64, height: 64, channels: 3, background: "#456" } }).png().toFile(file);
    return lib.register({ assetId: `e1-s1-v${version}`, role: "scene-image", episodeId: "e1", sceneId: "scene-001", characterIds: ["aarav"], version, file, cacheKey: `k${version}` });
  };
  await mk(lib.nextVersion({ role: "scene-image", episode: "e1", scene: "scene-001" }));
  assert.equal(lib.nextVersion({ role: "scene-image", episode: "e1", scene: "scene-001" }), 2, "scenes that contain characters are counted too");
  assert.throws(() => lib.newFile({ role: "scene-image", episode: "e1", scene: "scene-001", version: 1 }), /refusing to overwrite/);
  await mk(2);
  assert.equal(lib.list({ episodeId: "e1" }).length, 2);
});

test("Phase 2 is off by default and costs nothing by default", () => {
  const v = cfg.visualGeneration;
  assert.equal(v.enabled, false); assert.equal(v.allowMock, false); assert.equal(v.local.enabled, false); assert.equal(v.cloud.enabled, false);
  assert.equal(v.cloud.monthlyBudgetUSD, 0); assert.equal(v.cloud.maxCostPerImageUSD, 0);
  assert.ok(v.maxRetries <= 2 && v.maxConcurrent >= 1);
  assert.equal(cfg.storyboard.enabled, false, "Phase 1 storyboard mode is still off by default");
});

test("the pipeline order, approval gate and publish step are unchanged", () => {
  const steps = [...read("agent.mjs").match(/const PIPE = \[(.*?)\];/)[1].matchAll(/"(\w+)"/g)].map((x) => x[1]);
  assert.deepEqual(steps, ["research", "hooks", "strategy", "script", "factcheck", "style", "storyboard", "video", "framecheck", "cover", "approval", "publish"]);
  assert.match(read("agent.mjs"), /if \(step === "approval" && !s\.approved\)/);
  assert.ok(!/visual/i.test(read("lib/telegram.mjs")) && !/visual/i.test(read("lib/youtube.mjs")), "Telegram and YouTube code are untouched");
});

test("Phase 2 attaches only inside storyboard mode and only when its own flag is on", () => {
  const a = read("agents.mjs");
  assert.match(a, /const vg = cfg\(\)\.visualGeneration;\s*\n\s*if \(vg\?\.enabled\)/);
  assert.match(a, /videoFromStoryboard/);
  assert.match(a, /if \(visuals\.report\.quality && !visuals\.report\.quality\.ok\) throw/, "a failed quality check stops the step with a message, not a silent fallback");
});

test("the standard renderer, the voice step, the mascot and the storyboard schema were not rewritten", () => {
  for (const f of ["video-engine/scripts/render.mjs", "video-engine/scripts/make-voice.mjs", "video-engine/scripts/characters.mjs"]) assert.ok(!/visual-production|provider-manager|asset-manager|image-animation/.test(read(f)), `${f} does not know about Phase 2`);
  const schema = JSON.parse(read("video-engine/src/schemas/storyboard.schema.json"));
  assert.ok(!JSON.stringify(schema).includes("renderStyle"), "no Phase 2 field was added to the storyboard contract");
  assert.ok(schema.required.includes("scenes") && schema.properties.scenes.items.required.includes("lineRange"));
});

test("the Phase 1 renderer hook is optional and cannot change behaviour when unused", () => {
  const v = read("video-engine/scripts/visual-engine.mjs");
  assert.match(v, /if \(ctx\.visuals\?\.baseClip\)/);
  assert.match(v, /visuals = null/);
  assert.match(v, /fingerprint\(sc, names, visuals\?\.fingerprint\?\.\(sc\) \|\| ""\)/);
  assert.match(v, /\.\.\.\(extra \? \{ extra \} : \{\}\)/, "the fingerprint is identical to Phase 1's when there is no extra input");
});

test("no secrets, keys or paid services are in the Phase 2 source", () => {
  for (const f of ["video-engine/scripts/visual-production.mjs", "video-engine/scripts/providers/image/provider-manager.mjs", "video-engine/scripts/providers/image/cloud-provider.mjs", "video-engine/scripts/providers/image/local-sd-provider.mjs"]) {
    assert.ok(!/(sk-[A-Za-z0-9]{10,}|hf_[A-Za-z0-9]{10,}|AIza[0-9A-Za-z_-]{20,}|Bearer [A-Za-z0-9]{12,})/.test(read(f)), `${f} has no key-like text`);
  }
  assert.match(read(".gitignore"), /video-engine\/assets\/generated\//, "generated images are not committed");
});

test("generated assets stay out of git, and character profiles can be committed", () => {
  assert.match(read(".gitignore"), /video-engine\/assets\/generated\//);
  assert.ok(!/video-engine\/src\/characters/.test(read(".gitignore")), "profiles under src/characters are small JSON and are tracked");
});
