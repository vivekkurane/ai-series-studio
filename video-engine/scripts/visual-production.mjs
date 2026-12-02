// Phase 2 orchestrator: storyboard -> visual director -> provider selection -> images (cached, versioned) -> quality checks -> animated scene clips.
// Nothing here changes the storyboard. Scenes that need no generated image (motion graphics, mascot, audio-reactive) are left to the Phase 1 renderer.
//
// Usage:
//   node scripts/visual-production.mjs <episode> [--style realistic|anime] [--dry-run] [--render]
//        [--scene scene-003 --regenerate] [--allow-mock]
//   --dry-run     show the plan, the provider that would be used and the estimated cost; generates nothing
//   --regenerate  with --scene: make a NEW version of that scene (the old one is kept, marked superseded)
//   --allow-mock  allow placeholder images for this run (they are always labelled as mock)
import { mkdirSync, writeFileSync, existsSync, readFileSync, mkdtempSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, OUT, SIZE } from "./lib.mjs";
import { createAssetLibrary, requestKey } from "./asset-manager.mjs";
import { createCharacterStore } from "./character-manager.mjs";
import { directEpisode } from "./visual-director.mjs";
import { animateImage } from "./image-animation.mjs";
import { checkEpisode } from "./image-quality.mjs";
import { createProviderManager, withDefaults } from "./providers/image/provider-manager.mjs";
import { getImageProvider } from "./providers/image/image-provider.mjs";
import { createLedger } from "./providers/usage.mjs";
import { resolveStyle } from "./prompt-builder.mjs";

const ENGINE_ROOT = ROOT;

