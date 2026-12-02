import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { checkImageFile, checkEpisode, perceptualHash, hamming } from "../video-engine/scripts/image-quality.mjs";
import { planMotion, animateImage, registerAnimator, listAnimators, MOTIONS, overlayFile } from "../video-engine/scripts/image-animation.mjs";
import { tmp } from "./helpers.mjs";
import { sharp, e02 } from "./p2-helpers.mjs";

const flat = (file, w = 1080, h = 1920, color = "#445") => sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toFile(file);
const busy = async (file, w = 1080, h = 1920, seed = 1) => {
  const dots = Array.from({ length: 40 }, (_, i) => `<circle cx="${(i * 97 * seed) % w}" cy="${(i * 211 * seed) % h}" r="${20 + ((i * seed) % 60)}" fill="hsl(${(i * 47 * seed) % 360},70%,55%)"/>`).join("");
  await sharp(Buffer.from(`<svg width="${w}" height="${h}"><rect width="100%" height="100%" fill="#223"/>${dots}</svg>`)).png().toFile(file);
};
const probe = (f) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=width,height,codec_name:format=duration", "-of", "json", f], { encoding: "utf8" }));

// ---------- quality ----------
test("quality: a good image passes; a flat colour, a missing, a truncated and a corrupt file are caught with exact reasons", async () => {
  const dir = tmp("q"), good = join(dir, "good.png"), blank = join(dir, "blank.png"), tiny = join(dir, "tiny.png"), corrupt = join(dir, "corrupt.png");
  await busy(good); await flat(blank); writeFileSync(tiny, "x"); writeFileSync(corrupt, Buffer.alloc(5000, 7));
  const g = await checkImageFile(good, { exact: true }); assert.equal(g.ok, true, g.errors.join(";")); assert.deepEqual([g.info.width, g.info.height], [1080, 1920]);
  assert.match((await checkImageFile(blank)).errors.join(), /blank or a single flat colour/);
  assert.match((await checkImageFile(join(dir, "nope.png"))).errors.join(), /missing/);
  assert.match((await checkImageFile(tiny)).errors.join(), /empty or truncated|cannot be read/);
  assert.match((await checkImageFile(corrupt)).errors.join(), /cannot be read/);
});

test("quality: resolution and aspect ratio are checked", async () => {
  const dir = tmp("q2"), wide = join(dir, "wide.png"), small = join(dir, "small.png"), ok = join(dir, "ok.png");
  await busy(wide, 1920, 1080); await busy(small, 100, 100); await busy(ok, 576, 1024);
  const w = await checkImageFile(wide); assert.ok(w.warnings.join().includes("not 9:16"));
  assert.match((await checkImageFile(small)).errors.join(), /very small/);
  const exact = await checkImageFile(ok, { exact: true }); assert.match(exact.errors.join(), /expected exactly 1080x1920, got 576x1024/);
  assert.equal((await checkImageFile(ok)).ok, true, "576x1024 is 9:16, so only the exact check objects");
});

test("quality: duplicates are found by appearance, and different images are not confused", async () => {
  const dir = tmp("q3"), a = join(dir, "a.png"), b = join(dir, "b.png"), c = join(dir, "c.png");
  await busy(a, 1080, 1920, 1); await sharp(a).resize(540, 960).png().toFile(b); await busy(c, 1080, 1920, 7);
  assert.ok(hamming(await perceptualHash(a), await perceptualHash(b)) <= 2, "same picture at another size");
  assert.ok(hamming(await perceptualHash(a), await perceptualHash(c)) > 2, "a different picture");
});

test("quality: episode check reports the exact scene and problem, and never claims perfection", async () => {
  const dir = tmp("q4"), f1 = join(dir, "1.png"), f2 = join(dir, "2.png"), f3 = join(dir, "3.png");
  await busy(f1, 1080, 1920, 1); await busy(f2, 1080, 1920, 1); await busy(f3, 1080, 1920, 5);
  const plan = { scenes: [
    { sceneId: "scene-001", usesAI: true, expectsReferences: true, referenceAssetIds: [] },
    { sceneId: "scene-002", usesAI: true, referenceAssetIds: [] }, { sceneId: "scene-003", usesAI: true, referenceAssetIds: [] },
    { sceneId: "scene-004", usesAI: true }, { sceneId: "scene-005", usesAI: false } ] };
  const assets = { "scene-001": { assetId: "a1", file: f1, processedFile: f1, ai: true, style: "realistic" }, "scene-002": { assetId: "a2", file: f2, processedFile: f2, mock: true, style: "realistic" },
    "scene-003": { assetId: "a3", file: f3, processedFile: f3, ai: true, style: "anime" } };
  const r = await checkEpisode({ plan, assets, style: "realistic" });
  assert.equal(r.ok, false);
  assert.ok(r.errors.includes('scene-003: this image was made in "anime" style but the episode uses "realistic"'));
  assert.ok(r.errors.includes("scene-004: no image was produced for this scene"));
  assert.ok(r.warnings.some((w) => w.startsWith("scene-001: characters appear here but no reference images exist")));
  assert.ok(r.warnings.some((w) => w.startsWith("scene-002: this is a placeholder (mock) image")));
  assert.ok(r.warnings.some((w) => w.includes("scene-002: looks almost identical to scene-001")), "duplicates are flagged");
  assert.equal(r.scenes.find((s) => s.sceneId === "scene-005").ok, true, "scenes the standard renderer draws need no image");
  assert.match(r.disclaimer, /do not judge visual quality/);
  const strict = await checkEpisode({ plan: { scenes: [plan.scenes[1]] }, assets: { "scene-002": assets["scene-002"] }, style: "realistic", requireRealImages: true });
  assert.ok(strict.errors.some((e) => /real AI images are required/.test(e)));
  const fb = await checkEpisode({ plan: { scenes: [plan.scenes[1]] }, assets: { "scene-002": { ...assets["scene-002"], mock: false, fallback: true } }, style: "realistic" });
  assert.ok(fb.warnings.some((w) => /procedural background was used instead of an AI image/.test(w)));
});

