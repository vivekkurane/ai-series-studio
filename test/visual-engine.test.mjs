import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderStoryboard } from "../video-engine/scripts/visual-engine.mjs";
import { checkStoryboard } from "../lib/quality-manager.mjs";
import { tmp, fakeVoice, sampleStoryboard } from "./helpers.mjs";

const probe = (f) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json", f], { encoding: "utf8" }));

test("visual engine renders a mixed storyboard to a 1080x1920 video with narration, and reuses scenes on a second run", { timeout: 300000 }, async () => {
  const out = tmp("ve"), voiceDir = join(out, "e99", "voice");
  const seconds = fakeVoice(voiceDir);
  const { storyboard } = sampleStoryboard({ contentType: "dhun-mascot", types: ["mascot", "motion-graphics", "audio-reactive"], seconds });
  storyboard.scenes[0].animation.pose = "dance";
  const ledgerFile = join(out, "usage.json");

  const check = checkStoryboard(storyboard, { episodeId: "e99", lineCount: 5, lineSeconds: seconds, padSeconds: 0.35 });
  assert.ok(check.valid, check.errors.join("; "));

  const r = await renderStoryboard({ storyboard, slug: "test-episode", voiceDir, outDir: out, ledgerFile, log: () => {} });
  const p = probe(r.videoFile);
  const v = p.streams.find((s) => s.codec_type === "video");
  assert.equal(`${v.width}x${v.height}`, "1080x1920");
  assert.ok(p.streams.some((s) => s.codec_type === "audio"), "has narration audio");
  const expected = seconds.reduce((a, b) => a + b, 0) + 0.35 * seconds.length;
  assert.ok(Math.abs(parseFloat(p.format.duration) - expected) < 0.6, `duration ${p.format.duration} vs voice ${expected}`);
  for (const f of [r.coverFile, r.reviewFile, r.assetsFile]) assert.ok(existsSync(f), `${f} exists`);
  assert.ok(r.scenes.every((s) => !s.reused));

  const again = await renderStoryboard({ storyboard, slug: "test-episode", voiceDir, outDir: out, ledgerFile, log: () => {} });
  assert.ok(again.scenes.every((s) => s.reused), "second run reuses every scene");
  const usage = JSON.parse(readFileSync(ledgerFile, "utf8"));
  assert.ok(Object.values(usage.providers).every((row) => row.estimatedCostUSD === 0), "mock and local providers cost nothing");
});

test("only the selected scene is regenerated", { timeout: 300000 }, async () => {
  const out = tmp("ve2"), voiceDir = join(out, "e99", "voice");
  const seconds = fakeVoice(voiceDir);
  const { storyboard } = sampleStoryboard({ types: ["motion-graphics", "ai-image", "ai-image"], seconds });
  const base = { storyboard, slug: "t", voiceDir, outDir: out, ledgerFile: join(out, "u.json"), log: () => {} };
  await renderStoryboard(base);
  storyboard.scenes[1].imagePrompt = "a completely different image prompt";
  const r = await renderStoryboard({ ...base, only: ["scene-002"] });
  assert.deepEqual(r.scenes.map((s) => s.reused), [true, false, true]);
});
