// Contact sheet for review: one frame per scene, tiled into out/review/<ep>.jpg
// Usage: node scripts/sheet.mjs e41
import { mkdirSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { OUT, ff } from "./lib.mjs";

export function buildSheet(ep) {
  const tmp = join(OUT, "tmp", ep);
  const scenes = readdirSync(tmp).filter((f) => /^scene-\d+\.mp4$/.test(f)).sort();
  if (!scenes.length) throw new Error(`no scenes found for ${ep} in ${tmp}; run render first`);
  // one still per scene, from 0.5 s in, numbered frame-00.png, frame-01.png, ...
  scenes.forEach((f, i) => {
    const n = String(i).padStart(2, "0");
    ff(["-ss", "0.5", "-i", join("out/tmp", ep, f).replace(/\\/g, "/"), "-frames:v", "1", join("out/tmp", ep, `frame-${n}.png`).replace(/\\/g, "/")]);
  });
  const cols = Math.min(6, scenes.length), rows = Math.ceil(scenes.length / cols);
  mkdirSync(join(OUT, ep), { recursive: true });
  const sheet = join(OUT, ep, "review.jpg");
  ff(["-start_number", "0", "-i", join("out/tmp", ep, "frame-%02d.png").replace(/\\/g, "/"),
      "-vf", `scale=270:480,tile=${cols}x${rows}:padding=8:margin=8:color=black`, "-frames:v", "1", "-q:v", "3", sheet.replace(/\\/g, "/")]);
  if (!existsSync(sheet)) throw new Error("contact sheet was not written");
  console.log(`sheet ${ep}: ${scenes.length} scenes -> ${sheet}`);
  return sheet;
}

if (process.argv[1] && process.argv[1].endsWith("sheet.mjs")) {
  const ep = process.argv[2];
  if (!ep) { console.error("usage: node scripts/sheet.mjs <episode>"); process.exit(1); }
  try { buildSheet(ep); } catch (e) { console.error(e.message); process.exit(1); }
}