// ---------- animation ----------
const sc = (o = {}) => ({ sceneId: "s", camera: { movement: "" }, musicMood: "", lighting: "", animation: {}, ...o });

test("animation: the storyboard's camera move is respected, and the mood chooses the rest", () => {
  assert.equal(planMotion({ scene: sc({ camera: { movement: "pull back slowly" } }) }).name, "pull-out");
  assert.equal(planMotion({ scene: sc({ camera: { movement: "pan left" } }) }).name, "pan-left");
  assert.equal(planMotion({ scene: sc({ camera: { movement: "static" } }) }).name, "still");
  const romantic = planMotion({ scene: sc({ musicMood: "romantic and tender" }), style: "anime" });
  assert.ok(romantic.overlays.includes("particles-petals") && romantic.overlays.includes("light-leak"));
  const suspense = planMotion({ scene: sc({ musicMood: "suspense, ominous" }) });
  assert.ok(suspense.overlays.includes("vignette") && suspense.speed < 1, "suspense is slower and darker");
  const music = planMotion({ scene: sc({ musicMood: "beat-driven chorus" }) });
  assert.equal(music.name, "parallax"); assert.ok(music.overlays.includes("particles-sparkle"));
  assert.ok(MOTIONS.includes(music.name));
});

test("animation: effects can be switched off, and consecutive scenes never repeat the same move", () => {
  assert.notEqual(planMotion({ scene: sc({ musicMood: "beat chorus" }), options: { parallax: false } }).name, "parallax");
  assert.ok(!planMotion({ scene: sc({ musicMood: "romantic" }), options: { particles: false } }).overlays.some((o) => o.startsWith("particles")));
  let prev = null; const names = [];
  for (let i = 0; i < 8; i++) { const m = planMotion({ scene: sc({ camera: { movement: "slow push in" } }), index: i, previous: prev }); names.push(m.name); prev = m; }
  assert.ok(names.every((n, i) => i === 0 || n !== names[i - 1]), `no repeats: ${names.join(", ")}`);
  assert.ok(new Set(names).size >= 3, "a variety of moves");
});

test("animation: the real e02 storyboard gets varied motion instead of one zoom for every scene", () => {
  let prev = null; const used = [];
  e02().scenes.filter((s) => ["ai-image", "still-animation"].includes(s.visualType)).forEach((s, i) => { const m = planMotion({ scene: s, index: i, previous: prev }); used.push(m.name); prev = m; });
  assert.ok(used.length >= 3 && new Set(used).size >= 3, used.join(", "));
});

test("animation: stills become 1080x1920 clips of the right length, with every motion type and overlay", { timeout: 240000 }, async () => {
  const dir = tmp("an"), img = join(dir, "still.png"), cache = join(dir, "cache"); await busy(img);
  for (const motion of [{ name: "push-in", overlays: [], speed: 1 }, { name: "pan-right", overlays: ["particles-petals", "light-leak"], speed: 1 }, { name: "parallax", overlays: ["particles-sparkle", "vignette"], speed: 1 }]) {
    const out = join(dir, `${motion.name}.mp4`);
    await animateImage({ imageFile: img, duration: 1.2, motion, outFile: out, style: motion.name === "parallax" ? "anime" : "realistic", cacheDir: cache });
    const p = probe(out), v = p.streams[0];
    assert.deepEqual([v.width, v.height, v.codec_name], [1080, 1920, "h264"], motion.name);
    assert.ok(Math.abs(parseFloat(p.format.duration) - 1.2) < 0.15, `${motion.name} duration ${p.format.duration}`);
  }
  assert.equal(await overlayFile("particles-dust", cache), await overlayFile("particles-dust", cache), "sprites are drawn once and reused");
  await assert.rejects(overlayFile("particles-lava", cache), /unknown overlay/);
});

test("animation: the animator is replaceable, which is how a real image-to-video model will be added", async () => {
  assert.deepEqual(listAnimators().includes("ffmpeg"), true);
  const dir = tmp("an2"), img = join(dir, "s.png"); await busy(img);
  registerAnimator("fake-i2v", async ({ outFile }) => { writeFileSync(outFile, "fake"); return outFile; });
  assert.equal(await animateImage({ animator: "fake-i2v", imageFile: img, duration: 1, motion: {}, outFile: join(dir, "x.mp4") }), join(dir, "x.mp4"));
  await assert.rejects(animateImage({ animator: "nope", imageFile: img, duration: 1, motion: {}, outFile: "x" }), /unknown animator/);
  await assert.rejects(animateImage({ imageFile: join(dir, "missing.png"), duration: 1, motion: {}, outFile: "x" }), /image not found/);
});
