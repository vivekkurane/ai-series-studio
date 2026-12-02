// A simple original mascot, "Dhun", in four poses. Drawn as SVG, rendered to PNG with sharp.
import sharp from "sharp";
import { mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { OUT } from "./lib.mjs";

const W = 420, H = 520;

// Pick a pose from the line's tone: questions think, surprise and "Nope" react, dance words move.
export function poseFor(line) {
  const t = line.toLowerCase();
  if (/\?\s*$|\?/.test(line) && !/!/.test(line)) return "think";
  if (/nope|clunk|!|\bwow\b|pe\b.*zameen/.test(t)) return "surprised";
  if (/dance|step|ghoom|pair|ghuma|haath|uchhal|kood|jao/.test(t)) return "dance";
  return "happy";
}

const arms = {
  happy: `<path d="M120 300 Q80 360 92 430" /><path d="M300 300 Q340 360 328 430" />`,
  surprised: `<path d="M120 290 Q70 220 72 150" /><path d="M300 290 Q350 220 348 150" />`,
  dance: `<path d="M120 300 Q60 240 80 150" /><path d="M300 300 Q360 240 340 150" />`,
  think: `<path d="M120 300 Q90 360 130 300" /><path d="M300 300 Q350 300 240 215" />`,
};
const mouth = {
  happy: `<path d="M170 240 Q210 280 250 240" fill="none" stroke="#7c2d12" stroke-width="10" stroke-linecap="round"/>`,
  surprised: `<ellipse cx="210" cy="250" rx="22" ry="28" fill="#7c2d12"/>`,
  dance: `<path d="M165 236 Q210 296 255 236 Z" fill="#7c2d12"/>`,
  think: `<path d="M180 262 Q210 252 240 262" fill="none" stroke="#7c2d12" stroke-width="9" stroke-linecap="round"/>`,
};
const legs = {
  happy: `<path d="M180 470 L172 510 M240 470 L248 510" />`,
  surprised: `<path d="M180 470 L172 510 M240 470 L248 510" />`,
  dance: `<path d="M180 470 L150 505 M240 470 L272 500" />`,
  think: `<path d="M180 470 L172 510 M240 470 L248 510" />`,
};

export function svgFor(pose) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<g stroke="#0f172a" stroke-width="12" stroke-linecap="round" fill="none">${arms[pose]}${legs[pose]}</g>
<rect x="128" y="290" width="164" height="190" rx="46" fill="#f97316" stroke="#0f172a" stroke-width="10"/>
<circle cx="210" cy="180" r="110" fill="#fde68a" stroke="#0f172a" stroke-width="10"/>
<ellipse cx="160" cy="215" rx="18" ry="12" fill="#f9a8d4"/><ellipse cx="260" cy="215" rx="18" ry="12" fill="#f9a8d4"/>
<circle cx="172" cy="170" r="${pose === "surprised" ? 20 : 14}" fill="#0f172a"/>
<circle cx="248" cy="170" r="${pose === "surprised" ? 20 : 14}" fill="#0f172a"/>
${pose === "think" ? `<path d="M226 140 Q250 128 268 140" fill="none" stroke="#0f172a" stroke-width="8" stroke-linecap="round"/>` : ""}
${mouth[pose]}
</svg>`;
}

// Cached PNG per pose.
export async function posePng(pose) {
  const dir = join(OUT, "tmp", "characters");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${pose}.png`);
  if (!existsSync(file)) await sharp(Buffer.from(svgFor(pose))).png().toFile(file);
  return file;
}