export async function prepareVisuals({ storyboard, config = {}, engineRoot = ENGINE_ROOT, ledgerFile, style: styleArg, only = [], regenerate = false, dryRun = false,
  hardware = null, fetchImpl, factory, log = () => {} }) {
  const cfg = withDefaults(config), ep = storyboard.episodeId;
  const assets = createAssetLibrary(join(engineRoot, "assets", "generated"));
  // A dry run must not change saved character profiles, so it works on a throwaway copy.
  let charDir = join(engineRoot, "src", "characters");
  if (dryRun) { const t = mkdtempSync(join(tmpdir(), "aisx-chars-")); if (existsSync(charDir)) cpSync(charDir, t, { recursive: true }); charDir = t; }
  const characters = createCharacterStore(charDir);
  const ledger = createLedger(ledgerFile || join(engineRoot, "..", "data", "provider-usage.json"));
  const manager = createProviderManager({ config: cfg, hardware, ledger, fetchImpl, ...(factory ? { factory } : {}) });
  const style = resolveStyle(storyboard, styleArg || cfg.style);

  const sync = characters.syncFromStoryboard(storyboard, { style });
  const plan = directEpisode({ storyboard, style, characterStore: characters, options: cfg });
  const warnings = [...plan.warnings, ...sync.warnings];
  const providerStatus = await manager.status();
  const report = { episodeId: ep, style, dryRun, generatedAt: new Date().toISOString(), providers: providerStatus.map((p) => ({ id: p.id, available: p.available, reason: p.reason })), scenes: [], characters: [], warnings, totals: {} };
  const size = { width: SIZE.w, height: SIZE.h };

  // ---- character reference sheets (only with a real AI provider; a procedural fallback cannot draw a character) ----
  const wanted = new Set(plan.scenes.filter((s) => s.usesAI).flatMap((s) => s.characters));
  for (const id of wanted) {
    const profile = characters.get(id), entry = { characterId: id, name: profile.name, created: sync.created.includes(id), referencesBefore: characters.referencesFor(id, style).length, generated: 0, note: "" };
    if (cfg.characters.generateReferences && characters.needsReferences(id, style)) {
      const requests = characters.referenceRequests(id, style, { views: cfg.characters.views, expressions: cfg.characters.expressions });
      const sel = await manager.select({ req: { ...size, prompt: requests[0]?.prompt } });
      if (sel.provider?.isAI && !sel.provider.supportsReferences) entry.note = `${sel.id} cannot use reference images, so no reference sheet was made (the character is described in each prompt instead)`;
      else if (!sel.provider || !sel.provider.isAI) entry.note = sel.provider ? "only placeholder images are available, so no reference sheet was made" : "no AI image provider is available, so no reference sheet was made";
      else if (dryRun) entry.note = `would generate ${requests.length} reference images with ${sel.id}`;
      else {
        let first = null;
        for (const r of requests) {
          const version = assets.nextVersion({ role: "character-reference", character: id, variant: `${style}-${r.role}` });
          const outFile = assets.newFile({ role: "character-reference", character: id, scene: `${style}-${r.role}`, version });
          const req = { prompt: r.prompt, negativePrompt: r.negativePrompt, ...size, seed: version * 17 + r.role.length, style, outFile, referenceFiles: first ? [assets.get(first).file] : [], referenceAssetIds: first ? [first] : [] };
          const res = await manager.generate(sel.provider, req, { withReference: !!first && sel.provider.supportsReferences, episode: ep });
          if (!res.ok) { entry.note = `reference generation stopped: ${res.error}`; break; }
          const assetId = `char-${id}-${style}-${r.role}-v${version}`;
          assets.register({ assetId, role: "character-reference", episodeId: null, sceneId: null, characterIds: [id], variant: `${style}-${r.role}`, version, provider: res.provider, model: res.model, style, prompt: r.prompt, negativePrompt: r.negativePrompt,
            width: res.width, height: res.height, file: outFile, referenceAssetIds: req.referenceAssetIds, estimatedCostUSD: res.estimatedCostUSD, ai: res.isAI, mock: res.isMock, limitations: res.limitations, cacheKey: requestKey({ provider: res.provider, model: res.model, ...req }) });
          characters.addReference(id, { assetId, style, role: r.role, expression: r.expression });
          if (!first && r.role === "front") first = assetId;
          entry.generated++;
        }
      }
    } else entry.note = "reference images already exist";
    report.characters.push({ ...entry, references: characters.referencesFor(id, style).length });
  }
  const refreshed = directEpisode({ storyboard, style, characterStore: characters, options: cfg }); // picks up the new references
  plan.scenes = refreshed.scenes;

  // ---- one image per AI scene ----
  const byScene = {};
  for (const sc of plan.scenes) {
    const row = { sceneId: sc.sceneId, usesAI: sc.usesAI, shot: sc.shot, motion: sc.motion, notes: [...sc.notes], referenceAssetIds: sc.referenceAssets.map((r) => r.assetId) };
    report.scenes.push(row);
    if (!sc.usesAI) { row.note = "drawn by the standard renderer"; continue; }
    const target = only.length ? only.includes(sc.sceneId) : true;
    const force = regenerate && target;
    if (!target) { // not selected for this run: reuse its newest image if it has one, generate nothing
      const existing = assets.list({ episodeId: ep, sceneId: sc.sceneId, role: "scene-image", status: "ready" }).at(-1);
      if (existing && !dryRun) {
        const a = await assets.processToFrame(existing.assetId, size); byScene[sc.sceneId] = a;
        Object.assign(row, { assetId: a.assetId, provider: a.provider, model: a.model, ai: !!a.ai, mock: !!a.mock, fallback: !!a.fallback, version: a.version, estimatedCostUSD: 0, cached: true, prompt: a.prompt });
      } else row.note = "not selected for this run, nothing generated";
      continue;
    }
    const baseReq = { sceneId: sc.sceneId, prompt: sc.prompt, negativePrompt: sc.negativePrompt, ...size, style, label: sc.sceneId };
    const sel = await manager.select({ needReference: sc.referenceAssets.length > 0, req: baseReq });
    row.selection = { chosen: sel.id, reason: sel.reason, skipped: sel.skipped };
    if (sel.referenceLimited || (sel.provider && sc.characters.length && !sel.provider.supportsReferences)) row.notes.push("characters appear here, but this provider cannot use reference images: they are described in the prompt only, so their look may vary between scenes");
    const refFiles = sc.referenceAssets.map((r) => assets.get(r.assetId)?.file).filter(Boolean);
    const refIds = sc.referenceAssets.map((r) => r.assetId);
    const previous = assets.list({ episodeId: ep, sceneId: sc.sceneId, role: "scene-image", status: "ready" }).at(-1) || null;
    const version = assets.nextVersion({ role: "scene-image", episode: ep, scene: sc.sceneId });
    const seed = force ? sc.seed + version : sc.seed;
    let asset = null;

    if (sel.provider) {
      const req = { ...baseReq, seed, referenceAssetIds: refIds };
      const key = requestKey({ provider: sel.provider.name, model: sel.provider.model, ...req });
      const hit = force ? null : assets.findByKey(key);
      row.estimatedCostUSD = hit ? 0 : sel.provider.estimateCost(req);
      if (dryRun) { row.dryRun = hit ? "would reuse a cached image" : `would generate with ${sel.id}`; continue; }
      if (hit) { asset = hit; row.cached = true; ledger.record({ provider: sel.provider.name, kind: "image", cached: true, episode: ep }); }
      else {
        const outFile = assets.newFile({ role: "scene-image", episode: ep, scene: sc.sceneId, version });
        const res = await manager.generate(sel.provider, { ...req, outFile, referenceFiles: refFiles }, { withReference: refFiles.length > 0 && sel.provider.supportsReferences, episode: ep });
        if (res.ok) {
          asset = assets.register({ assetId: `${ep}-${sc.sceneId}-v${version}-${key.slice(0, 6)}`, role: "scene-image", episodeId: ep, sceneId: sc.sceneId, characterIds: sc.characters, provider: res.provider, model: res.model, style, prompt: sc.prompt,
            negativePrompt: sc.negativePrompt, width: res.width, height: res.height, version, file: outFile, referenceAssetIds: refIds, estimatedCostUSD: res.estimatedCostUSD, ai: res.isAI, mock: res.isMock, limitations: res.limitations, settings: res.settings, cacheKey: key });
          if (previous && previous.assetId !== asset.assetId && force) assets.supersede(previous.assetId, asset.assetId);
          (res.limitations || []).forEach((l) => row.notes.push(l));
        } else row.failure = res.error;
      }
    }

    if (!asset && !dryRun) { // honest fallback: a labelled procedural background, never a fake AI image
      const local = await getImageProvider("local");
      const fbReq = { ...baseReq, seed: sc.seed, palette: undefined, label: "fallback" };
      const key = requestKey({ provider: "local", model: "procedural", ...fbReq });
      asset = assets.findByKey(key);
      if (!asset) {
        const outFile = assets.newFile({ role: "scene-image", episode: ep, scene: sc.sceneId, version });
        const res = await local.generateImage({ ...fbReq, width: size.width, height: size.height, outFile });
        if (!res.ok) { row.failure = `${row.failure ? row.failure + "; " : ""}fallback also failed: ${res.error}`; continue; }
        asset = assets.register({ assetId: `${ep}-${sc.sceneId}-v${version}-fb${key.slice(0, 4)}`, role: "scene-image", episodeId: ep, sceneId: sc.sceneId, characterIds: sc.characters, provider: "local", model: "procedural", style, prompt: sc.prompt, width: res.width, height: res.height,
          version, file: outFile, referenceAssetIds: [], estimatedCostUSD: 0, ai: false, mock: false, fallback: true, cacheKey: key });
      }
      row.fallback = true;
      row.notes.push(row.failure ? `generation failed (${row.failure}); a procedural background is used instead` : `no AI provider was available (${sel.skipped.map((s) => `${s.id}: ${s.reason}`).join("; ") || sel.reason}); a procedural background is used instead`);
      if (cfg.requireRealImages) row.notes.push("requireRealImages is on, so this episode will not pass the quality check");
    }
    if (asset) {
      asset = await assets.processToFrame(asset.assetId, size);
      byScene[sc.sceneId] = asset;
      Object.assign(row, { assetId: asset.assetId, provider: asset.provider, model: asset.model, ai: !!asset.ai, mock: !!asset.mock, fallback: !!asset.fallback, version: asset.version, estimatedCostUSD: asset.estimatedCostUSD || 0, prompt: asset.prompt });
    }
  }

  // ---- quality ----
  const quality = dryRun ? null : await checkEpisode({ plan, assets: byScene, style, requireRealImages: cfg.requireRealImages });
  if (quality) quality.scenes.forEach((q) => { const r = report.scenes.find((s) => s.sceneId === q.sceneId); if (r) r.quality = { ok: q.ok, errors: q.errors, warnings: q.warnings }; });
  const ai = report.scenes.filter((s) => s.usesAI);
  report.quality = quality ? { ok: quality.ok, errors: quality.errors, warnings: quality.warnings, disclaimer: quality.disclaimer } : null;
  report.totals = { scenes: report.scenes.length, imageScenes: ai.length, aiImages: ai.filter((s) => s.ai).length, mockImages: ai.filter((s) => s.mock).length, fallbacks: ai.filter((s) => s.fallback).length,
    cached: ai.filter((s) => s.cached).length, failed: ai.filter((s) => s.failure && !s.assetId).length, estimatedCostUSD: +ai.reduce((a, s) => a + (s.cached ? 0 : s.estimatedCostUSD || 0), 0).toFixed(4) };
  if (!dryRun) { mkdirSync(join(assets.root, "metadata", "episodes"), { recursive: true }); writeFileSync(join(assets.root, "metadata", "episodes", `${ep}.json`), JSON.stringify(report, null, 2)); }

  const overlays = join(assets.root, "cache", "overlays");
  const visuals = {
    style, plan, report, assets, characters, manager,
    fingerprint: (sc) => { const r = byScene[sc.sceneId], m = plan.scenes.find((x) => x.sceneId === sc.sceneId)?.motion; return r && m ? `${r.assetId}|${m.name}|${(m.overlays || []).join("+")}` : ""; },
    async baseClip(sc, ctx) {
      const r = byScene[sc.sceneId], m = plan.scenes.find((x) => x.sceneId === sc.sceneId)?.motion;
      if (!r?.processedFile || !m) return null; // not a generated-image scene: the standard renderer handles it
      const out = join(ctx.dir, `${sc.sceneId}-base.mp4`);
      await animateImage({ imageFile: r.processedFile, duration: ctx.d, motion: m, outFile: out, style, cacheDir: overlays });
      return out;
    },
  };
  return visuals;
}

