// Manual end-to-end check of storyboard mode on an EXISTING episode's script. Not part of the automated tests (it makes one Claude call).
//   node dev/storyboard-e2e.mjs e02 ["AI Trends & Technology"]
// Runs: storyboard step -> video step (visual engine, mock providers) -> framecheck. It never runs cover, approval or publish,
// never touches the run records in data/runs, and writes only to video-engine/out/<episode>/storyboard/.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as A from "../agents.mjs";
import { cfg } from "../lib/store.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const [ep = "e02", pillar = "AI Trends & Technology"] = process.argv.slice(2);
const scripts = JSON.parse(readFileSync(join(ROOT, "video-engine/src/scripts.json"), "utf8"));
if (!scripts[ep]) { console.error(`episode ${ep} is not in video-engine/src/scripts.json`); process.exit(1); }

cfg().storyboard.enabled = true; // this process only, config.json is not changed
const s = { episode: ep, script: scripts[ep], topic: { topic: scripts[ep].title, pillar }, style: { name: "box-world", flags: {} }, log: [],
  note: (m) => console.log("  " + m), save() {}, mark() {} };

console.log(`Storyboard mode on ${ep}: "${s.script.title}" (${s.script.lines.length} lines, pillar: ${pillar})`);
if (process.argv.includes("--reuse")) { // rebuild from the saved storyboard without a new Claude call
  const SB = await import("../video-engine/scripts/storyboard.mjs");
  const file = SB.storyboardFile(ep, join(ROOT, "video-engine/out"));
  const voice = JSON.parse(readFileSync(join(ROOT, "video-engine/out", ep, "voice", "timing.json"), "utf8")).durations;
  const saved = SB.withSubtitles(SB.loadStoryboard(file), s.script.lines, voice);
  s.storyboardFile = SB.saveStoryboard(saved, join(ROOT, "video-engine/out"));
} else await A.storyboard(s);
if (!s.storyboardFile) { console.error("no storyboard was made"); process.exit(1); }
const sb = JSON.parse(readFileSync(s.storyboardFile, "utf8"));
console.log(`\ncontent type: ${sb.contentType} | style: ${sb.visualStyle} | ${sb.scenes.length} scenes | ${sb.totalSeconds}s`);
for (const sc of sb.scenes) console.log(`  ${sc.sceneId}  lines ${sc.lineRange.join("-")}  ${String(sc.duration).padStart(5)}s  ${sc.visualType.padEnd(18)} ${sc.camera?.angle} / ${sc.camera?.movement} | ${sc.transition}`);
console.log("characters:", sb.characters.map((c) => c.id).join(", ") || "(none besides the mascot)");
await A.video(s);
await A.framecheck(s);
console.log(`\nvideo:  ${s.videoFile}\ncover:  ${s.coverFile}\nreview: ${s.reviewFile}\nstoryboard: ${s.storyboardFile}`);
