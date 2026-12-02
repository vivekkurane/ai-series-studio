// Quality manager: validates storyboards before they can reach the renderer.
// No dependencies: a small JSON Schema subset checker plus project-specific rules.
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const STORYBOARD_SCHEMA_PATH = join(HERE, "..", "video-engine", "src", "schemas", "storyboard.schema.json");
export const loadStoryboardSchema = () => JSON.parse(readFileSync(STORYBOARD_SCHEMA_PATH, "utf8"));

const typeOf = (v) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);
const isType = (v, t) => (t === "number" ? typeof v === "number" && Number.isFinite(v) : t === "integer" ? Number.isInteger(v) : typeOf(v) === t);

// Supports: type, enum, const, required, properties, items, minItems, maxItems, minimum, exclusiveMinimum, minLength, pattern.
export function validateSchema(schema, data, path = "$") {
  const errors = [];
  const types = [].concat(schema.type || []);
  if (types.length && !types.some((t) => isType(data, t))) return [`${path}: expected ${types.join("|")}, got ${typeOf(data)}`];
  if (schema.enum && !schema.enum.includes(data)) errors.push(`${path}: "${data}" is not one of ${schema.enum.join(", ")}`);
  if ("const" in schema && data !== schema.const) errors.push(`${path}: must equal ${JSON.stringify(schema.const)}`);
  if (typeof data === "number") {
    if (schema.minimum !== undefined && data < schema.minimum) errors.push(`${path}: ${data} is below ${schema.minimum}`);
    if (schema.exclusiveMinimum !== undefined && data <= schema.exclusiveMinimum) errors.push(`${path}: ${data} must be above ${schema.exclusiveMinimum}`);
  }
  if (typeof data === "string") {
    if (schema.minLength !== undefined && data.length < schema.minLength) errors.push(`${path}: text is empty or too short`);
    if (schema.pattern && !new RegExp(schema.pattern).test(data)) errors.push(`${path}: "${data}" does not match ${schema.pattern}`);
  }
  if (Array.isArray(data)) {
    if (schema.minItems !== undefined && data.length < schema.minItems) errors.push(`${path}: needs at least ${schema.minItems} item(s)`);
    if (schema.maxItems !== undefined && data.length > schema.maxItems) errors.push(`${path}: at most ${schema.maxItems} item(s)`);
    if (schema.items) data.forEach((v, i) => errors.push(...validateSchema(schema.items, v, `${path}[${i}]`)));
  }
  if (data && typeof data === "object" && !Array.isArray(data)) {
    for (const k of schema.required || []) if (data[k] === undefined || data[k] === null) errors.push(`${path}.${k}: is required`);
    for (const [k, sub] of Object.entries(schema.properties || {})) if (data[k] !== undefined && data[k] !== null) errors.push(...validateSchema(sub, data[k], `${path}.${k}`));
  }
  return errors;
}

const NEEDS_IMAGE = new Set(["ai-image", "still-animation", "video-clip"]);
export const BUILTIN_CHARACTERS = ["dhun"]; // the existing mascot, always available