// ---------- CLI ----------
if (process.argv[1] && process.argv[1].replace(/\\/g, "/").endsWith("visual-production.mjs")) {
  await import("../../lib/store.mjs"); // loads .env into process.env (tokens are read from there, never printed)
  const args = process.argv.slice(2), has = (f) => args.includes(f), opt = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
  const ep = args.find((a, i) => !a.startsWith("--") && !["--style", "--scene"].includes(args[i - 1]));
  if (!ep) { console.error("usage: node scripts/visual-production.mjs <episode> [--style realistic|anime] [--dry-run] [--render] [--scene scene-003 --regenerate] [--allow-mock]"); process.exit(1); }
  const cfgFile = join(ROOT, "..", "config.json");
  const vg = existsSync(cfgFile) ? JSON.parse(readFileSync(cfgFile, "utf8")).visualGeneration || {} : {};
  if (has("--allow-mock")) vg.allowMock = true;
  if (has("--cloud")) vg.cloud = { ...vg.cloud, enabled: true }; // this run only; config.json is not changed
  if (has("--no-references")) vg.characters = { ...vg.characters, generateReferences: false };
  const { loadStoryboard, storyboardFile } = await import("./storyboard.mjs");
  const sb = loadStoryboard(storyboardFile(ep));
  const v = await prepareVisuals({ storyboard: sb, config: vg, style: opt("--style"), only: opt("--scene") ? [opt("--scene")] : [], regenerate: has("--regenerate"), dryRun: has("--dry-run"), log: console.log });
  const r = v.report;
  console.log(`\nEpisode ${r.episodeId}, style: ${r.style}${r.dryRun ? " (dry run: nothing was generated)" : ""}`);
  r.providers.forEach((p) => console.log(`  provider ${p.id}: ${p.available ? "available" : "not available: " + p.reason}`));
  for (const s of r.scenes) console.log(`  ${s.sceneId}  ${s.usesAI ? `${(s.provider || s.selection?.chosen || "no provider").padEnd(9)} ${s.fallback ? "FALLBACK" : s.mock ? "MOCK" : s.ai ? "AI" : ""} ${s.cached ? "(cached)" : ""} motion ${s.motion?.name} + ${(s.motion?.overlays || []).join(", ") || "none"}${s.dryRun ? " | " + s.dryRun : ""}` : "standard renderer"}`);
  r.scenes.filter((s) => s.failure).forEach((s) => console.log(`  FAILED ${s.sceneId}: ${s.failure}`));
  console.log("totals:", JSON.stringify(r.totals));
  [...r.warnings, ...(r.quality?.warnings || [])].forEach((w) => console.log("  warning:", w));
  (r.quality?.errors || []).forEach((e) => console.log("  ERROR:", e));
  if (has("--preview") && !has("--dry-run") && opt("--scene")) { // a short animated clip of just that scene, saved next to the images
    const { animateImage } = await import("./image-animation.mjs");
    const sc = sb.scenes.find((s) => s.sceneId === opt("--scene")), vs = v.plan.scenes.find((s) => s.sceneId === opt("--scene"));
    const asset = v.assets.list({ episodeId: ep, sceneId: opt("--scene"), role: "scene-image", status: "ready" }).at(-1);
    if (asset?.processedFile && vs?.motion) {
      mkdirSync(join(v.assets.root, "previews"), { recursive: true });
      const out = join(v.assets.root, "previews", `${ep}-${sc.sceneId}-v${asset.version}.mp4`);
      await animateImage({ imageFile: asset.processedFile, duration: Math.min(sc.duration, 6), motion: vs.motion, outFile: out, style: v.style, cacheDir: join(v.assets.root, "cache", "overlays") });
      console.log("preview clip:", out); console.log("image:", asset.processedFile);
    }
  }
  if (has("--render") && !has("--dry-run")) {
    const { renderStoryboard } = await import("./visual-engine.mjs");
    const { readScript } = await import("./lib.mjs");
    const out = await renderStoryboard({ storyboard: sb, slug: readScript(ep).slug, voiceDir: join(OUT, ep, "voice"), outDir: OUT, imageProvider: "mock", videoProvider: "mock", ledgerFile: join(ROOT, "..", "data", "provider-usage.json"), visuals: v });
    console.log("video:", out.videoFile);
  }
}
