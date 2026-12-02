// End to end: storyboard -> visual director -> provider -> asset manager -> animation -> the existing Phase 1 renderer.
// No paid API and no network: providers are mocks or a fake local server; the cloud is never enabled here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { prepareVisuals } from "../video-engine/scripts/visual-production.mjs";
import { renderStoryboard } from "../video-engine/scripts/visual-engine.mjs";
import { checkStoryboard } from "../lib/quality-manager.mjs";
import { createCharacterStore } from "../video-engine/scripts/character-manager.mjs";
import { tmp, fakeVoice, sampleStoryboard, SCRIPT } from "./helpers.mjs";
import { engineRoot, hwNone, hwGood, fakeSdServer, e02, e02Timing } from "./p2-helpers.mjs";

const probe = (f) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json", f], { encoding: "utf8" }));
const setup = (types = ["ai-image", "still-animation", "motion-graphics"], contentType = "ai-news") => { // ai-news allows motion graphics, so the plan keeps 2 image scenes
  const root = engineRoot(), out = tmp("p2out"), voiceDir = join(out, "e99", "voice");
  const seconds = fakeVoice(voiceDir);
  const { storyboard } = sampleStoryboard({ types, seconds, contentType });
  storyboard.characters = [{ id: "aarav", name: "Aarav", kind: "human", appearance: "28-year-old man, short black hair, dark brown eyes, calm expression", wardrobe: "blue casual jacket" }];
  storyboard.scenes[1].characterReferences = ["aarav"]; storyboard.scenes[1].imagePrompt = "Aarav walks through a rain-lit market, cinematic";
  return { root, out, voiceDir, seconds, storyboard, ledgerFile: join(root, "usage.json") };
};

test("Phase 1 storyboards work unchanged: the real e02 storyboard still validates under the Phase 1 rules", () => {
  const sb = e02(), r = checkStoryboard(sb, { episodeId: "e02", lineCount: 16, lineSeconds: e02Timing(), padSeconds: 0.35 });
  assert.ok(r.valid, r.errors.join("; "));
});

test("the real e02 storyboard: director plans every image scene, nothing is generated on a dry run, and no profile is saved", async () => {
  const root = engineRoot(), sb = e02();
  const v = await prepareVisuals({ storyboard: sb, config: {}, engineRoot: root, ledgerFile: join(root, "u.json"), dryRun: true, hardware: hwNone });
  const imageScenes = sb.scenes.filter((s) => ["ai-image", "still-animation", "video-clip"].includes(s.visualType));
  assert.equal(v.report.totals.imageScenes, imageScenes.length);
  assert.ok(v.plan.scenes.filter((s) => s.usesAI).every((s) => s.prompt.length > 80 && s.motion && s.negativePrompt));
  assert.equal(v.report.dryRun, true); assert.equal(v.report.quality, null);
  assert.deepEqual(readdirSync(join(root, "src", "characters")), [], "a dry run does not save character profiles");
  assert.ok(!existsSync(join(root, "assets", "generated", "metadata", "episodes", "e02.json")), "and writes no report");
  assert.ok(v.report.providers.every((p) => !p.available), "nothing is configured, so nothing is available");
});

