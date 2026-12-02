// Manual regression check: with storyboard mode OFF (the default) the standard pipeline path must work exactly as before.
// Uses a throwaway episode id (e97) and removes it afterwards. Needs internet for the Hindi voice. Makes no Claude call and uploads nothing.
//   node dev/legacy-regression.mjs
import { readFileSync, writeFileSync, existsSync, rmSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as A from "../agents.mjs";
import { cfg } from "../lib/store.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const scriptsFile = join(ROOT, "video-engine/src/scripts.json");
const before = readFileSync(scriptsFile, "utf8");
const EP = "e97";
const notes = [];
const s = { episode: EP, script: { slug: "regression-check", title: "रिग्रेशन टेस्ट", lines: ["यह एक छोटा टेस्ट है।", "पुराना रेंडरर अब भी काम करता है।"] }, topic: { topic: "regression", pillar: "AI Trends & Technology" },
  style: { name: "box-world", flags: {} }, note: (m) => { notes.push(m); console.log("  " + m); }, save() {}, mark() {} };
let failed = false;
const check = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failed = true; };

try {
  check(cfg().storyboard.enabled === false, "storyboard mode is off by default");
  await A.storyboard(s);
  check(!s.storyboardFile && notes.some((n) => n.includes("storyboard: off")), "storyboard step does nothing when off");
  await A.video(s);
  check(existsSync(s.videoFile) && s.videoFile.includes(`${EP}-regression-check.mp4`) && !s.videoFile.includes("storyboard"), "standard video step renders out/<ep>/<ep>-<slug>.mp4");
  check(statSync(s.videoFile).size > 10000, "the video is not empty");
  await A.framecheck(s);
  check(s.frameChecked === true && existsSync(join(ROOT, "video-engine/out", EP, "review.jpg")), "standard framecheck builds the contact sheet");
  check(existsSync(s.coverFile), "the standard cover image is produced");
  check(!existsSync(join(ROOT, "video-engine/out", EP, "storyboard")), "no storyboard folder is created in standard mode");
} catch (e) { console.error("ERROR", e.message); failed = true; }
finally {
  writeFileSync(scriptsFile, before); // remove the throwaway episode
  rmSync(join(ROOT, "video-engine/out", EP), { recursive: true, force: true });
  rmSync(join(ROOT, "video-engine/out/tmp", EP), { recursive: true, force: true });
}
console.log(failed ? "\nREGRESSION CHECK FAILED" : "\nStandard path OK");
process.exit(failed ? 1 : 0);
