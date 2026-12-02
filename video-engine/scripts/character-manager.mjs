// Persistent character profiles. A character keeps one identity across scenes and episodes.
// Profiles are small JSON files (video-engine/src/characters/<id>.json). Reference IMAGES live in the asset library,
// and a profile only stores their asset ids, so profiles stay small and can be committed.
//
// Honest limit: text-to-image models cannot guarantee the same face twice. Consistency here means: one fixed description in every
// prompt, reference images attached when the provider can really use them, and a clear report when it cannot.
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { buildReferencePrompts } from "./prompt-builder.mjs";

export const BUILTIN = {
  dhun: { characterId: "dhun", name: "Dhun", builtin: true, visualStyle: "mascot", description: "The channel mascot: a round-faced character in an orange shirt. Uses its own drawn poses, not generated images.", referenceImages: [] },
};
const ID = /^[a-z0-9][a-z0-9-]*$/;
const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
const sceneNo = (id) => parseInt(String(id || "").replace(/\D/g, ""), 10) || 0;

export function createCharacterStore(dir) {
  mkdirSync(dir, { recursive: true });
  const file = (id) => join(dir, `${id}.json`);
  const save = (p) => { p.updatedAt = new Date().toISOString(); writeFileSync(file(p.characterId), JSON.stringify(p, null, 2)); return p; };

  const store = {
    dir,
    exists: (id) => !!BUILTIN[id] || existsSync(file(id)),
    get(id) { if (BUILTIN[id]) return { ...BUILTIN[id] }; return existsSync(file(id)) ? JSON.parse(readFileSync(file(id), "utf8")) : null; },
    list() { return readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8"))).sort((a, b) => a.name.localeCompare(b.name)); },

    create({ characterId, name, description = "", ageRange = "", visualStyle = "realistic", appearance = {}, continuityRules = [], source = "manual" }) {
      if (!ID.test(characterId || "")) throw new Error(`character id "${characterId}" must be lowercase letters, numbers and dashes`);
      if (BUILTIN[characterId] || existsSync(file(characterId))) throw new Error(`character "${characterId}" already exists`);
      if (!(name || "").trim()) throw new Error("a character needs a name");
      const now = new Date().toISOString();
      return save({
        characterId, name: name.trim(), description, ageRange, visualStyle, appearance,
        continuityRules: continuityRules.length ? continuityRules : ["Keep the same facial structure and proportions", "Keep the same hairstyle", "Keep the same clothing unless the story changes it"],
        referenceImages: [], appearanceHistory: [], episodes: [], source, createdAt: now,
      });
    },
    update(id, patch) {
      const p = store.get(id); if (!p || p.builtin) throw new Error(`cannot update character "${id}"`);
      return save({ ...p, ...patch, appearance: { ...p.appearance, ...(patch.appearance || {}) }, characterId: p.characterId });
    },

    // Characters defined in a Phase 1 storyboard become persistent profiles. Existing ones are reused, not redefined.
    syncFromStoryboard(sb, { adopt = false, style = "realistic" } = {}) {
      const out = { created: [], reused: [], warnings: [] };
      for (const c of sb.characters || []) {
        const id = String(c.id).toLowerCase();
        if (BUILTIN[id]) continue;
        const existing = store.get(id);
        if (!existing) {
          store.create({ characterId: id, name: c.name || id, description: c.appearance || "", visualStyle: style, appearance: { features: c.appearance, clothing: c.wardrobe }, source: "storyboard" });
          out.created.push(id);
        } else {
          out.reused.push(id);
          if (norm(existing.appearance?.features) !== norm(c.appearance) && c.appearance && existing.source === "storyboard") {
            if (adopt) store.update(id, { description: c.appearance, appearance: { features: c.appearance, clothing: c.wardrobe || existing.appearance?.clothing } });
            else out.warnings.push(`${id}: this storyboard describes the character differently from the saved profile. The saved profile is used so the character stays the same (use adopt to replace it).`);
          }
        }
        const p = store.get(id);
        if (!p.episodes.includes(sb.episodeId)) store.update(id, { episodes: [...p.episodes, sb.episodeId] });
      }
      return out;
    },

    forScene(scene) { return (scene.characterReferences || []).map((id) => store.get(id)).filter((p) => p && !p.builtin); },
    unknownIn(scene) { return (scene.characterReferences || []).filter((id) => !store.exists(id)); },

    addReference(id, { assetId, style, role, expression, pose }) {
      const p = store.get(id); if (!p || p.builtin) throw new Error(`cannot add references to "${id}"`);
      if (p.referenceImages.some((r) => r.assetId === assetId)) return p;
      return store.update(id, { referenceImages: [...p.referenceImages, { assetId, style, role: role || "reference", ...(expression ? { expression } : {}), ...(pose ? { pose } : {}) }] });
    },
    referencesFor(id, style, role) {
      const p = store.get(id); if (!p) return [];
      return p.referenceImages.filter((r) => (!style || r.style === style) && (!role || r.role === role));
    },
    needsReferences(id, style, minimum = 1) { return store.referencesFor(id, style).length < minimum; },

    // Story-required changes (a new outfit, a scar). The profile keeps its identity; the change applies from that scene on.
    recordChange(id, { episodeId, sceneId, field, value, reason }) {
      const p = store.get(id); if (!p || p.builtin) throw new Error(`unknown character "${id}"`);
      if (!field || value === undefined) throw new Error("a change needs a field and a value");
      return store.update(id, { appearanceHistory: [...p.appearanceHistory, { episodeId, sceneId, field, value, reason: reason || "story", at: new Date().toISOString() }] });
    },
    appearanceAt(id, episodeId, sceneId) {
      const p = store.get(id); if (!p) return null;
      const a = { ...(p.appearance || {}) };
      for (const h of p.appearanceHistory || []) if (h.episodeId === episodeId && sceneNo(h.sceneId) <= sceneNo(sceneId)) a[h.field] = h.value;
      return { ...p, appearance: a };
    },

    referenceRequests(id, style, opts = {}) {
      const p = store.get(id); if (!p || p.builtin) return [];
      return buildReferencePrompts({ style, profile: p, ...opts });
    },
  };
  return store;
}

// Best reference to attach for a shot: close-ups use the front view, others the three-quarter view, then anything.
export function pickReference(refs, shot) {
  if (!refs.length) return null;
  const want = ["close-up", "extreme-close-up"].includes(shot) ? ["front", "three-quarter"] : ["three-quarter", "front"];
  for (const role of want) { const hit = refs.find((r) => r.role === role); if (hit) return hit; }
  return refs[0];
}
