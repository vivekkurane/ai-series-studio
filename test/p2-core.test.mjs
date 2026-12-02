// Hardware, prompts (realistic and anime), characters, assets: the pure building blocks of Phase 2.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { detectHardware, assessLocalModels, localSuitability, formatReport, gpuMemoryUsage } from "../video-engine/scripts/hardware.mjs";
import { resolveStyle, shotType, buildImagePrompt, buildReferencePrompts, styleConflicts, NEGATIVE, gradeFor, characterLine, SHOTS } from "../video-engine/scripts/prompt-builder.mjs";
import { createCharacterStore, pickReference } from "../video-engine/scripts/character-manager.mjs";
import { createAssetLibrary, requestKey } from "../video-engine/scripts/asset-manager.mjs";
import { tmp } from "./helpers.mjs";
import { hwNone, hwGood, hw4gb, e02, sharp } from "./p2-helpers.mjs";

// ---------- hardware ----------
test("hardware: a machine with no NVIDIA GPU is detected as such and judged not suitable for GPU models", () => {
  const hw = detectHardware({ probe: { nvidiaSmi: null, nvidiaSmiFull: null, nvcc: null, adapters: JSON.stringify([{ Name: "Intel(R) UHD Graphics", DriverVersion: "32.0" }]) } });
  assert.equal(hw.gpu.nvidia, false); assert.equal(hw.gpu.name, "Intel(R) UHD Graphics"); assert.equal(hw.gpu.vramMB, null);
  assert.ok(hw.ramTotalGB > 0 && hw.diskFreeGB > 0);
  const s = localSuitability({ ...hw, ramTotalGB: 15.6, ramFreeGB: 8, diskFreeGB: 200 });
  assert.equal(s.suitable, false); assert.ok(s.cpuFallback, "CPU-only is reported as possible but slow"); assert.match(s.summary, /No suitable GPU/);
});

test("hardware: nvidia-smi output is parsed into model, VRAM, driver and CUDA", () => {
  const hw = detectHardware({ probe: { nvidiaSmi: "NVIDIA GeForce RTX 3060, 12288, 900, 551.23\n", nvidiaSmiFull: "| NVIDIA-SMI 551.23   Driver Version: 551.23   CUDA Version: 12.4 |", nvcc: null, adapters: "[]" } });
  assert.deepEqual([hw.gpu.nvidia, hw.gpu.name, hw.gpu.vramMB, hw.gpu.driver, hw.gpu.cuda], [true, "NVIDIA GeForce RTX 3060", 12288, "551.23", "12.4"]);
});

test("hardware: suitability depends on the actual VRAM, not on 'has an NVIDIA GPU'", () => {
  const byId = (hw) => Object.fromEntries(assessLocalModels(hw).map((o) => [o.id, o.verdict]));
  assert.equal(byId(hwGood).sdxl, "suitable"); assert.equal(byId(hwGood)["flux-schnell"], "suitable");
  const small = byId(hw4gb);
  assert.equal(small.sd15, "suitable"); assert.equal(small.sdxl, "no"); assert.equal(small["flux-schnell"], "no");
  assert.equal(byId({ ...hwGood, gpu: { ...hwGood.gpu, vramMB: 7000 } }).sdxl, "marginal");
  assert.equal(byId({ ...hwGood, ramTotalGB: 8 }).sdxl, "no", "not enough system RAM");
  assert.equal(byId({ ...hwGood, diskFreeGB: 5 }).sdxl, "no", "not enough disk");
  assert.equal(localSuitability(hw4gb).suitable, true); assert.equal(localSuitability(hwNone).suitable, false);
});

test("hardware: the report is readable and says that nothing is downloaded", () => {
  const text = formatReport({ ...hwNone, cpu: "test cpu", cores: 8 });
  assert.match(text, /nothing is downloaded/); assert.match(text, /no NVIDIA GPU/); assert.match(text, /possible-slow/);
  assert.equal(gpuMemoryUsage(null), null);
  assert.deepEqual(gpuMemoryUsage("1000, 8000\n"), { usedMB: 1000, totalMB: 8000, freeMB: 7000 });
});

