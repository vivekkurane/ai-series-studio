// Dhun mascot poses. The four built-in poses live in characters.mjs and are untouched.
// Extra poses and expressions: drop an SVG (420x520) named after the pose into video-engine/src/poses/, for example excited.svg.
import sharp from "sharp";
import { existsSync, readdirSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT, OUT } from "./lib.mjs";
import { posePng, poseFor } from "./characters.mjs";

export const BUILTIN_POSES = ["happy", "surprised", "dance", "think"];
export const POSE_DIR = join(ROOT, "src", "poses");

export function listPoses(dir = POSE_DIR) {
  const extra = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".svg")).map((f) => f.slice(0, -4)) : [];
  return [...new Set([...BUILTIN_POSES, ...extra])];
}

// Returns a PNG path for the pose. Unknown poses fall back to a built-in pose chosen from the narration.
export async function mascotPose(pose, { fallbackText = "", dir = POSE_DIR, out = OUT } = {}) {
  const name = String(pose || "").toLowerCase().trim();
  const svg = join(dir, `${name}.svg`);
  if (name && !BUILTIN_POSES.includes(name) && existsSync(svg)) {
    const folder = join(out, "tmp", "characters");
    mkdirSync(folder, { recursive: true });
    const file = join(folder, `ext-${name}.png`);
    if (!existsSync(file)) await sharp(svg).resize(420, 520, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toFile(file);
    return file;
  }
  return posePng(BUILTIN_POSES.includes(name) ? name : poseFor(fallbackText));
}
