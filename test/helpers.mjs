// Shared test helpers: fake voice files (generated tones, no network), sample scripts and storyboards.
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { assembleStoryboard } from "../video-engine/scripts/storyboard.mjs";

export const tmp = (name = "aisx") => mkdtempSync(join(tmpdir(), name + "-"));

export const SCRIPT = {
  slug: "test-episode",
  title: "AI से टेस्ट एपिसोड",
  lines: ["क्या AI अब खुद फिल्में बना सकता है?", "[twenty twenty six|2026] में यह सच हो रहा है।", "एक नया टूल सिर्फ़ एक प्रॉम्प्ट से वीडियो बनाता है।", "लेकिन असली सवाल यह है: कौन इसे चलाएगा?", "आपकी राय क्या है?"],
};

// One short tone per script line, so scene timing can be checked against real files.
export function fakeVoice(dir, seconds = [1.2, 1.0, 1.4, 1.1, 0.9]) {
  mkdirSync(dir, { recursive: true });
  seconds.forEach((s, i) => {
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `sine=frequency=${300 + i * 60}:duration=${s}`, "-c:a", "libmp3lame", join(dir, `line-${String(i).padStart(2, "0")}.mp3`)]);
  });
  writeFileSync(join(dir, "timing.json"), JSON.stringify({ voice: "test", durations: seconds }));
  return seconds;
}

export function plan(types = ["motion-graphics", "ai-image", "ai-image"]) {
  const scene = (first, last, visualType, extra = {}) => ({
    firstLine: first, lastLine: last, visualType, visualDescription: `scene ${first}-${last}`,
    imagePrompt: "cinematic wide shot of a futuristic studio, volumetric light", negativePrompt: "distorted faces, text, watermark",
    camera: { angle: "wide shot", movement: "slow push in" }, lighting: "soft key light", environment: "futuristic studio",
    characterReferences: [], animation: { type: "subtle-motion", instructions: "" }, transition: "fade", soundEffects: [], musicMood: "curious", continuityNotes: "", ...extra,
  });
  return {
    visualStyle: "test-style", characters: [],
    scenes: [
      scene(0, 1, types[0], { motion: { headline: "AI बना रहा है फिल्में", stats: [{ label: "2024", value: 20 }, { label: "2026", value: 80 }] } }),
      scene(2, 3, types[1]),
      scene(4, 4, types[2]),
    ],
  };
}

export function sampleStoryboard({ contentType = "ai-news", types, seconds, episodeId = "e99" } = {}) {
  const lineSeconds = seconds || [1.2, 1.0, 1.4, 1.1, 0.9];
  return { lineSeconds, ...assembleStoryboard({ episodeId, title: SCRIPT.title, contentType, pillar: "AI Trends & Technology", lines: SCRIPT.lines, lineSeconds, plan: plan(types) }) };
}