// ---------- prompts ----------
const scene = (extra = {}) => ({ sceneId: "scene-001", visualType: "ai-image", imagePrompt: "Aarav stands at a rain-streaked bus stop at night, holding an umbrella", visualDescription: "Aarav waits alone", camera: { angle: "medium shot", movement: "slow push in" },
  lighting: "neon reflections on wet asphalt", environment: "empty city street", musicMood: "melancholic and quiet", continuityNotes: "Same blue jacket as before", ...extra });
const aarav = { characterId: "aarav", name: "Aarav", appearance: { hair: "short black hair", eyes: "dark brown", clothing: "blue casual jacket", features: "consistent face and proportions" } };

test("prompts: the style follows the content type, an override, or the storyboard's own words, and never mixes", () => {
  assert.equal(resolveStyle({ contentType: "cinematic-story" }), "realistic");
  assert.equal(resolveStyle({ contentType: "animation-music" }), "anime");
  assert.equal(resolveStyle({ contentType: "ai-news" }), "realistic");
  assert.equal(resolveStyle({ contentType: "ai-news", visualStyle: "anime romance" }), "anime", "the storyboard's own wording wins over the type");
  assert.equal(resolveStyle({ contentType: "cinematic-story" }, "anime"), "anime", "explicit override wins");
  assert.equal(resolveStyle({ contentType: "cinematic-story" }, "bogus"), "realistic");
  assert.deepEqual(styleConflicts([{ sceneId: "s1", imagePrompt: "a photorealistic street" }, { sceneId: "s2", imagePrompt: "anime girl" }], "anime"), ["s1"]);
});

test("prompts: realistic prompts carry cinematic photography direction and a realistic negative prompt", () => {
  const p = buildImagePrompt({ style: "realistic", scene: scene(), characters: [aarav] });
  for (const must of ["Aarav stands at a rain-streaked bus stop", "photorealistic cinematic still", "50mm lens", "rule of thirds", "neon reflections", "Setting: empty city street", "short black hair", "blue casual jacket", "Continuity: Same blue jacket", "9:16 vertical"]) assert.ok(p.prompt.includes(must), `prompt has "${must}"`);
  assert.ok(!/anime/i.test(p.prompt.replace(/negative/i, "")), "no anime words in a realistic prompt");
  for (const must of ["distorted face", "extra fingers", "inconsistent character", "different clothing", "watermark", "text"]) assert.ok(p.negativePrompt.includes(must), `negative has "${must}"`);
  assert.equal(p.shot, "medium");
});

test("prompts: anime prompts carry character design, palette and animation direction instead", () => {
  const p = buildImagePrompt({ style: "anime", scene: scene({ animation: { type: "beat-pulse", pose: "looking up" }, musicMood: "romantic" }), characters: [aarav] });
  for (const must of ["anime key visual", "cel shading", "consistent character design", "pose: looking up", "soft pastel palette", "short black hair", "9:16 vertical"]) assert.ok(p.prompt.includes(must), `prompt has "${must}"`);
  assert.ok(!/photorealistic|lens/.test(p.prompt), "no photography words in an anime prompt");
  assert.ok(p.negativePrompt.includes("photorealistic") && p.negativePrompt.includes("inconsistent character design"));
  assert.notEqual(p.negativePrompt, NEGATIVE.realistic);
});

test("prompts: every shot type is recognised and changes lens and composition", () => {
  const shots = { "extreme close-up on her eyes": "extreme-close-up", "close-up": "close-up", "wide shot": "wide", "establishing aerial": "establishing", "over-the-shoulder": "over-the-shoulder", "low angle": "low-angle", "high angle": "high-angle", "tracking shot following him": "tracking", "": "medium" };
  for (const [angle, want] of Object.entries(shots)) assert.equal(shotType({ camera: { angle } }), want, angle || "default");
  assert.equal(SHOTS.length, 9);
  const lenses = new Set(SHOTS.map((s) => buildImagePrompt({ style: "realistic", scene: scene(), shot: s }).lens));
  assert.ok(lenses.size >= 6, "different shots use different lenses");
});

