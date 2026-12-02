import { test } from "node:test";
import assert from "node:assert/strict";
import { assembleStoryboard, promptVars, planSchema, PAD } from "../video-engine/scripts/storyboard.mjs";
import { contentTypeFor, directionFor, DIRECTIONS, CONTENT_TYPES, directionText } from "../video-engine/scripts/direction.mjs";
import { checkStoryboard } from "../lib/quality-manager.mjs";
import { SCRIPT, plan, sampleStoryboard } from "./helpers.mjs";

test("narration, subtitles and durations come from the script and the voice, not from the model", () => {
  const { storyboard: sb, lineSeconds } = sampleStoryboard();
  assert.equal(sb.scenes.length, 3, "scene count follows the plan, it is not fixed");
  const s1 = sb.scenes[0];
  assert.equal(s1.duration, +(lineSeconds[0] + lineSeconds[1] + 2 * PAD).toFixed(2));
  assert.ok(s1.narration.includes("twenty twenty six"), "the voice reads the spoken form of [spoken|SHOWN]");
  assert.ok(s1.subtitle.includes("2026") && !s1.subtitle.includes("twenty twenty six"), "the screen shows the written form");
  assert.equal(sb.aspectRatio, "9:16");
  assert.equal(sb.resolution, "1080x1920");
  assert.equal(sb.language, "Hindi");
  assert.equal(sb.totalSeconds, +sb.scenes.reduce((a, s) => a + s.duration, 0).toFixed(2));
});

test("scenes cover every script line, and the storyboard passes validation", () => {
  const { storyboard: sb, lineSeconds } = sampleStoryboard();
  assert.deepEqual(sb.scenes.map((s) => s.lineRange), [[0, 1], [2, 3], [4, 4]]);
  const r = checkStoryboard(sb, { episodeId: "e99", lineCount: SCRIPT.lines.length, lineSeconds, padSeconds: PAD });
  assert.ok(r.valid, r.errors.join("; "));
});

test("a visual type that does not suit the content type is replaced and reported", () => {
  const p = plan(["video-clip", "ai-image", "ai-image"]); // video-clip is not used for ai-news
  const { storyboard, adjustments } = assembleStoryboard({ episodeId: "e99", title: "t", contentType: "ai-news", lines: SCRIPT.lines, lineSeconds: [1, 1, 1, 1, 1], plan: p });
  assert.equal(storyboard.scenes[0].visualType, directionFor("ai-news").preferred);
  assert.equal(adjustments.length, 1);
});

test("each content type gets its own visual direction", () => {
  assert.equal(CONTENT_TYPES.length, 4);
  const styles = new Set(CONTENT_TYPES.map((t) => directionFor(t).visualStyle));
  assert.equal(styles.size, 4, "four different visual styles");
  assert.ok(directionFor("ai-news").allowed.includes("motion-graphics"));
  assert.ok(!directionFor("ai-news").allowed.includes("video-clip"));
  assert.ok(directionFor("cinematic-story").allowed.includes("video-clip"));
  assert.ok(directionFor("animation-music").allowed.includes("audio-reactive"));
  assert.deepEqual(directionFor("dhun-mascot").allowed.slice(0, 1), ["mascot"]);
  assert.match(directionText("cinematic-story"), /characters\[\]/);
  assert.match(directionText("ai-news"), /motion\.headline/);
  assert.match(directionText("animation-music"), /parallax/i);
  assert.match(directionText("dhun-mascot"), /dhun/);
  for (const t of CONTENT_TYPES) assert.ok(DIRECTIONS[t].rules.length >= 4);
});

test("the strategy pillar chooses the content type", () => {
  assert.equal(contentTypeFor("AI Trends & Technology"), "ai-news");
  assert.equal(contentTypeFor("Cinematic AI Videos"), "cinematic-story");
  assert.equal(contentTypeFor("AI Music"), "animation-music");
  assert.equal(contentTypeFor("Creative Entertainment"), "dhun-mascot");
  assert.equal(contentTypeFor("AI Creations & Experiments"), "dhun-mascot");
  assert.equal(contentTypeFor(""), "ai-news");
});

test("subtitles follow each narration line inside its scene, so long narration never piles up", () => {
  const { storyboard: sb, lineSeconds } = sampleStoryboard();
  for (const sc of sb.scenes) {
    const [a, b] = sc.lineRange;
    assert.equal(sc.subtitles.length, b - a + 1, "one cue per narration line");
    assert.equal(sc.subtitles[0].start, 0);
    assert.ok(sc.subtitles.every((c, i, all) => c.end > c.start && (i === 0 || c.start >= all[i - 1].end - 0.01)), "cues are in order and do not overlap");
    assert.ok(Math.abs(sc.subtitles.at(-1).end - sc.duration) < 0.05, "the last cue ends with the scene");
  }
  const withMarkup = sb.scenes[0].subtitles[1].text;
  assert.ok(withMarkup.includes("2026") && !withMarkup.includes("twenty"), "cues show the written form");
});

test("a storyboard made before subtitle cues existed can be upgraded without changing anything else", async () => {
  const { withSubtitles } = await import("../video-engine/scripts/storyboard.mjs");
  const { storyboard: sb, lineSeconds } = sampleStoryboard();
  const old = structuredClone(sb); old.scenes.forEach((s) => delete s.subtitles);
  const upgraded = withSubtitles(old, SCRIPT.lines, lineSeconds);
  assert.deepEqual(upgraded.scenes.map((s) => s.subtitles), sb.scenes.map((s) => s.subtitles));
  assert.equal(upgraded.scenes[0].visualType, sb.scenes[0].visualType);
});

test("the model's long style description becomes notes and the label stays short", () => {
  const p = plan(); p.visualStyle = "dark navy with cyan highlights ".repeat(8);
  const { storyboard } = assembleStoryboard({ episodeId: "e99", title: "t", contentType: "ai-news", lines: SCRIPT.lines, lineSeconds: [1, 1, 1, 1, 1], plan: p });
  assert.equal(storyboard.visualStyle, "tech-news-motion");
  assert.ok(storyboard.styleNotes.length > 50);
});

test("character continuity data is carried into the storyboard", () => {
  const p = plan(["ai-image", "ai-image", "ai-image"]);
  p.characters = [{ id: "Meera", name: "Meera", kind: "human", appearance: "28-year-old woman, long black hair, red saree, small gold nose ring, warm brown eyes" }];
  p.scenes.forEach((s) => (s.characterReferences = ["MEERA"]));
  const { storyboard } = assembleStoryboard({ episodeId: "e99", title: "t", contentType: "cinematic-story", lines: SCRIPT.lines, lineSeconds: [1, 1, 1, 1, 1], plan: p });
  assert.equal(storyboard.characters[0].id, "meera");
  assert.ok(storyboard.scenes.every((s) => s.characterReferences[0] === "meera"));
});

test("the prompt variables list every line with its voice length, and the plan schema is valid", () => {
  const v = promptVars({ title: "t", topic: "x", contentType: "ai-news", pillar: "p", lines: SCRIPT.lines, lineSeconds: [1.2, 1, 1.4, 1.1, 0.9] });
  assert.equal(v.lineCount, 5);
  assert.match(v.script, /^0 \[1\.[56]s\]/); // 1.2 s of voice plus the pause (float rounding)
  assert.ok(v.script.includes("2026"), "uses the on-screen form of the text");
  const schema = planSchema();
  assert.deepEqual(schema.required, ["scenes"]);
  assert.ok(schema.properties.scenes.items.properties.visualType.enum.includes("audio-reactive"));
});