test("mock workflow: images are made, labelled as mock, cached, animated and rendered by the existing renderer at zero cost", { timeout: 280000 }, async () => {
  const s = setup();
  const v = await prepareVisuals({ storyboard: s.storyboard, config: { allowMock: true }, engineRoot: s.root, ledgerFile: s.ledgerFile, hardware: hwNone });
  const t = v.report.totals;
  assert.deepEqual([t.imageScenes, t.mockImages, t.aiImages, t.fallbacks, t.estimatedCostUSD], [2, 2, 0, 0, 0]);
  assert.equal(v.style, "realistic");
  for (const row of v.report.scenes.filter((r) => r.usesAI)) { assert.equal(row.provider, "mock"); assert.equal(row.mock, true); assert.equal(row.ai, false, "a mock is never reported as AI"); assert.ok(row.quality.warnings.some((w) => /placeholder \(mock\)/.test(w))); }
  const a = v.assets.list({ episodeId: "e99", role: "scene-image" });
  assert.equal(a.length, 2); assert.ok(a.every((x) => x.mock && !x.ai && x.processedFile && existsSync(x.processedFile) && x.status === "ready"));
  assert.ok(existsSync(join(v.assets.root, "metadata", "episodes", "e99.json")));
  assert.deepEqual(v.plan.scenes.filter((x) => x.usesAI).map((x) => x.motion.name).length, 2);

  const render = (visuals) => renderStoryboard({ storyboard: s.storyboard, slug: "p2", voiceDir: s.voiceDir, outDir: s.out, ledgerFile: s.ledgerFile, visuals, log: () => {} });
  const r1 = await render(v), p = probe(r1.videoFile);
  assert.deepEqual([p.streams[0].width, p.streams[0].height], [1080, 1920]); assert.ok(p.streams.some((x) => x.codec_type === "audio"));
  assert.ok(r1.scenes.every((x) => !x.reused));
  const again = await prepareVisuals({ storyboard: s.storyboard, config: { allowMock: true }, engineRoot: s.root, ledgerFile: s.ledgerFile, hardware: hwNone });
  assert.equal(again.report.totals.cached, 2, "the second run reuses both images"); assert.equal(again.assets.list({ role: "scene-image" }).length, 2);
  const r2 = await render(again);
  assert.ok(r2.scenes.every((x) => x.reused), "and every rendered scene");
  assert.ok(Object.values(JSON.parse(readFileSync(s.ledgerFile, "utf8")).providers).every((row) => row.estimatedCostUSD === 0));
});

test("scene regeneration makes a new version of one scene, keeps the old one, and rebuilds only that scene", { timeout: 280000 }, async () => {
  const s = setup(), cfg = { allowMock: true }, common = { storyboard: s.storyboard, config: cfg, engineRoot: s.root, ledgerFile: s.ledgerFile, hardware: hwNone };
  const first = await prepareVisuals(common);
  const render = (visuals) => renderStoryboard({ storyboard: s.storyboard, slug: "p2", voiceDir: s.voiceDir, outDir: s.out, ledgerFile: s.ledgerFile, visuals, log: () => {} });
  await render(first);
  const before = first.assets.list({ episodeId: "e99", sceneId: "scene-002" })[0];
  const regen = await prepareVisuals({ ...common, only: ["scene-002"], regenerate: true });
  const versions = regen.assets.list({ episodeId: "e99", sceneId: "scene-002", role: "scene-image" });
  assert.deepEqual(versions.map((x) => [x.version, x.status]), [[1, "superseded"], [2, "ready"]]);
  assert.ok(existsSync(before.file), "the first version's file is still there");
  assert.equal(regen.assets.list({ episodeId: "e99", sceneId: "scene-001" }).length, 1, "the other scene was not regenerated");
  const r = await render(regen);
  assert.deepEqual(r.scenes.map((x) => x.reused), [true, false, true], "only scene-002 was rebuilt");
});

test("with no provider and mock off, scenes get a clearly labelled fallback and the problem is reported, never hidden", async () => {
  const s = setup();
  const v = await prepareVisuals({ storyboard: s.storyboard, config: {}, engineRoot: s.root, ledgerFile: s.ledgerFile, hardware: hwNone });
  const t = v.report.totals;
  assert.deepEqual([t.fallbacks, t.mockImages, t.aiImages], [2, 0, 0]);
  const row = v.report.scenes.find((r) => r.sceneId === "scene-001");
  assert.equal(row.fallback, true); assert.equal(row.ai, false);
  assert.match(row.notes.join(" "), /no AI provider was available/);
  assert.ok(row.quality.warnings.some((w) => /procedural background was used instead of an AI image/.test(w)));
  const strict = await prepareVisuals({ storyboard: s.storyboard, config: { requireRealImages: true }, engineRoot: tmp("p2strict"), ledgerFile: s.ledgerFile, hardware: hwNone });
  assert.equal(strict.report.quality.ok, false); assert.ok(strict.report.quality.errors.some((e) => /real AI images are required/.test(e)));
});