test("prompts: mood decides the colour grade, and unknown styles are refused", () => {
  assert.match(gradeFor("realistic", { musicMood: "suspense and fear" }), /desaturated teal/);
  assert.match(gradeFor("anime", { musicMood: "romantic" }), /pastel/);
  assert.throws(() => buildImagePrompt({ style: "oil-painting", scene: scene() }), /unknown style/);
});

test("prompts: a character is described with the same words in every scene", () => {
  const a = buildImagePrompt({ style: "realistic", scene: scene(), characters: [aarav] }).prompt, b = buildImagePrompt({ style: "realistic", scene: scene({ sceneId: "scene-004", imagePrompt: "Aarav smiles at a cafe window" }), characters: [aarav] }).prompt;
  assert.ok(a.includes(characterLine(aarav)) && b.includes(characterLine(aarav)));
  const refs = buildReferencePrompts({ style: "anime", profile: aarav, expressions: ["happy", "sad"], views: ["front", "profile"] });
  assert.deepEqual(refs.map((r) => r.role), ["front", "profile", "expression-happy", "expression-sad"]);
  assert.ok(refs.every((r) => r.prompt.includes(characterLine(aarav)) && r.negativePrompt.includes("inconsistent")));
});

test("prompts: the real e02 storyboard produces a prompt for every image scene and adds no story", () => {
  const sb = e02();
  for (const sc of sb.scenes.filter((s) => ["ai-image", "still-animation"].includes(s.visualType))) {
    const p = buildImagePrompt({ style: "realistic", scene: sc });
    assert.ok(p.prompt.startsWith(sc.imagePrompt.slice(0, 40)), `${sc.sceneId} keeps the storyboard's own description first`);
    assert.ok(p.prompt.length <= 1800);
  }
});

// ---------- characters ----------
test("characters: profiles are created once, validated, and survive a restart", () => {
  const dir = tmp("chars"), store = createCharacterStore(dir);
  const p = store.create({ characterId: "aarav", name: "Aarav", ageRange: "adult", visualStyle: "anime", appearance: aarav.appearance });
  assert.equal(p.characterId, "aarav"); assert.ok(p.continuityRules.length >= 3); assert.deepEqual(p.referenceImages, []);
  assert.throws(() => store.create({ characterId: "aarav", name: "Again" }), /already exists/);
  assert.throws(() => store.create({ characterId: "Bad Id", name: "X" }), /lowercase/);
  assert.throws(() => store.create({ characterId: "dhun", name: "Dhun" }), /already exists/, "the mascot id is reserved");
  assert.equal(createCharacterStore(dir).get("aarav").name, "Aarav", "a new store instance reads the saved file");
  assert.equal(store.get("dhun").builtin, true);
});

test("characters: a storyboard's characters become persistent profiles that later episodes reuse", () => {
  const store = createCharacterStore(tmp("chars2")), sb = e02();
  const first = store.syncFromStoryboard(sb, { style: "realistic" });
  assert.deepEqual(first.created, ["sheru"]);
  const next = { ...sb, episodeId: "e05", characters: [{ ...sb.characters[0], appearance: "A completely different description of a man" }] };
  const second = store.syncFromStoryboard(next, { style: "realistic" });
  assert.deepEqual(second.reused, ["sheru"]); assert.equal(second.created.length, 0);
  assert.ok(second.warnings[0].includes("saved profile is used"), "identity is kept and the difference is reported");
  assert.deepEqual(store.get("sheru").episodes, ["e02", "e05"]);
  store.syncFromStoryboard(next, { style: "realistic", adopt: true });
  assert.match(store.get("sheru").description, /completely different/);
});

