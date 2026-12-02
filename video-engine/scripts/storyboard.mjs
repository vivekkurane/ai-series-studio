// Storyboard: turns a Hindi script + real voice timings + a visual plan into a validated scene-by-scene production plan.
// The model only supplies visual decisions. Narration, subtitles and durations come from the script and the voice files.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { OUT, splitMarkup } from "./lib.mjs";
import { directionFor, directionText } from "./direction.mjs";

export const PAD = 0.35; // silence after each narration line (same value render.mjs uses)
export const storyboardDir = (ep, out = OUT) => join(out, ep, "storyboard");
export const storyboardFile = (ep, out = OUT) => join(storyboardDir(ep, out), "storyboard.json");

const VISUAL_TYPES = ["motion-graphics", "ai-image", "still-animation", "character-animation", "video-clip", "mascot", "audio-reactive"];
const TRANSITIONS = ["cut", "fade", "dissolve", "smooth-cinematic-cut", "whip", "zoom"];
const str = { type: "string" };

// JSON Schema for what the model returns (the visual plan only).
export function planSchema() {
  return {
    type: "object", required: ["scenes"],
    properties: {
      visualStyle: str,
      characters: { type: "array", items: { type: "object", required: ["id", "name", "appearance"], properties: { id: str, name: str, kind: str, appearance: str, wardrobe: str, referencePose: str } } },
      scenes: {
        type: "array",
        items: {
          type: "object", required: ["firstLine", "lastLine", "visualType", "visualDescription"],
          properties: {
            firstLine: { type: "integer" }, lastLine: { type: "integer" },
            visualType: { type: "string", enum: VISUAL_TYPES }, visualDescription: str,
            imagePrompt: str, videoPrompt: str, negativePrompt: str,
            camera: { type: "object", properties: { angle: str, movement: str } },
            lighting: str, environment: str,
            characterReferences: { type: "array", items: str },
            animation: { type: "object", properties: { type: str, instructions: str, pose: str } },
            motion: { type: "object", properties: { headline: str, stats: { type: "array", items: { type: "object", required: ["label", "value"], properties: { label: str, value: { type: "number" } } } } } },
            transition: { type: "string", enum: TRANSITIONS },
            soundEffects: { type: "array", items: str }, musicMood: str, continuityNotes: str,
          },
        },
      },
    },
  };
}

// Values for prompts/storyboard.md
export function promptVars({ title, topic, contentType, pillar, lines, lineSeconds }) {
  const numbered = lines.map((l, i) => `${i} [${(lineSeconds[i] + PAD).toFixed(1)}s]: ${splitMarkup(l).shown}`).join("\n");
  return {
    title, topic: topic || "", pillar: pillar || "", contentType, lineCount: lines.length,
    totalSeconds: (lineSeconds.reduce((a, b) => a + b, 0) + PAD * lines.length).toFixed(1),
    direction: directionText(contentType), script: numbered,
  };
}

const trimTo = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");

