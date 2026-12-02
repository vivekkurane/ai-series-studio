// Backward-compatibility checks: the standard pipeline, the approval gate and publishing must be unchanged by Phase 1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { listPoses } from "../video-engine/scripts/mascot.mjs";

const read = (f) => readFileSync(join(import.meta.dirname, "..", f), "utf8");
const cfg = JSON.parse(read("config.json"));

test("storyboard mode is off by default and uses only free providers", () => {
  assert.equal(cfg.storyboard.enabled, false);
  assert.equal(cfg.storyboard.imageProvider, "mock");
  assert.equal(cfg.storyboard.videoProvider, "mock");
  assert.ok(cfg.storyboard.maxRepairs <= 1, "at most one repair call, never an uncontrolled retry loop");
});

test("the pipeline order keeps the approval gate before publishing, and storyboard sits between style and video", () => {
  const m = read("agent.mjs").match(/const PIPE = \[(.*?)\];/);
  const steps = [...m[1].matchAll(/"(\w+)"/g)].map((x) => x[1]);
  assert.deepEqual(steps, ["research", "hooks", "strategy", "script", "factcheck", "style", "storyboard", "video", "framecheck", "cover", "approval", "publish"]);
  assert.ok(steps.indexOf("approval") < steps.indexOf("publish"));
  assert.ok(steps.indexOf("script") < steps.indexOf("storyboard") && steps.indexOf("storyboard") < steps.indexOf("video"));
  const plan = read("agent.mjs").match(/const PLAN = PIPE\.slice\(0, (\d+)\)/);
  assert.equal(steps[+plan[1] - 1], "style", "the cheap plan command still stops after style");
});

test("the publish step still requires an approved episode", () => {
  const agent = read("agent.mjs");
  assert.match(agent, /if \(step === "approval" && !s\.approved\)/, "the run stops at approval until it is approved");
  assert.match(read("agents.mjs"), /requireApproval/);
});

test("the standard renderer is untouched and still exports render()", async () => {
  const src = read("video-engine/scripts/render.mjs");
  assert.match(src, /export async function render\(ep\)/);
  assert.ok(!/storyboard/i.test(src), "render.mjs knows nothing about storyboards");
  assert.ok(!/storyboard/i.test(read("video-engine/scripts/make-voice.mjs")));
});

test("the video step keeps the standard path and only branches when a storyboard was made", () => {
  const src = read("agents.mjs");
  assert.match(src, /if \(s\.storyboardFile && existsSync\(s\.storyboardFile\)\) return videoFromStoryboard\(s\)/);
  assert.match(src, /const \{ render \} = await import\(pathToFileURL\(join\(P\(\), "scripts\/render\.mjs"\)\)\.href\)/, "the standard render call is still there");
});

test("a failed storyboard falls back to the standard renderer and changes nothing existing", () => {
  const src = read("agents.mjs");
  assert.match(src, /fallbackOnError === false\) throw e/);
  assert.match(src, /Using the standard renderer; nothing existing was changed/);
  assert.ok(cfg.storyboard.fallbackOnError === true);
});

test("storyboard output goes to its own folder so existing videos are never overwritten", () => {
  assert.match(read("video-engine/scripts/storyboard.mjs"), /join\(out, ep, "storyboard"\)/);
});

test("youtube, telegram and the oauth files were not changed by this phase", () => {
  for (const f of ["lib/youtube.mjs", "lib/telegram.mjs"]) assert.ok(existsSync(join(import.meta.dirname, "..", f)));
  assert.ok(!/storyboard/i.test(read("lib/youtube.mjs")) && !/storyboard/i.test(read("lib/telegram.mjs")));
});

test("the mascot keeps its four poses and can be extended with more", () => {
  const poses = listPoses();
  for (const p of ["happy", "surprised", "dance", "think"]) assert.ok(poses.includes(p));
});

test("secrets are not touched: .env stays out of git", () => {
  assert.match(read(".gitignore"), /^\.env$/m);
});