test("characters: references are mapped per style and chosen by shot; scenes link to characters", () => {
  const store = createCharacterStore(tmp("chars3"));
  store.create({ characterId: "mira", name: "Mira", appearance: { hair: "long hair" } });
  store.addReference("mira", { assetId: "a1", style: "anime", role: "front" });
  store.addReference("mira", { assetId: "a2", style: "anime", role: "three-quarter" });
  store.addReference("mira", { assetId: "a3", style: "realistic", role: "front" });
  store.addReference("mira", { assetId: "a1", style: "anime", role: "front" }); // duplicate ignored
  assert.equal(store.referencesFor("mira", "anime").length, 2);
  assert.equal(store.referencesFor("mira", "realistic").length, 1, "an anime character does not reuse realistic references");
  assert.equal(store.needsReferences("mira", "anime"), false); assert.equal(store.needsReferences("mira", "realistic", 2), true);
  const anime = store.referencesFor("mira", "anime");
  assert.equal(pickReference(anime, "close-up").role, "front"); assert.equal(pickReference(anime, "wide").role, "three-quarter"); assert.equal(pickReference([], "wide"), null);
  const sc = { characterReferences: ["mira", "dhun", "ghost"] };
  assert.deepEqual(store.forScene(sc).map((p) => p.characterId), ["mira"]); assert.deepEqual(store.unknownIn(sc), ["ghost"]);
});

test("characters: multiple characters work, and a story-required change applies from its scene onward only", () => {
  const store = createCharacterStore(tmp("chars4"));
  store.create({ characterId: "a", name: "A", appearance: { clothing: "blue jacket" } }); store.create({ characterId: "b", name: "B", appearance: { clothing: "green kurta" } });
  assert.equal(store.forScene({ characterReferences: ["a", "b"] }).length, 2);
  store.recordChange("a", { episodeId: "e1", sceneId: "scene-004", field: "clothing", value: "red wedding sherwani", reason: "the wedding" });
  assert.equal(store.appearanceAt("a", "e1", "scene-003").appearance.clothing, "blue jacket");
  assert.equal(store.appearanceAt("a", "e1", "scene-004").appearance.clothing, "red wedding sherwani");
  assert.equal(store.appearanceAt("a", "e2", "scene-009").appearance.clothing, "blue jacket", "another episode is unaffected");
  assert.throws(() => store.recordChange("a", { episodeId: "e1", sceneId: "scene-001" }), /field and a value/);
  assert.equal(store.referenceRequests("a", "anime", { expressions: ["happy"], views: ["front"] }).length, 2);
});

// ---------- assets ----------
const png = (file, color = "#336") => sharp({ create: { width: 540, height: 960, channels: 3, background: color } }).png().toFile(file);

test("assets: files are versioned and never overwritten; originals and processed copies stay apart", async () => {
  const lib = createAssetLibrary(tmp("assets"));
  const f1 = lib.fileFor({ episode: "e1", scene: "scene-001", version: lib.nextVersion({ episode: "e1", scene: "scene-001" }) });
  await png(f1);
  const a1 = lib.register({ assetId: "e1-scene-001-v1", role: "scene-image", episodeId: "e1", sceneId: "scene-001", version: 1, file: f1, cacheKey: "k1", provider: "mock", prompt: "p", ai: false, mock: true });
  assert.throws(() => lib.register({ assetId: "e1-scene-001-v1", role: "scene-image", file: f1 }), /never overwritten/);
  assert.equal(lib.nextVersion({ episode: "e1", scene: "scene-001" }), 2);
  const f2 = lib.fileFor({ episode: "e1", scene: "scene-001", version: 2 });
  assert.notEqual(f1, f2);
  assert.throws(() => lib.register({ assetId: "x", file: join(lib.root, "nope.png") }), /missing/);

  const before = readFileSync(a1.file), processed = await lib.processToFrame(a1.assetId);
  assert.ok(processed.processedFile.includes(join("images", "processed")) && a1.file.includes(join("images", "original")));
  assert.deepEqual(Object.values((({ width, height }) => ({ width, height }))(await sharp(processed.processedFile).metadata())), [1080, 1920]);
  assert.ok(readFileSync(a1.file).equals(before), "the original was not touched");
  assert.deepEqual((await sharp(a1.file).metadata()).width, 540);
});