// Rules the schema cannot express.
//   ctx = { episodeId, lineCount, lineSeconds[] (voice seconds per script line), padSeconds, tolerance, maxSeconds }
export function checkStoryboard(sb, ctx = {}) {
  const errors = [], warnings = [];
  const schemaErrors = validateSchema(loadStoryboardSchema(), sb);
  errors.push(...schemaErrors);
  if (schemaErrors.length && !Array.isArray(sb?.scenes)) return { valid: false, errors, warnings };

  const scenes = Array.isArray(sb.scenes) ? sb.scenes : [];
  if (ctx.episodeId && sb.episodeId !== ctx.episodeId) errors.push(`episodeId "${sb.episodeId}" does not match the run's episode "${ctx.episodeId}"`);
  if (sb.aspectRatio !== "9:16" || sb.resolution !== "1080x1920") errors.push("output must be 9:16 at 1080x1920");

  const known = new Set([...BUILTIN_CHARACTERS, ...(sb.characters || []).map((c) => c.id)]);
  const seenIds = new Set(), uses = new Map();
  let expectedStart = 0, total = 0;

  scenes.forEach((sc, i) => {
    const where = sc.sceneId || `scene #${i + 1}`;
    const want = `scene-${String(i + 1).padStart(3, "0")}`;
    if (sc.sceneId && seenIds.has(sc.sceneId)) errors.push(`${where}: duplicate scene id`);
    seenIds.add(sc.sceneId);
    if (sc.sceneId && sc.sceneId !== want) errors.push(`${where}: scene ids must run in order, expected ${want}`);
    if (typeof sc.duration === "number") total += sc.duration;

    if (Array.isArray(sc.lineRange) && sc.lineRange.length === 2) {
      const [a, b] = sc.lineRange;
      if (b < a) errors.push(`${where}: lineRange ends before it starts`);
      if (a !== expectedStart) errors.push(`${where}: lineRange starts at ${a} but script line ${expectedStart} is next (lines must be covered once, in order)`);
      expectedStart = b + 1;
      if (ctx.lineSeconds?.length && Number.isInteger(a) && Number.isInteger(b) && b < ctx.lineSeconds.length) {
        let sum = 0;
        for (let l = a; l <= b; l++) sum += ctx.lineSeconds[l] + (ctx.padSeconds || 0);
        if (typeof sc.duration === "number" && Math.abs(sc.duration - sum) > Math.max(0.5, sum * 0.25)) errors.push(`${where}: duration ${sc.duration}s does not match its voice-over (${sum.toFixed(1)}s)`);
      }
    }

    if (NEEDS_IMAGE.has(sc.visualType) && !(sc.imagePrompt || "").trim()) errors.push(`${where}: ${sc.visualType} needs an imagePrompt`);
    if (sc.visualType === "video-clip" && !(sc.videoPrompt || "").trim()) errors.push(`${where}: video-clip needs a videoPrompt`);
    if (sc.visualType === "motion-graphics" && !(sc.motion?.headline || sc.subtitle || "").trim()) errors.push(`${where}: motion-graphics needs motion.headline or a subtitle`);
    if (sc.visualType === "character-animation" && !(sc.characterReferences || []).length) errors.push(`${where}: character-animation needs characterReferences`);

    for (const ref of sc.characterReferences || []) {
      if (!known.has(ref)) errors.push(`${where}: unknown character "${ref}" (define it in characters[])`);
      uses.set(ref, (uses.get(ref) || 0) + 1);
    }
    if (!(sc.negativePrompt || "").trim() && NEEDS_IMAGE.has(sc.visualType)) warnings.push(`${where}: no negativePrompt`);
  });

  if (ctx.lineCount !== undefined && expectedStart !== ctx.lineCount) errors.push(`storyboard covers script lines 0-${expectedStart - 1} but the script has ${ctx.lineCount} lines`);

  for (const c of sb.characters || []) {
    if ((uses.get(c.id) || 0) >= 2 && (c.appearance || "").trim().length < 20) warnings.push(`character "${c.id}" appears in several scenes but has a very short appearance description (continuity risk)`);
    if (!uses.get(c.id)) warnings.push(`character "${c.id}" is defined but never used`);
  }

  if (ctx.lineSeconds?.length) {
    const voice = ctx.lineSeconds.reduce((a, b) => a + b, 0) + (ctx.padSeconds || 0) * ctx.lineSeconds.length;
    const tol = ctx.tolerance ?? 0.1;
    if (Math.abs(total - voice) > voice * tol) errors.push(`scene durations add up to ${total.toFixed(1)}s but the voice-over is ${voice.toFixed(1)}s (tolerance ${(tol * 100).toFixed(0)}%)`);
  }
  const max = ctx.maxSeconds ?? 180;
  if (total > max) errors.push(`total ${total.toFixed(0)}s is longer than the ${max}s limit`);
  else if (total > 90) warnings.push(`total ${total.toFixed(0)}s is long for a Short`);

  return { valid: errors.length === 0, errors, warnings };
}

// After assets are produced: every scene must have its files on disk.
export function checkAssets(sb, filesByScene = {}) {
  const errors = [];
  for (const sc of sb.scenes || []) {
    const files = filesByScene[sc.sceneId] || [];
    if (!files.length) errors.push(`${sc.sceneId}: no assets were produced`);
    for (const f of files) if (!existsSync(f)) errors.push(`${sc.sceneId}: missing asset ${f}`);
  }
  return { valid: errors.length === 0, errors };
}

export function assertValid(result, label = "storyboard") {
  if (!result.valid) throw new Error(`${label} failed validation:\n - ${result.errors.slice(0, 12).join("\n - ")}`);
  return result;
}
