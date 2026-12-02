// Visual direction per content type. The storyboard prompt receives the rules for ONE type,
// and the assembler uses `allowed` / `preferred` so a news video never gets a cinematic-story treatment.

export const CONTENT_TYPES = ["ai-news", "cinematic-story", "animation-music", "dhun-mascot"];

export const DIRECTIONS = {
  "ai-news": {
    label: "AI News and Technology",
    visualStyle: "tech-news-motion",
    allowed: ["motion-graphics", "ai-image", "still-animation", "audio-reactive"],
    preferred: "motion-graphics",
    palette: ["#0e0a1e", "#2b1f5c", "#ff9f1c", "#60a5fa"],
    rules: [
      "Animated headlines: put the key claim of each scene in motion.headline (short, 3 to 7 words).",
      "Use dynamic typography and bold technology-themed backgrounds.",
      "When a number or comparison is stated, use motion.stats (label and numeric value) so a chart can be drawn.",
      "Use ai-image or still-animation for cinematic technology visuals (chips, data centres, robots, interfaces).",
      "Use only licensed or AI-generated visuals. Never describe real logos, real people or news footage.",
      "Camera: slow push-ins and gentle pans, clean lighting, high contrast.",
    ],
  },
  "cinematic-story": {
    label: "Cinematic AI Stories",
    visualStyle: "realistic-cinematic",
    allowed: ["ai-image", "still-animation", "video-clip"],
    preferred: "still-animation",
    palette: ["#0b0b12", "#3b2a1a", "#d98e32", "#7aa2c7"],
    rules: [
      "Define every recurring character in characters[] with a detailed, fixed appearance and wardrobe, and reuse the same id in every scene they appear.",
      "Mix wide shots, medium shots and close-ups. Vary the camera movement (dolly in, pan, crane, handheld).",
      "Describe depth and atmosphere: foreground, background, haze, dust, rain, light shafts.",
      "Emotional lighting that follows the story: golden hour for hope, cold blue for fear, low-key for mystery.",
      "Use video-clip for the 2 or 3 most important moments only. Everything else is still-animation (a still image with camera movement).",
      "Transitions should feel natural: smooth-cinematic-cut or dissolve.",
    ],
  },
  "animation-music": {
    label: "Animation and Music",
    visualStyle: "anime-music-video",
    allowed: ["ai-image", "still-animation", "character-animation", "audio-reactive"],
    preferred: "still-animation",
    palette: ["#14102e", "#6d28d9", "#f472b6", "#fcd34d"],
    rules: [
      "Anime-style characters with a fixed reference (hair colour, outfit, eye colour) reused in every scene.",
      "Use parallax: describe a foreground, a midground and a background layer in the imagePrompt.",
      "Plan beat synchronisation: set animation.type to beat-pulse, parallax or particles, and say which beat or lyric drives the change.",
      "Add atmosphere: floating particles, petals, rain, lens flares, glowing lights.",
      "Smooth camera movement, never abrupt. Use audio-reactive scenes for instrumental or chorus moments.",
      "Never use or imitate copyrighted lyrics, melodies or characters.",
    ],
  },
  "dhun-mascot": {
    label: "AI Entertainment and Mascot",
    visualStyle: "mascot-fun",
    allowed: ["mascot", "character-animation", "motion-graphics", "audio-reactive"],
    preferred: "mascot",
    palette: ["#1b1538", "#ff9f1c", "#8b5cf6", "#fde68a"],
    rules: [
      "Dhun, the round-faced orange-shirt mascot, is the hero. Reference him as the character id \"dhun\" and do not redesign him.",
      "Choose animation.pose from: happy, surprised, dance, think (more poses may exist in the mascot folder).",
      "Keep the energy playful: quick cuts, bold text, bouncing movement synced to the narration.",
      "Use motion-graphics for punchlines, numbers or a quiz question, with the mascot reacting.",
      "Keep humour friendly for all ages. No mockery of real people.",
    ],
  },
};

// The strategy step's pillar decides the treatment.
export function contentTypeFor(pillar = "") {
  const p = pillar.toLowerCase();
  if (p.includes("cinematic")) return "cinematic-story";
  if (p.includes("music")) return "animation-music";
  if (p.includes("entertainment") || p.includes("creations") || p.includes("mascot") || p.includes("dhun")) return "dhun-mascot";
  return "ai-news"; // "AI Trends & Technology" and anything unknown
}

export function directionFor(type) {
  return DIRECTIONS[type] || DIRECTIONS["ai-news"];
}

export function directionText(type) {
  const d = directionFor(type);
  return `Content type: ${type} (${d.label})\nVisual style: ${d.visualStyle}\nAllowed visualType values: ${d.allowed.join(", ")} (default ${d.preferred})\nRules:\n` + d.rules.map((r) => `- ${r}`).join("\n");
}
