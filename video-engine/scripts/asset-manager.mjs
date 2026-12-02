// Asset library for generated images.
//   assets/generated/
//     images/original/<episode>/     exactly what the provider returned (never edited)
//     images/processed/<episode>/    resized or graded copies used by the renderer
//     characters/<id>/               character reference images
//     reference-sheets/<id>/         reference sheets
//     backgrounds/  thumbnails/  cache/
//     metadata/index.json            one record per asset
// Rules: a file is never overwritten (a regeneration is a new version and the old one is marked superseded),
// originals and processed copies are kept apart, and cleanup is a dry run unless asked to apply.
import { mkdirSync, writeFileSync, readFileSync, existsSync, statSync, rmSync, readdirSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { createHash } from "node:crypto";
import sharp from "sharp";

const DIRS = ["images/original", "images/processed", "characters", "backgrounds", "reference-sheets", "thumbnails", "cache", "metadata"];
export const hash8 = (v) => createHash("sha1").update(typeof v === "string" ? v : JSON.stringify(v)).digest("hex").slice(0, 8);

// Key for the cache: same request to the same provider and model with the same references gives the same asset.
export function requestKey({ provider, model, prompt, negativePrompt, width, height, seed, style, referenceAssetIds = [] }) {
  return hash8({ provider, model, prompt: prompt || "", neg: negativePrompt || "", width, height, seed: seed ?? 0, style: style || "", refs: [...referenceAssetIds].sort() }) + hash8(prompt || "").slice(0, 4);
}

export function createAssetLibrary(root) {
  for (const d of DIRS) mkdirSync(join(root, d), { recursive: true });
  const indexFile = join(root, "metadata", "index.json");
  const read = () => (existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, "utf8")) : { assets: {} });
  const write = (db) => writeFileSync(indexFile, JSON.stringify(db, null, 2));

  const api = {
    root,
    // A path that does not exist yet. The version number makes a regeneration a new file.
    fileFor({ role = "scene-image", episode, scene, character, version = 1, ext = "png", processed = false }) {
      const v = `v${version}`;
      let rel;
      if (role === "character-reference") rel = `characters/${character}/${character}-${scene || "ref"}-${v}.${ext}`;
      else if (role === "reference-sheet") rel = `reference-sheets/${character}/${character}-sheet-${v}.${ext}`;
      else if (role === "background") rel = `backgrounds/${episode}-${scene}-${v}.${ext}`;
      else if (role === "thumbnail") rel = `thumbnails/${episode}-${scene}-${v}.${ext}`;
      else rel = `images/${processed ? "processed" : "original"}/${episode}/${scene}-${v}.${ext}`;
      const file = join(root, rel);
      mkdirSync(dirname(file), { recursive: true });
      return file;
    },
    newFile(opts) {
      const file = api.fileFor(opts);
      if (existsSync(file)) throw new Error(`refusing to overwrite the existing asset file ${file}`);
      return file;
    },
    nextVersion({ role = "scene-image", episode, scene, character, variant }) {
      const same = Object.values(read().assets).filter((a) => a.role === role && (a.episodeId ?? null) === (episode ?? null) && (a.sceneId ?? null) === (scene ?? null) && (role !== "character-reference" || (a.characterIds || [])[0] === (character ?? undefined)) && (a.variant ?? undefined) === (variant ?? undefined));
      return same.reduce((m, a) => Math.max(m, a.version || 1), 0) + 1;
    },
    register(meta) {
      const db = read();
      if (!meta.assetId) throw new Error("asset needs an assetId");
      if (db.assets[meta.assetId]) throw new Error(`asset ${meta.assetId} already exists; assets are never overwritten`);
      if (meta.file && !existsSync(meta.file)) throw new Error(`asset file is missing: ${meta.file}`);
      db.assets[meta.assetId] = { status: "ready", createdAt: new Date().toISOString(), ...meta, file: meta.file ? relative(root, meta.file).replace(/\\/g, "/") : undefined };
      write(db);
      return api.get(meta.assetId);
    },
    update(assetId, patch) {
      const db = read(); if (!db.assets[assetId]) throw new Error(`unknown asset ${assetId}`);
      db.assets[assetId] = { ...db.assets[assetId], ...patch }; write(db); return api.get(assetId);
    },
    get(assetId) {
      const a = read().assets[assetId];
      return a ? { ...a, file: a.file ? join(root, a.file) : undefined, processedFile: a.processedFile ? join(root, a.processedFile) : undefined } : null;
    },
    list(filter = {}) {
      return Object.values(read().assets).map((a) => api.get(a.assetId)).filter((a) =>
        (!filter.episodeId || a.episodeId === filter.episodeId) && (!filter.sceneId || a.sceneId === filter.sceneId) && (!filter.role || a.role === filter.role) &&
        (!filter.characterId || (a.characterIds || []).includes(filter.characterId)) && (!filter.status || a.status === filter.status))
        .sort((x, y) => (x.createdAt < y.createdAt ? -1 : 1));
    },
    // Newest usable asset made from exactly this request, or null.
    findByKey(cacheKey) {
      const hits = api.list().filter((a) => a.cacheKey === cacheKey && a.status === "ready" && a.file && existsSync(a.file));
      return hits.at(-1) || null;
    },
    supersede(assetId, byAssetId) { return api.update(assetId, { status: "superseded", supersededBy: byAssetId }); },
    // Original stays untouched; the processed copy is exactly the frame size the renderer needs.
    async processToFrame(assetId, { width = 1080, height = 1920 } = {}) {
      const a = api.get(assetId); if (!a?.file) throw new Error(`asset ${assetId} has no file`);
      const out = api.fileFor({ role: "scene-image", episode: a.episodeId, scene: a.sceneId, version: a.version || 1, processed: true });
      if (existsSync(out)) return api.get(assetId); // already processed for this version
      await sharp(a.file).resize(width, height, { fit: "cover", position: "centre" }).png().toFile(out);
      return api.update(assetId, { processedFile: relative(root, out).replace(/\\/g, "/"), processedSize: { width, height } });
    },
    episodeCost(episodeId) {
      const rows = api.list({ episodeId }).filter((a) => a.status !== "failed");
      return { images: rows.length, estimatedCostUSD: +rows.reduce((s, a) => s + (a.cached ? 0 : a.estimatedCostUSD || 0), 0).toFixed(4) };
    },
    // Removes only superseded or failed assets, never anything that belongs to an active episode.
    cleanup({ dryRun = true, keepEpisodes = [], olderThanDays = 0, includeUnreferenced = false } = {}) {
      const cutoff = Date.now() - olderThanDays * 864e5, keep = new Set(keepEpisodes);
      const candidates = api.list().filter((a) => {
        if (keep.has(a.episodeId)) return false;
        if (new Date(a.createdAt).getTime() > cutoff) return false;
        if (["superseded", "failed"].includes(a.status)) return true;
        return includeUnreferenced && a.role === "scene-image";
      });
      let bytes = 0;
      for (const a of candidates) for (const f of [a.file, a.processedFile]) if (f && existsSync(f)) bytes += statSync(f).size;
      if (!dryRun) {
        const db = read();
        for (const a of candidates) { for (const f of [a.file, a.processedFile]) if (f && existsSync(f)) rmSync(f, { force: true }); delete db.assets[a.assetId]; }
        write(db);
      }
      return { dryRun, count: candidates.length, bytes, assetIds: candidates.map((a) => a.assetId) };
    },
    stats() {
      const all = api.list(), ready = all.filter((a) => a.status === "ready");
      return { total: all.length, ready: ready.length, superseded: all.filter((a) => a.status === "superseded").length, failed: all.filter((a) => a.status === "failed").length,
        ai: ready.filter((a) => a.ai).length, mock: ready.filter((a) => a.mock).length, fallback: ready.filter((a) => a.fallback).length };
    },
  };
  return api;
}

export function activeEpisodes(outDir) {
  try { return readdirSync(outDir).filter((d) => /^e\d+$/.test(d)); } catch { return []; }
}
