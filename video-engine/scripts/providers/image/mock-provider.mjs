// Mock provider: free placeholder "AI image" so the whole pipeline can be tested without spending money.
// It draws the scene's palette, a subject silhouette and the first words of the prompt, clearly marked MOCK.
import sharp from "sharp";
import { ImageProvider } from "./image-provider.mjs";
import { backgroundSvg } from "./local-provider.mjs";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const words = (s, from, to) => esc(String(s || "").split(/\s+/).slice(from, to).join(" "));

export class MockImageProvider extends ImageProvider {
  get name() { return "mock"; }
  get isAI() { return false; }   // a placeholder, never presented as a generated image
  get isMock() { return true; }
  async render(req) {
    const { width: w, height: h } = req;
    const base = backgroundSvg({ width: w, height: h, palette: req.palette, seed: req.seed ?? 0, grid: false }).replace("</svg>", "");
    const label = req.label || "scene";
    const svg = `${base}
<ellipse cx="${w / 2}" cy="${h * 0.62}" rx="${w * 0.28}" ry="${h * 0.2}" fill="#000" opacity="0.28"/>
<circle cx="${w / 2}" cy="${h * 0.46}" r="${w * 0.14}" fill="#ffffff" opacity="0.14"/>
<rect x="${w * 0.08}" y="${h * 0.08}" width="${w * 0.84}" height="90" rx="20" fill="#000" opacity="0.45"/>
<text x="${w / 2}" y="${h * 0.08 + 62}" font-family="Arial, sans-serif" font-size="44" font-weight="700" fill="#ffd27a" text-anchor="middle">MOCK IMAGE · ${esc(label)}</text>
<text x="${w / 2}" y="${h * 0.3}" font-family="Arial, sans-serif" font-size="40" fill="#ffffff" opacity="0.9" text-anchor="middle">${words(req.prompt, 0, 6)}</text>
<text x="${w / 2}" y="${h * 0.3 + 56}" font-family="Arial, sans-serif" font-size="40" fill="#ffffff" opacity="0.9" text-anchor="middle">${words(req.prompt, 6, 12)}</text>
</svg>`;
    await sharp(Buffer.from(svg)).png().toFile(req.outFile);
  }
}