test("assets: metadata, cache lookup and regeneration history", async () => {
  const lib = createAssetLibrary(tmp("assets2")), f = lib.fileFor({ episode: "e1", scene: "scene-002", version: 1 }); await png(f);
  const meta = { assetId: "a-1", role: "scene-image", episodeId: "e1", sceneId: "scene-002", characterIds: ["mira"], provider: "local-sd", model: "m", style: "anime", prompt: "p", width: 540, height: 960, version: 1, file: f, referenceAssetIds: ["r1"], estimatedCostUSD: 0, cacheKey: "KEY" };
  const a = lib.register(meta);
  for (const k of ["assetId", "episodeId", "sceneId", "characterIds", "provider", "model", "style", "prompt", "width", "height", "createdAt", "file", "referenceAssetIds", "estimatedCostUSD", "status"]) assert.ok(k in a, `metadata has ${k}`);
  assert.equal(lib.findByKey("KEY").assetId, "a-1"); assert.equal(lib.findByKey("OTHER"), null);
  const f2 = lib.fileFor({ episode: "e1", scene: "scene-002", version: 2 }); await png(f2, "#633");
  lib.register({ ...meta, assetId: "a-2", version: 2, file: f2, cacheKey: "KEY2" });
  lib.supersede("a-1", "a-2");
  assert.equal(lib.findByKey("KEY"), null, "a superseded asset is no longer served from the cache");
  assert.equal(lib.get("a-1").status, "superseded"); assert.ok(existsSync(lib.get("a-1").file), "but the old file is kept");
  assert.equal(lib.list({ episodeId: "e1", sceneId: "scene-002" }).length, 2);
  assert.deepEqual(lib.list({ characterId: "mira" }).map((x) => x.assetId), ["a-1", "a-2"]);
  assert.equal(lib.episodeCost("e1").images, 2);
});

test("assets: the cache key changes with provider, model, prompt, size, seed and references", () => {
  const base = { provider: "p", model: "m", prompt: "x", width: 1, height: 2, seed: 1, style: "anime", referenceAssetIds: ["r1"] };
  const k = requestKey(base);
  for (const change of [{ provider: "q" }, { model: "n" }, { prompt: "y" }, { width: 9 }, { seed: 2 }, { style: "realistic" }, { referenceAssetIds: ["r2"] }]) assert.notEqual(requestKey({ ...base, ...change }), k, JSON.stringify(change));
  assert.equal(requestKey({ ...base, referenceAssetIds: ["r1"] }), k);
});

test("assets: cleanup is a dry run by default and never touches an active episode", async () => {
  const lib = createAssetLibrary(tmp("assets3")), mk = async (id, ep, status) => { const f = lib.fileFor({ episode: ep, scene: id, version: 1 }); await png(f); lib.register({ assetId: id, role: "scene-image", episodeId: ep, sceneId: id, version: 1, file: f, cacheKey: id }); if (status) lib.update(id, { status }); };
  await mk("old-superseded", "e1", "superseded"); await mk("active-superseded", "e2", "superseded"); await mk("live", "e1");
  const dry = lib.cleanup({ keepEpisodes: ["e2"] });
  assert.equal(dry.dryRun, true); assert.deepEqual(dry.assetIds, ["old-superseded"]); assert.ok(existsSync(lib.get("old-superseded").file), "a dry run deletes nothing");
  lib.cleanup({ keepEpisodes: ["e2"], dryRun: false });
  assert.equal(lib.get("old-superseded"), null); assert.ok(lib.get("active-superseded") && lib.get("live"), "active episode and live assets are kept");
});
