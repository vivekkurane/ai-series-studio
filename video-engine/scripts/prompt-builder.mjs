// Turns a storyboard scene into an image prompt for one of two styles: realistic cinematic or anime.
// The storyboard is the source of truth: its imagePrompt and descriptions are used as written. This module only adds
// technical direction (shot, lens, light, grade, style) and the characters' fixed appearance. It never invents story content.

export const STYLES = ["realistic", "anime"];

export const NEGATIVE = {
  realistic: "distorted face, deformed hands, extra fingers, extra limbs, unnatural proportions, inconsistent character, different clothing, cartoon, anime, illustration, painting, text, subtitles, watermark, logo, signature, blurry, low quality, oversaturated, plastic skin",
  anime: "photorealistic, 3d render, realistic skin pores, distorted face, extra fingers, bad anatomy, extra limbs, inconsistent character design, different hairstyle, different outfit, text, subtitles, watermark, logo, signature, blurry, low quality, muddy colours",
};

// Which style does an episode use? One style per episode, never mixed.
export function resolveStyle(storyboard, override = "auto") {
  if (STYLES.includes(override)) return override;
  const text = `${storyboard.visualStyle || ""} ${storyboard.styleNotes || ""}`.toLowerCase();
  if (/anime|manga|cel[- ]shad|animated|cartoon/.test(text)) return "anime";
  if (/realistic|photoreal|cinematic|documentary/.test(text) && storyboard.contentType !== "animation-music") return "realistic";
  switch (storyboard.contentType) {
    case "animation-music": case "dhun-mascot": return "anime";
    default: return "realistic"; // ai-news, cinematic-story
  }
}

// Words that pull a prompt toward the other style; used to warn, not to rewrite the storyboard.
export function styleConflicts(scenes, style) {
  const bad = style === "anime" ? /\b(photorealistic|photo-realistic|realistic photo|35mm film)\b/i : /\b(anime|manga|cel[- ]shaded|cartoon)\b/i;
  return scenes.filter((s) => bad.test(`${s.imagePrompt || ""} ${s.visualDescription || ""}`)).map((s) => s.sceneId);
}

export const SHOTS = ["extreme-close-up", "close-up", "medium", "wide", "establishing", "over-the-shoulder", "low-angle", "high-angle", "tracking"];

export function shotType(scene) {
  const t = `${scene.camera?.angle || ""} ${scene.camera?.movement || ""} ${scene.visualDescription || ""}`.toLowerCase();
  if (/extreme close|macro|eyes only|detail shot/.test(t)) return "extreme-close-up";
  if (/over[- ]the[- ]shoulder|\bots\b/.test(t)) return "over-the-shoulder";
  if (/low[- ]angle|from below|looking up/.test(t)) return "low-angle";
  if (/high[- ]angle|from above|bird|overhead|top[- ]down/.test(t)) return "high-angle";
  if (/establishing|aerial|skyline|panorama/.test(t)) return "establishing";
  if (/tracking|follow|dolly beside|steadicam/.test(t)) return "tracking";
  if (/close[- ]?up|\bcu\b|portrait|face/.test(t)) return "close-up";
  if (/wide|long shot|full shot|landscape/.test(t)) return "wide";
  return "medium";
}

const SHOT_TEXT = {
  "extreme-close-up": "extreme close-up on a single detail, very shallow depth of field",
  "close-up": "close-up framing the face and shoulders, shallow depth of field",
  "medium": "medium shot from the waist up, subject in the centre-left third",
  "wide": "wide shot showing the whole subject within the environment",
  "establishing": "wide establishing shot that shows the whole location and its scale",
  "over-the-shoulder": "over-the-shoulder shot, one character's shoulder in the foreground, the other in focus",
  "low-angle": "low-angle shot looking up at the subject, conveying power",
  "high-angle": "high-angle shot looking down on the subject",
  "tracking": "tracking-style composition with leading lines and room ahead of the subject",
};
const LENS = { "extreme-close-up": "100mm macro lens", "close-up": "85mm lens, f/1.8", "medium": "50mm lens, f/2.8", "wide": "24mm lens, f/5.6", "establishing": "16mm wide-angle lens", "over-the-shoulder": "50mm lens, f/2", "low-angle": "28mm lens", "high-angle": "35mm lens", "tracking": "35mm lens, steadicam look" };
const COMPOSITION = { "extreme-close-up": "centred detail, strong subject separation", "close-up": "eyes on the upper third line", "medium": "rule of thirds", "wide": "balanced foreground, midground and background", "establishing": "symmetrical or leading lines toward the focal point", "over-the-shoulder": "layered foreground and subject", "low-angle": "strong vertical lines, subject dominant", "high-angle": "subject small against the ground pattern", "tracking": "leading lines and negative space in front" };

export function compositionFor(shot) { return COMPOSITION[shot] || COMPOSITION.medium; }
export function lensFor(shot) { return LENS[shot] || LENS.medium; }

