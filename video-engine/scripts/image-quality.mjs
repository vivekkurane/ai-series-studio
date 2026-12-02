// Visual quality checks. They catch broken, empty, duplicate, mislabelled or mismatched images.
// They do NOT judge beauty or guarantee a good picture: a human still approves the video.
import { existsSync, statSync } from "node:fs";
import sharp from "sharp";

const ASPECT = 9 / 16;

// A tiny perceptual hash: 8x8 greyscale, each pixel above or below the mean. Equal hashes mean visually near-identical images.
export async function perceptualHash(file) {
  const { data } = await sharp(file).resize(8, 8, { fit: "fill" }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const mean = data.reduce((a, b) => a + b, 0) / data.length;
  return [...data].map((v) => (v > mean ? "1" : "0")).join("");
}
export const hamming = (a, b) => [...a].reduce((n, c, i) => n + (c !== b[i] ? 1 : 0), 0);

export async function checkImageFile(file, { width = 1080, height = 1920, exact = false, minSide = 256 } = {}) {
  const errors = [], warnings = [], info = {};
  if (!file || !existsSync(file)) return { ok: false, errors: ["the image file is missing"], warnings, info };
  if (statSync(file).size < 1024) errors.push("the image file is empty or truncated (under 1 KB)");
  let meta;
  try { meta = await sharp(file, { failOn: "error" }).metadata(); await sharp(file).stats(); } catch (e) { return { ok: false, errors: [...errors, `the image cannot be read: ${String(e.message).slice(0, 120)}`], warnings, info }; }
  Object.assign(info, { width: meta.width, height: meta.height, format: meta.format });
  if (meta.width < minSide || meta.height < minSide) errors.push(`the image is very small (${meta.width}x${meta.height})`);
  if (exact && (meta.width !== width || meta.height !== height)) errors.push(`expected exactly ${width}x${height}, got ${meta.width}x${meta.height}`);
  else if (Math.abs(meta.width / meta.height - ASPECT) > 0.02) warnings.push(`aspect ratio ${(meta.width / meta.height).toFixed(3)} is not 9:16, so the frame will crop it`);
  const stats = await sharp(file).stats();
  info.contrast = +(stats.channels.slice(0, 3).reduce((s, c) => s + c.stdev, 0) / 3).toFixed(1);
  if (info.contrast < 2) errors.push("the image is blank or a single flat colour");
  info.hash = await perceptualHash(file);
  return { ok: errors.length === 0, errors, warnings, info };
}

// Checks one episode's planned scenes against the assets made for them.
//   plan.scenes[]  : { sceneId, usesAI, characters: [{id}], referenceAssetIds, expectsReferences }
//   assets         : { [sceneId]: asset record (from the asset library) }
export async function checkEpisode({ plan, assets, style, requireRealImages = false }) {
  const scenes = [], hashes = [];
  for (const sc of plan.scenes) {
    const errors = [], warnings = [], a = assets[sc.sceneId];
    if (!sc.usesAI) { scenes.push({ sceneId: sc.sceneId, ok: true, errors, warnings, note: "drawn by the standard renderer, no generated image needed" }); continue; }
    if (!a) { scenes.push({ sceneId: sc.sceneId, ok: false, errors: ["no image was produced for this scene"], warnings }); continue; }
    const file = a.processedFile || a.file;
    const r = await checkImageFile(file, { exact: !!a.processedFile });
    errors.push(...r.errors); warnings.push(...r.warnings);
    if (a.status === "failed") errors.push(`generation failed: ${a.error || "unknown error"}`);
    for (const l of a.limitations || []) warnings.push(`provider limitation: ${l}`);
    if (a.mock) warnings.push("this is a placeholder (mock) image, not an AI-generated one");
    if (a.fallback) warnings.push("no image provider was available: a procedural background was used instead of an AI image");
    if ((a.mock || a.fallback) && requireRealImages) errors.push("real AI images are required (requireRealImages) but this scene has a placeholder");
    if (a.style && style && a.style !== style) errors.push(`this image was made in "${a.style}" style but the episode uses "${style}"`);
    if (sc.expectsReferences && !(sc.referenceAssetIds || []).length) warnings.push("characters appear here but no reference images exist, so consistency relies on the text description only");
    if (r.info.hash) {
      const twin = hashes.find((h) => hamming(h.hash, r.info.hash) <= 2 && h.assetId !== a.assetId);
      if (twin) warnings.push(`looks almost identical to ${twin.sceneId}`);
      hashes.push({ sceneId: sc.sceneId, assetId: a.assetId, hash: r.info.hash });
    }
    scenes.push({ sceneId: sc.sceneId, ok: errors.length === 0, errors, warnings, info: r.info });
  }
  const errors = scenes.flatMap((s) => s.errors.map((e) => `${s.sceneId}: ${e}`)), warnings = scenes.flatMap((s) => s.warnings.map((w) => `${s.sceneId}: ${w}`));
  return { ok: errors.length === 0, scenes, errors, warnings, disclaimer: "Automatic checks catch broken or mismatched files. They do not judge visual quality; review the video before approving." };
}