test("local provider path: a capable machine and a running server give AI images, character references, and reference-based scenes", { timeout: 280000 }, async () => {
  const s = setup("ai-image,still-animation,motion-graphics".split(",")), srv = fakeSdServer();
  const cfg = { local: { enabled: true }, characters: { views: ["front"], expressions: [] } };
  const v = await prepareVisuals({ storyboard: s.storyboard, config: cfg, engineRoot: s.root, ledgerFile: s.ledgerFile, hardware: hwGood, fetchImpl: srv.fetchImpl });
  assert.deepEqual([v.report.totals.aiImages, v.report.totals.mockImages, v.report.totals.fallbacks], [2, 0, 0]);
  assert.equal(v.report.characters[0].characterId, "aarav"); assert.equal(v.report.characters[0].generated, 1);
  const refs = v.assets.list({ role: "character-reference" });
  assert.equal(refs.length, 1); assert.deepEqual(refs[0].characterIds, ["aarav"]); assert.ok(refs[0].ai && refs[0].provider === "local-sd");
  assert.equal(createCharacterStore(join(s.root, "src", "characters")).referencesFor("aarav", "realistic").length, 1);
  const scene2 = v.assets.list({ episodeId: "e99", sceneId: "scene-002", role: "scene-image" })[0];
  assert.deepEqual(scene2.referenceAssetIds, [refs[0].assetId], "the scene is linked to the character's reference image");
  assert.ok(srv.calls.some((c) => c.url.endsWith("/img2img")), "the reference was actually sent to the server");
  assert.equal(scene2.ai, true); assert.equal(scene2.estimatedCostUSD, 0);
  const generations = () => srv.calls.filter((c) => /txt2img|img2img/.test(c.url)).length, before = generations();
  const again = await prepareVisuals({ storyboard: s.storyboard, config: cfg, engineRoot: s.root, ledgerFile: s.ledgerFile, hardware: hwGood, fetchImpl: srv.fetchImpl });
  assert.equal(again.report.totals.cached, 2); assert.equal(generations(), before, "no new generation calls on the second run");
  assert.equal(again.report.characters[0].generated, 0, "reference images already exist, none are regenerated");
});

test("anime and realistic episodes use their own style end to end, and a style is fixed for the whole episode", async () => {
  const anime = setup(["ai-image", "ai-image", "motion-graphics"], "animation-music");
  const v = await prepareVisuals({ storyboard: anime.storyboard, config: { allowMock: true }, engineRoot: anime.root, ledgerFile: anime.ledgerFile, hardware: hwNone });
  assert.equal(v.style, "anime");
  assert.ok(v.plan.scenes.filter((x) => x.usesAI).every((x) => /anime key visual/.test(x.prompt) && /photorealistic/.test(x.negativePrompt)));
  assert.ok(v.assets.list({ role: "scene-image" }).every((a) => a.style === "anime"));
  const forced = await prepareVisuals({ storyboard: anime.storyboard, config: { allowMock: true }, style: "realistic", engineRoot: tmp("p2f"), ledgerFile: anime.ledgerFile, hardware: hwNone });
  assert.equal(forced.style, "realistic"); assert.ok(forced.plan.scenes.filter((x) => x.usesAI).every((x) => /photorealistic cinematic still/.test(x.prompt)));
});

test("the cloud is never contacted unless it is switched on", async () => {
  const s = setup(); let touched = 0;
  const fetchImpl = async () => { touched++; throw new Error("network must not be used"); };
  await prepareVisuals({ storyboard: s.storyboard, config: { cloud: { enabled: false } }, engineRoot: s.root, ledgerFile: s.ledgerFile, hardware: hwNone, fetchImpl });
  assert.equal(touched, 0);
});

test("the script text is unchanged and the standard (Phase 1) rendering path still works without visuals", { timeout: 200000 }, async () => {
  const s = setup(["motion-graphics", "mascot", "audio-reactive"]);
  const r = await renderStoryboard({ storyboard: s.storyboard, slug: "legacy", voiceDir: s.voiceDir, outDir: s.out, ledgerFile: s.ledgerFile, log: () => {} });
  assert.ok(existsSync(r.videoFile)); assert.equal(SCRIPT.lines.length, 5);
});
