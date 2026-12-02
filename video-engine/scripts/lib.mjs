// Shared helpers for the video-engine engine.
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const OUT = join(ROOT, "out");
export const FONT = "C:/Windows/Fonts/mangalb.ttf"; // Devanagari (Hindi) bold font
export const VOICE = process.env.VOICE_NAME || "hi-IN-SwaraNeural";
export const SIZE = { w: 1080, h: 1920 };
const PALETTE = ["0x0f766e", "0x115e59", "0x134e4a", "0x0e7490", "0x155e75", "0x1e3a8a"];

export const colorFor = (i) => PALETTE[i % PALETTE.length];

// "[spoken|SHOWN]" -> spoken for the voice, SHOWN on screen. Plain text is used for both.
export function splitMarkup(line) {
  const spoken = line.replace(/\[([^|\]]+)\|([^\]]+)\]/g, "$1");
  const shown = line.replace(/\[([^|\]]+)\|([^\]]+)\]/g, "$2");
  return { spoken, shown };
}

// Word-wrap for on-screen text.
export function wrap(text, max = 22) {
  const words = text.split(/\s+/).filter(Boolean), lines = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > max && cur) { lines.push(cur); cur = w; }
    else cur = (cur + " " + w).trim();
  }
  if (cur) lines.push(cur);
  return lines.join("\n");
}

export function readScript(ep) {
  const S = JSON.parse(readFileSync(join(ROOT, "src/scripts.json"), "utf8"));
  if (!S[ep]) throw new Error(`episode ${ep} not in src/scripts.json`);
  return S[ep];
}

export function duration(file) {
  const out = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" });
  return parseFloat(out.trim());
}

export function ff(args) {
  execFileSync("ffmpeg", ["-y", "-v", "error", ...args], { cwd: ROOT, stdio: ["ignore", "inherit", "inherit"] });
}

export const exists = (p) => existsSync(p);
