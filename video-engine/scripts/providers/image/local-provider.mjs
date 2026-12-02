// Local provider: free, offline, procedural artwork (gradients, grid, soft light orbs) in the content type's palette.
// Used for motion-graphics and mascot backgrounds. It does not interpret the prompt.
import sharp from "sharp";
import { createHash } from "node:crypto";
import { ImageProvider } from "./image-provider.mjs";

const rng = (seed) => { let s = parseInt(createHash("sha1").update(String(seed)).digest("hex").slice(0, 8), 16) || 1; return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296; };

export function backgroundSvg({ width, height, palette = ["#0e0a1e", "#2b1f5c", "#ff9f1c", "#60a5fa"], seed = 0, grid = true }) {
  const r = rng(seed + palette.join(""));
  const orbs = Array.from({ length: 9 }, () => {
    const x = Math.round(r() * width), y = Math.round(r() * height), rad = Math.round(120 + r() * 380);
    const c = palette[2 + Math.floor(r() * (palette.length - 2))] || palette[2];
    return `<circle cx="${x}" cy="${y}" r="${rad}" fill="${c}" opacity="${(0.06 + r() * 0.12).toFixed(2)}"/>`;
  }).join("");
  const lines = grid ? Array.from({ length: 14 }, (_, i) => `<line x1="0" y1="${i * (height / 14)}" x2="${width}" y2="${i * (height / 14)}" stroke="#ffffff" stroke-opacity="0.05"/>`).join("") : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${palette[0]}"/><stop offset="1" stop-color="${palette[1]}"/></linearGradient>
<filter id="b"><feGaussianBlur stdDeviation="40"/></filter></defs>
<rect width="100%" height="100%" fill="url(#g)"/><g filter="url(#b)">${orbs}</g>${lines}</svg>`;
}

export class LocalImageProvider extends ImageProvider {
  get name() { return "local"; }
  get isAI() { return false; }   // procedural artwork
  get isLocal() { return true; }
  async render(req) {
    const svg = backgroundSvg({ width: req.width, height: req.height, palette: req.palette, seed: req.seed ?? 0 });
    await sharp(Buffer.from(svg)).png().toFile(req.outFile);
  }
}
