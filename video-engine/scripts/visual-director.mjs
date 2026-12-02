// Visual director: reads a Phase 1 storyboard and decides, for every scene, what image is needed and how it should look and move.
// The storyboard stays the source of truth. The director adds shot, lens, composition, grade, references and motion; it adds no story.
import { createHash } from "node:crypto";
import { shotType, buildImagePrompt, compositionFor, lensFor, moodFor, resolveStyle, styleConflicts } from "./prompt-builder.mjs";
import { planMotion } from "./image-animation.mjs";
import { pickReference } from "./character-manager.mjs";

const IMAGE_TYPES = new Set(["ai-image", "still-animation", "video-clip"]);

// Which scenes need a generated image? Motion graphics, the mascot and audio-reactive scenes are drawn by the standard renderer.
export function usesAIImage(scene) {
  return IMAGE_TYPES.has(scene.visualType) || (scene.visualType === "character-animation" && (scene.characterReferences || []).some((c) => c !== "dhun"));
}

export const seedFor = (episodeId, sceneId) => parseInt(createHash("sha1").update(`${episodeId}:${sceneId}`).digest("hex").slice(0, 7), 16);

export function directEpisode({ storyboard, style: styleOverride = "auto", characterStore, options = {} }) {
  const style = resolveStyle(storyboard, styleOverride);
  const warnings = [], scenes = [];
  const conflicts = styleConflicts(storyboard.scenes, style);
  if (conflicts.length) warnings.push(`${conflicts.join(", ")} describe${conflicts.length > 1 ? "" : "s"} a different visual style from "${style}". One style is used for the whole episode, so the prompts are not rewritten, but check them.`);
  let previous = null;

  storyboard.scenes.forEach((scene, index) => {
    const ai = usesAIImage(scene), notes = [];
    const unknown = characterStore.unknownIn(scene);
    if (unknown.length) warnings.push(`${scene.sceneId}: unknown character(s) ${unknown.join(", ")}`);
    const chars = characterStore.forScene(scene).map((p) => characterStore.appearanceAt(p.characterId, storyboard.episodeId, scene.sceneId));
    const shot = shotType(scene);
    const built = buildImagePrompt({ style, scene, characters: chars, shot });
    const refs = [];
    for (const c of chars) {
      const ref = pickReference(characterStore.referencesFor(c.characterId, style), shot);
      if (ref) refs.push({ characterId: c.characterId, assetId: ref.assetId, role: ref.role });
    }
    if (scene.visualType === "video-clip") notes.push("planned as a video clip, but no video provider is connected: it is made as an animated still");
    if (chars.length > 1) notes.push(`${chars.length} characters in this scene: a provider that accepts one reference image will use only the first`);
    const motion = ai ? planMotion({ scene, style, index, previous, options: options.animation || {} }) : null;
    if (motion) previous = motion;
    scenes.push({
      sceneId: scene.sceneId, usesAI: ai, visualType: scene.visualType, shot, lens: lensFor(shot), composition: compositionFor(shot),
      camera: scene.camera || {}, lighting: scene.lighting || "", mood: moodFor(scene), grade: built.grade,
      characters: chars.map((c) => c.characterId), referenceAssets: refs, expectsReferences: chars.length > 0,
      prompt: ai ? built.prompt : "", negativePrompt: ai ? built.negativePrompt : "", seed: seedFor(storyboard.episodeId, scene.sceneId),
      motion, assetsRequired: ai ? [{ role: "scene-image" }, ...chars.filter((c) => !characterStore.referencesFor(c.characterId, style).length).map((c) => ({ role: "character-reference", characterId: c.characterId }))] : [],
      notes,
    });
  });
  return { episodeId: storyboard.episodeId, style, scenes, warnings };
}
