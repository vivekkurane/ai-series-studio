import { test } from "node:test";
import assert from "node:assert/strict";
import { checkStoryboard, validateSchema, loadStoryboardSchema, checkAssets, assertValid } from "../lib/quality-manager.mjs";
import { sampleStoryboard, SCRIPT } from "./helpers.mjs";

const ctxFor = (seconds, extra = {}) => ({ episodeId: "e99", lineCount: SCRIPT.lines.length, lineSeconds: seconds, padSeconds: 0.35, ...extra });
const fresh = (opts) => { const { storyboard, lineSeconds } = sampleStoryboard(opts); return { sb: structuredClone(storyboard), ctx: ctxFor(lineSeconds) }; };
const failsWith = (res, text) => assert.ok(!res.valid && res.errors.some((e) => e.includes(text)), `expected an error containing "${text}", got: ${res.errors.join(" | ") || "none"}`);

test("a well-formed storyboard passes", () => {
  const { sb, ctx } = fresh();
  const r = checkStoryboard(sb, ctx);
  assert.ok(r.valid, r.errors.join("; "));
});

test("schema checker reports type, enum, required and range problems with paths", () => {
  const schema = loadStoryboardSchema();
  const errs = validateSchema(schema, { schemaVersion: 0, episodeId: "", contentType: "movie", scenes: [] });
  assert.ok(errs.some((e) => e.includes("$.contentType")), "bad enum");
  assert.ok(errs.some((e) => e.includes("$.schemaVersion")), "below minimum");
  assert.ok(errs.some((e) => e.includes("$.visualStyle") && e.includes("required")), "missing field");
  assert.ok(errs.some((e) => e.includes("$.scenes") && e.includes("at least 1")), "empty scenes");
  assert.deepEqual(validateSchema({ type: "object" }, []), ["$: expected object, got array"]);
});

test("wrong episode id is rejected", () => { const { sb, ctx } = fresh(); sb.episodeId = "e12"; failsWith(checkStoryboard(sb, ctx), "does not match the run's episode"); });
test("invalid visual type (scene type) is rejected", () => { const { sb, ctx } = fresh(); sb.scenes[0].visualType = "hologram"; failsWith(checkStoryboard(sb, ctx), "visualType"); });
test("invalid scene id is rejected", () => { const { sb, ctx } = fresh(); sb.scenes[1].sceneId = "scene-007"; failsWith(checkStoryboard(sb, ctx), "scene ids must run in order"); });
test("duplicate scene ids are rejected", () => { const { sb, ctx } = fresh(); sb.scenes[2].sceneId = "scene-001"; failsWith(checkStoryboard(sb, ctx), "duplicate"); });
test("zero or negative duration is rejected", () => { const { sb, ctx } = fresh(); sb.scenes[0].duration = 0; failsWith(checkStoryboard(sb, ctx), "duration"); sb.scenes[0].duration = -2; failsWith(checkStoryboard(sb, ctx), "duration"); });

test("scene durations must match the real voice-over", () => {
  const { sb, ctx } = fresh();
  sb.scenes[0].duration += 5;
  failsWith(checkStoryboard(sb, ctx), "does not match its voice-over");
  const total = fresh(); total.sb.scenes.forEach((s) => (s.duration *= 1.4));
  failsWith(checkStoryboard(total.sb, total.ctx), "voice-over is");
});

test("every script line must be covered once, in order", () => {
  const { sb, ctx } = fresh(); sb.scenes[1].lineRange = [3, 3];
  failsWith(checkStoryboard(sb, ctx), "must be covered once");
  const short = fresh(); short.sb.scenes.pop();
  failsWith(checkStoryboard(short.sb, short.ctx), "script has 5 lines");
});

test("required prompts are enforced per visual type", () => {
  const a = fresh(); a.sb.scenes[1].imagePrompt = ""; failsWith(checkStoryboard(a.sb, a.ctx), "needs an imagePrompt");
  const b = fresh({ contentType: "cinematic-story", types: ["still-animation", "video-clip", "still-animation"] });
  b.sb.scenes[1].videoPrompt = ""; failsWith(checkStoryboard(b.sb, b.ctx), "needs a videoPrompt");
  const c = fresh(); c.sb.scenes[0].motion = {}; c.sb.scenes[0].subtitle = ""; failsWith(checkStoryboard(c.sb, c.ctx), "motion.headline");
});

test("output must be 9:16 at 1080x1920", () => {
  const { sb, ctx } = fresh(); sb.aspectRatio = "16:9"; sb.resolution = "1920x1080";
  failsWith(checkStoryboard(sb, ctx), "9:16");
});

test("character references must exist, and recurring characters need a real description", () => {
  const { sb, ctx } = fresh();
  sb.scenes[1].characterReferences = ["ravi"];
  failsWith(checkStoryboard(sb, ctx), 'unknown character "ravi"');
  sb.characters = [{ id: "ravi", name: "Ravi", appearance: "tall" }];
  sb.scenes[0].characterReferences = ["ravi"];
  const r = checkStoryboard(sb, ctx);
  assert.ok(r.valid, r.errors.join("; "));
  assert.ok(r.warnings.some((w) => w.includes("continuity risk")), "short appearance is flagged");
  sb.scenes[0].characterReferences = ["dhun"]; // the built-in mascot needs no definition
  sb.scenes[1].characterReferences = ["dhun"];
  sb.characters = [];
  assert.ok(checkStoryboard(sb, ctx).valid);
});

test("missing assets are reported before rendering", () => {
  const { sb } = fresh();
  const r = checkAssets(sb, { "scene-001": ["Z:/does/not/exist.mp4"] });
  assert.ok(!r.valid);
  assert.ok(r.errors.some((e) => e.includes("missing asset")) && r.errors.some((e) => e.includes("no assets were produced")));
});

test("assertValid throws so invalid data cannot continue", () => {
  const { sb, ctx } = fresh(); sb.episodeId = "wrong";
  assert.throws(() => assertValid(checkStoryboard(sb, ctx)), /failed validation/);
});

test("an over-long video is rejected", () => {
  const { sb, ctx } = fresh(); ctx.maxSeconds = 3;
  failsWith(checkStoryboard(sb, ctx), "longer than");
});