// Mood words in the storyboard decide the colour grade. Unknown moods fall back to a neutral grade.
const GRADES = [
  [/romantic|love|tender|warm|sweet/, { realistic: "warm golden colour grade, soft glow, gentle highlights", anime: "soft pastel palette, warm pink and peach tones, dreamy glow" }],
  [/suspense|mystery|tense|dark|fear|thriller/, { realistic: "desaturated teal and amber grade, low-key lighting, deep shadows", anime: "dark blue and violet palette, high contrast, ominous rim light" }],
  [/hope|inspir|motivat|triumph|uplift/, { realistic: "golden-hour grade, rich warm highlights, clean contrast", anime: "bright sunrise palette, golden light, saturated sky" }],
  [/sad|melanchol|emotional|grief|lonely/, { realistic: "muted cool grade, soft diffused light", anime: "cool blue palette, rain-washed light, gentle bokeh" }],
  [/tech|ai|futur|cyber|digital|news/, { realistic: "cool cyan and deep navy grade, crisp contrast, subtle neon accents", anime: "neon cyan and magenta palette, glowing interface lights" }],
  [/energ|fun|playful|beat|dance|party|curious/, { realistic: "vivid saturated grade, punchy contrast", anime: "bold saturated palette, bright rim light, sparkles" }],
];
export function gradeFor(style, scene) {
  const text = `${scene.musicMood || ""} ${scene.lighting || ""} ${scene.continuityNotes || ""}`.toLowerCase();
  const hit = GRADES.find(([re]) => re.test(text));
  return hit ? hit[1][style] : style === "anime" ? "balanced vibrant anime palette" : "natural cinematic colour grade, balanced contrast";
}
export function moodFor(scene) { return (scene.musicMood || scene.lighting || "neutral").split(/[,.;]/)[0].trim().toLowerCase() || "neutral"; }

// One line describing a character's fixed look. Same wording in every scene they appear in.
export function characterLine(profile) {
  const a = profile.appearance || {};
  const parts = [a.face, a.hair && `hair: ${a.hair}`, a.eyes && `eyes: ${a.eyes}`, a.body, a.clothing && `wearing ${a.clothing}`, a.features, a.colorPalette && `palette ${a.colorPalette}`].filter(Boolean);
  const text = parts.length ? parts.join(", ") : profile.description || "";
  return `${profile.name}: ${text}`.slice(0, 420);
}

// The prompt for one scene. `characters` are the profiles of the characters in this scene.
export function buildImagePrompt({ style = "realistic", scene, characters = [], shot, notes = "" }) {
  if (!STYLES.includes(style)) throw new Error(`unknown style "${style}" (use realistic or anime)`);
  const s = shot || shotType(scene);
  const base = (scene.imagePrompt || scene.visualDescription || "").trim();
  const light = scene.lighting ? `${scene.lighting}` : style === "realistic" ? "natural cinematic lighting" : "soft anime lighting";
  const env = scene.environment ? `Setting: ${scene.environment}.` : "";
  const chars = characters.length ? `Characters (keep identical in every scene): ${characters.map(characterLine).join(" | ")}.` : "";
  const cont = scene.continuityNotes ? `Continuity: ${scene.continuityNotes}` : "";
  const technical = style === "realistic"
    ? [`photorealistic cinematic still`, SHOT_TEXT[s], `shot on ${LENS[s]}`, `composition: ${COMPOSITION[s]}`, `lighting: ${light}`, gradeFor(style, scene), "natural skin texture, realistic proportions, film grain, 9:16 vertical frame"]
    : [`anime key visual, clean line art, cel shading`, SHOT_TEXT[s], `composition: ${COMPOSITION[s]}`, `lighting: ${light}`, gradeFor(style, scene), `${scene.animation?.pose ? "pose: " + scene.animation.pose + ", " : ""}expressive eyes, consistent character design, detailed background, 9:16 vertical frame`];
  const prompt = [base, env, chars, cont, notes, technical.join(", ")].filter(Boolean).join(" ").replace(/\s+/g, " ").trim().slice(0, 1800);
  const negative = [NEGATIVE[style], scene.negativePrompt].filter(Boolean).join(", ");
  return { prompt, negativePrompt: negative, shot: s, lens: LENS[s], composition: COMPOSITION[s], grade: gradeFor(style, scene), style };
}

// Reference-sheet prompts for one character in one style.
export function buildReferencePrompts({ style, profile, expressions = ["happy", "sad"], views = ["front", "three-quarter", "profile"] }) {
  const look = characterLine(profile);
  const head = style === "anime" ? "anime character design reference sheet, clean line art, cel shading, plain light background" : "photorealistic character reference portrait, studio lighting, plain neutral background";
  const out = [];
  for (const v of views) out.push({ role: v, prompt: `${head}, ${v === "front" ? "front view, facing the camera, neutral expression" : v === "profile" ? "side profile view, neutral expression" : "three-quarter view, neutral expression"}. ${look}. Full head and shoulders visible, the same person in every view.` });
  for (const e of expressions) out.push({ role: `expression-${e}`, expression: e, prompt: `${head}, front view, ${e} expression. ${look}. Same person, same hairstyle and clothing.` });
  return out.map((o) => ({ ...o, negativePrompt: NEGATIVE[style], style }));
}