// Merge the visual plan with the real narration and timings into the final storyboard.
export function assembleStoryboard({ episodeId, title, contentType, pillar, lines, lineSeconds, plan, pad = PAD }) {
  const dir = directionFor(contentType);
  const adjustments = [];
  const scenes = (plan.scenes || []).map((p, i) => {
    const a = Math.max(0, Math.trunc(p.firstLine)), b = Math.max(a, Math.trunc(p.lastLine));
    let visualType = p.visualType;
    if (!dir.allowed.includes(visualType)) { adjustments.push(`scene ${i + 1}: ${visualType} is not used for ${contentType}, changed to ${dir.preferred}`); visualType = dir.preferred; }
    let duration = 0;
    for (let l = a; l <= b && l < lines.length; l++) duration += lineSeconds[l] + pad;
    const spoken = [], shown = [];
    for (let l = a; l <= b && l < lines.length; l++) { const m = splitMarkup(lines[l]); spoken.push(m.spoken); shown.push(m.shown); }
    const scene = {
      sceneId: `scene-${String(i + 1).padStart(3, "0")}`,
      lineRange: [a, b],
      duration: +duration.toFixed(2),
      narration: spoken.join(" "),
      subtitle: shown.join(" "),
      visualType,
      visualDescription: trimTo(p.visualDescription, 600),
      camera: { angle: trimTo(p.camera?.angle, 80) || "medium shot", movement: trimTo(p.camera?.movement, 80) || "slow push in" },
      lighting: trimTo(p.lighting, 200), environment: trimTo(p.environment, 300),
      characterReferences: (p.characterReferences || []).map((c) => String(c).toLowerCase().trim()).filter(Boolean),
      animation: { type: trimTo(p.animation?.type, 60) || "subtle-motion", instructions: trimTo(p.animation?.instructions, 300), ...(p.animation?.pose ? { pose: trimTo(p.animation.pose, 30) } : {}) },
      transition: TRANSITIONS.includes(p.transition) ? p.transition : "cut",
      soundEffects: (p.soundEffects || []).map((x) => trimTo(x, 80)).filter(Boolean),
      musicMood: trimTo(p.musicMood, 80), continuityNotes: trimTo(p.continuityNotes, 300),
    };
    if (p.imagePrompt) scene.imagePrompt = trimTo(p.imagePrompt, 1200);
    if (p.videoPrompt) scene.videoPrompt = trimTo(p.videoPrompt, 800);
    if (p.negativePrompt) scene.negativePrompt = trimTo(p.negativePrompt, 400);
    if (p.motion && (p.motion.headline || p.motion.stats?.length)) scene.motion = { ...(p.motion.headline ? { headline: trimTo(p.motion.headline, 80) } : {}), ...(p.motion.stats?.length ? { stats: p.motion.stats.slice(0, 5) } : {}) };
    return scene;
  });
  const total = scenes.reduce((s, x) => s + x.duration, 0);
  scenes.forEach((sc) => (sc.subtitles = subtitleCues(sc, lines, lineSeconds, pad)));
  const sb = {
    schemaVersion: 1, episodeId, title, contentType, pillar: pillar || undefined,
    visualStyle: dir.visualStyle,
    ...(plan.visualStyle ? { styleNotes: trimTo(plan.visualStyle, 400) } : {}),
    aspectRatio: "9:16", resolution: "1080x1920", language: "Hindi",
    totalSeconds: +total.toFixed(2),
    characters: (plan.characters || []).map((c) => ({ ...c, id: String(c.id).toLowerCase().trim() })),
    scenes,
  };
  return { storyboard: sb, adjustments };
}

// One subtitle cue per narration line, timed inside the scene, so long narration never piles up in one block.
export function subtitleCues(sc, lines, lineSeconds, pad = PAD) {
  const cues = []; let t = 0;
  for (let l = sc.lineRange[0]; l <= sc.lineRange[1] && l < lines.length; l++) {
    const len = lineSeconds[l] + pad;
    cues.push({ text: splitMarkup(lines[l]).shown, start: +t.toFixed(2), end: +(t + len).toFixed(2) });
    t += len;
  }
  return cues;
}
// Older storyboard files have no cues: add them without changing anything else.
export function withSubtitles(sb, lines, lineSeconds, pad = PAD) {
  for (const sc of sb.scenes) if (!sc.subtitles?.length) sc.subtitles = subtitleCues(sc, lines, lineSeconds, pad);
  return sb;
}

export function saveStoryboard(sb, out = OUT) {
  const dir = storyboardDir(sb.episodeId, out);
  mkdirSync(dir, { recursive: true });
  const file = storyboardFile(sb.episodeId, out);
  writeFileSync(file, JSON.stringify(sb, null, 2));
  return file;
}
export const loadStoryboard = (file) => JSON.parse(readFileSync(file, "utf8"));
export const hasStoryboard = (ep, out = OUT) => existsSync(storyboardFile(ep, out));
