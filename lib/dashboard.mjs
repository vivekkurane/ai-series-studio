// Live dashboard: node agent.mjs dashboard  ->  http://127.0.0.1:4777
// Reads the same JSON files the agents write, so it always shows what actually ran.
import { createServer } from "node:http";
import { readFileSync, writeFileSync, readdirSync, existsSync, statSync, createReadStream } from "node:fs";
import { pathToFileURL } from "node:url";
import { join, resolve, extname, relative } from "node:path";
import { spawn, exec } from "node:child_process";
import { ROOT, DATA, cfg, runState, allRuns, hookBank, contentMap, lessons, posted, readJSON, today } from "./store.mjs";
import * as yt from "./youtube.mjs";
import * as tg from "./telegram.mjs";
import { approveLocal, rejectLocal } from "./telegram.mjs";
import { library } from "./library.mjs";

const PROJECT = () => resolve(ROOT, cfg().video.project);
const MIME = { ".jpg": "image/jpeg", ".png": "image/png", ".mp4": "video/mp4" };
const running = new Map(); // cmd -> child process started from the dashboard

function state(date) {
  const runs = allRuns().map((f) => f.replace(".json", ""));
  const d = date || runs.at(-1) || today();
  const s = runState(d);
  delete s.save; delete s.mark; delete s.note;
  const ep = s.episode;
  const sheet = ep && join(PROJECT(), "out", ep, "review.jpg");
  return {
    date: d, runs, run: s,
    sheet: sheet && existsSync(sheet) ? sheet : null,
    sheetTime: sheet && existsSync(sheet) ? statSync(sheet).mtimeMs : 0,
    hookBank: hookBank.get(), contentMap: contentMap.get(), lessons: lessons.get(), posted: posted.get(),
    replyDrafts: readJSON(join(DATA, "reply-drafts.json"), []),
    discovered: readJSON(join(DATA, "discovered-channels.json"), []),
    keys: { youtubeKey: yt.hasKey(), youtubeLogin: yt.hasOAuth(), telegram: tg.hasTelegram() },
    config: { mode: cfg().research.mode || "browser", channel: cfg().channel, postTimes: cfg().publish.postTimes || [cfg().publish.postTime], channels: cfg().research.channels, requireApproval: cfg().publish.requireApproval, storyboard: !!cfg().storyboard?.enabled, imageProvider: cfg().storyboard?.imageProvider || "mock", videoProvider: cfg().storyboard?.videoProvider || "mock" },
    busy: [...running.keys()],
  };
}

// Only serve media from the video-engine out/ folder and our data/ folder.
function allowed(p) {
  const abs = resolve(p);
  return [join(PROJECT(), "out"), join(PROJECT(), "assets", "generated"), DATA].some((base) => !relative(base, abs).startsWith("..") && !relative(base, abs).includes(":")) && MIME[extname(abs).toLowerCase()];
}

function media(req, res, p) {
  if (!p || !allowed(p) || !existsSync(p)) { res.writeHead(404); return res.end(); }
  const size = statSync(p).size, type = MIME[extname(p).toLowerCase()];
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
  if (m) {
    const start = +m[1] || 0, end = m[2] ? +m[2] : size - 1;
    res.writeHead(206, { "Content-Type": type, "Content-Range": `bytes ${start}-${end}/${size}`, "Accept-Ranges": "bytes", "Content-Length": end - start + 1 });
    return createReadStream(p, { start, end }).pipe(res);
  }
  res.writeHead(200, { "Content-Type": type, "Content-Length": size, "Accept-Ranges": "bytes" });
  createReadStream(p).pipe(res);
}

const COMMANDS = { plan: ["plan"], run: ["run"], new: ["run", "--new"], tick: ["tick"] };

// Which channel the saved login uploads to, and whether that is the channel in config.json. Cached for 5 minutes.
let healthCache = { at: 0, v: null };
async function health() {
  if (healthCache.v && Date.now() - healthCache.at < 5 * 60000) return healthCache.v;
  const out = { login: null, expected: null, match: null, errors: [] };
  try { if (yt.hasKey()) out.expected = await yt.channelByHandle(cfg().myChannel); } catch (e) { out.errors.push("expected channel: " + e.message); }
  try { if (yt.hasOAuth()) out.login = await yt.myChannel(); } catch (e) { out.errors.push("login: " + e.message); }
  out.match = out.login && out.expected ? out.login.id === out.expected.id : null;
  healthCache = { at: Date.now(), v: out };
  return out;
}

// ---- Storyboard mode (Phase 1) ----
const storyboardDir = (ep) => join(PROJECT(), "out", ep, "storyboard");

// Episodes that have a storyboard, newest first.
function listStoryboards() {
  const out = join(PROJECT(), "out");
  return (existsSync(out) ? readdirSync(out) : [])
    .filter((d) => /^e\d+$/.test(d) && existsSync(join(storyboardDir(d), "storyboard.json")))
    .map((d) => {
      const file = join(storyboardDir(d), "storyboard.json"), sb = readJSON(file, {});
      return { episode: d, title: sb.title, contentType: sb.contentType, scenes: (sb.scenes || []).length, totalSeconds: sb.totalSeconds, madeAt: statSync(file).mtimeMs };
    })
    .sort((a, b) => b.madeAt - a.madeAt);
}

// One storyboard with a fresh validation, the scene frames and the asset metadata.
async function storyboardDetail(ep) {
  const dir = storyboardDir(ep), sb = readJSON(join(dir, "storyboard.json"), null);
  if (!sb) return null;
  const { checkStoryboard } = await import("./quality-manager.mjs");
  const SB = await import(pathToFileURL(join(PROJECT(), "scripts/storyboard.mjs")).href);
  if ((sb.visualStyle || "").length > 60) {
    const DIR = await import(pathToFileURL(join(PROJECT(), "scripts/direction.mjs")).href);
    sb.styleNotes = sb.styleNotes || sb.visualStyle; sb.visualStyle = DIR.directionFor(sb.contentType).visualStyle;
  }
  const lineSeconds = readJSON(join(PROJECT(), "out", ep, "voice", "timing.json"), { durations: [] }).durations;
  const lines = readJSON(join(PROJECT(), "src", "scripts.json"), {})[ep]?.lines;
  const validation = checkStoryboard(sb, { episodeId: ep, lineCount: lines?.length, lineSeconds, padSeconds: SB.PAD });
  const frames = sb.scenes.map((_, i) => { const f = join(dir, "frames", `f-${String(i).padStart(2, "0")}.png`); return existsSync(f) ? f : null; });
  const video = readdirSync(dir).find((f) => new RegExp(`^${ep}-.*\\.mp4$`).test(f));
  const review = join(dir, "review.jpg");
  return { storyboard: sb, validation, frames, stamp: existsSync(review) ? statSync(review).mtimeMs : 0, assets: readJSON(join(dir, "assets.json"), []), video: video ? join(dir, video) : null,
    regenerating: [...running.keys()].filter((k) => k.startsWith(`regen:${ep}:`)).map((k) => k.split(":")[2]) };
}

// Re-make ONE scene (free mock providers). Runs the visual engine CLI in the background.
function regenerateScene(ep, scene) {
  const key = `regen:${ep}:${scene}`;
  if (running.has(key)) return false;
  const p = spawn(process.execPath, [join(PROJECT(), "scripts", "visual-engine.mjs"), ep, "--scene", scene, "--force"], { cwd: PROJECT(), windowsHide: true, stdio: "ignore" });
  running.set(key, p); p.on("close", () => running.delete(key));
  return true;
}

// Flip config.storyboard.enabled by editing just that value, so the rest of config.json (comments, layout) is untouched.
function setStoryboardEnabled(on) {
  const file = join(ROOT, "config.json"), text = readFileSync(file, "utf8");
  const re = /("storyboard"\s*:\s*\{\s*"enabled"\s*:\s*)(true|false)/;
  if (!re.test(text)) throw new Error("storyboard block not found in config.json");
  writeFileSync(file, text.replace(re, `$1${on}`));
  cfg().storyboard.enabled = on; // this server; runs started later read the file
  return on;
}

// Publish slots: validate and save publish.postTimes. Only the array text in config.json is replaced, so comments and layout stay.
export function cleanSlots(list) {
  if (!Array.isArray(list)) throw new Error("postTimes must be a list of times");
  const out = [];
  for (const t of list) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(t).trim());
    if (!m || +m[1] > 23 || +m[2] > 59) throw new Error(`"${t}" is not a valid time (use HH:MM, 24-hour, e.g. 07:30 or 18:00)`);
    out.push(`${m[1].padStart(2, "0")}:${m[2]}`);
  }
  const uniq = [...new Set(out)].sort();
  if (!uniq.length) throw new Error("keep at least one publish slot");
  if (uniq.length > 12) throw new Error("at most 12 slots per day");
  return uniq;
}
function setPostTimes(list) {
  const times = cleanSlots(list), file = join(ROOT, "config.json"), text = readFileSync(file, "utf8");
  const re = /("postTimes"\s*:\s*)\[[^\]]*\]/;
  if (!re.test(text)) throw new Error("publish.postTimes not found in config.json");
  writeFileSync(file, text.replace(re, `$1[${times.map((t) => `"${t}"`).join(", ")}]`));
  cfg().publish.postTimes = times; // this server; runs started later read the file
  return times;
}
async function bodyJSON(req) { let b = ""; for await (const c of req) { b += c; if (b.length > 10000) throw new Error("request too large"); } return b ? JSON.parse(b) : {}; }

// Provider calls, cache hits and estimated cost from the ledger the visual engine keeps.
function usage() {
  const db = readJSON(join(DATA, "provider-usage.json"), { providers: {}, updatedAt: null });
  const rows = Object.entries(db.providers).map(([key, v]) => ({ key, ...v }));
  return { rows, totalCostUSD: +rows.reduce((a, r) => a + (r.estimatedCostUSD || 0), 0).toFixed(4), months: db.months || {}, episodes: db.episodes || {}, updatedAt: db.updatedAt };
}

// ---- Visuals (Phase 2): provider status, characters, generated images ----
const engineMod = (file) => import(pathToFileURL(join(PROJECT(), "scripts", file)).href);
let hwCache = { at: 0, v: null };
async function visualsStatus() {
  const vg = cfg().visualGeneration || {};
  const HW = await engineMod("hardware.mjs"), PM = await engineMod("providers/image/provider-manager.mjs");
  if (!hwCache.v || Date.now() - hwCache.at > 60000) hwCache = { at: Date.now(), v: HW.detectHardware({ path: PROJECT() }) };
  const manager = PM.createProviderManager({ config: vg, hardware: hwCache.v });
  const providers = await manager.status(), sel = await manager.select({});
  return {
    enabled: !!vg.enabled, storyboardEnabled: !!cfg().storyboard?.enabled, style: vg.style || "auto", allowMock: !!vg.allowMock, requireRealImages: !!vg.requireRealImages,
    cloud: { enabled: !!vg.cloud?.enabled, provider: vg.cloud?.provider || "pollinations", monthlyBudgetUSD: vg.cloud?.monthlyBudgetUSD || 0, maxCostPerImageUSD: vg.cloud?.maxCostPerImageUSD || 0 },
    hardware: hwCache.v, suitability: HW.localSuitability(hwCache.v), options: HW.assessLocalModels(hwCache.v),
    providers: providers.map((p) => ({ id: p.id, available: p.available, reason: p.reason, info: p.info })),
    selected: sel.id ? { id: sel.id } : { id: null, fallback: sel.fallback, reason: sel.reason },
  };
}
async function visualsLibrary() {
  const { createAssetLibrary } = await engineMod("asset-manager.mjs"), { createCharacterStore } = await engineMod("character-manager.mjs");
  return { assets: createAssetLibrary(join(PROJECT(), "assets", "generated")), characters: createCharacterStore(join(PROJECT(), "src", "characters")) };
}
async function visualsCharacters() {
  const { assets, characters } = await visualsLibrary();
  return characters.list().map((c) => ({ ...c, references: c.referenceImages.map((r) => ({ ...r, file: assets.get(r.assetId)?.file || null })).filter((r) => r.file) }));
}
async function visualsAssets(ep) {
  const { assets } = await visualsLibrary();
  const report = readJSON(join(PROJECT(), "assets", "generated", "metadata", "episodes", ep + ".json"), null);
  const list = assets.list({ episodeId: ep, role: "scene-image" }).map((a) => ({ ...a, processedFile: a.processedFile || null }));
  return { episode: ep, report, assets: list, cost: assets.episodeCost(ep), stats: assets.stats(), regenerating: [...running.keys()].filter((k) => k.startsWith(`vregen:${ep}:`)).map((k) => k.split(":")[2]) };
}
function regenerateImage(ep, scene) {
  const key = `vregen:${ep}:${scene}`;
  if (running.has(key)) return false;
  const p = spawn(process.execPath, [join(PROJECT(), "scripts", "visual-production.mjs"), ep, "--scene", scene, "--regenerate", "--render"], { cwd: PROJECT(), windowsHide: true, stdio: "ignore" });
  running.set(key, p); p.on("close", () => running.delete(key));
  return true;
}
function setVisualsEnabled(on) {
  const file = join(ROOT, "config.json"), text = readFileSync(file, "utf8");
  const re = /("visualGeneration"\s*:\s*\{\s*"enabled"\s*:\s*)(true|false)/;
  if (!re.test(text)) throw new Error("visualGeneration block not found in config.json");
  writeFileSync(file, text.replace(re, `$1${on}`));
  cfg().visualGeneration.enabled = on;
  return on;
}

export function serve(port = 4777) {
  createServer(async (req, res) => {
    const u = new URL(req.url, "http://x");
    const json = (v, code = 200) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(v)); };
    try {
      if (u.pathname === "/") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }); return res.end(readFileSync(join(ROOT, "lib/studio.html"))); }
      if (u.pathname === "/graph") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); return res.end(readFileSync(join(ROOT, "lib/dashboard.html"))); }
      if (u.pathname === "/api/library") return json(library());
      if (u.pathname === "/api/health") { health().then((h) => json(h)).catch((e) => json({ error: e.message }, 500)); return; }
      if (u.pathname === "/api/state") return json(state(u.searchParams.get("date")));
      if (u.pathname === "/api/storyboards") return json(listStoryboards());
      if (u.pathname === "/api/usage") return json(usage());
      if (u.pathname === "/api/visuals/status") { visualsStatus().then(json).catch((e) => json({ error: e.message }, 500)); return; }
      if (u.pathname === "/api/visuals/characters") { visualsCharacters().then(json).catch((e) => json({ error: e.message }, 500)); return; }
      if (u.pathname === "/api/visuals/assets") {
        const ep = u.searchParams.get("ep");
        if (!/^e\d+$/.test(ep || "")) return json({ error: "bad episode" }, 400);
        visualsAssets(ep).then(json).catch((e) => json({ error: e.message }, 500)); return;
      }
      if (req.method === "POST" && u.pathname === "/api/visuals/regenerate") {
        const ep = u.searchParams.get("ep"), scene = u.searchParams.get("scene");
        if (!/^e\d+$/.test(ep || "") || !/^scene-\d{3}$/.test(scene || "")) return json({ error: "bad episode or scene" }, 400);
        if (!existsSync(join(storyboardDir(ep), "storyboard.json"))) return json({ error: `no storyboard for ${ep}` }, 404);
        return regenerateImage(ep, scene) ? json({ ok: true }) : json({ error: `${scene} is already being regenerated` }, 409);
      }
      if (req.method === "POST" && u.pathname === "/api/config/visuals") {
        const on = u.searchParams.get("enabled");
        if (on !== "true" && on !== "false") return json({ error: "enabled must be true or false" }, 400);
        return json({ ok: true, enabled: setVisualsEnabled(on === "true") });
      }
      if (u.pathname === "/api/storyboard") {
        const ep = u.searchParams.get("ep");
        if (!/^e\d+$/.test(ep || "")) return json({ error: "bad episode" }, 400);
        storyboardDetail(ep).then((d) => (d ? json(d) : json({ error: `no storyboard for ${ep}` }, 404))).catch((e) => json({ error: e.message }, 500));
        return;
      }
      if (req.method === "POST" && u.pathname === "/api/storyboard/regenerate") {
        const ep = u.searchParams.get("ep"), scene = u.searchParams.get("scene");
        if (!/^e\d+$/.test(ep || "") || !/^scene-\d{3}$/.test(scene || "")) return json({ error: "bad episode or scene" }, 400);
        if (!existsSync(join(storyboardDir(ep), "storyboard.json"))) return json({ error: `no storyboard for ${ep}` }, 404);
        return regenerateScene(ep, scene) ? json({ ok: true }) : json({ error: `${scene} is already being regenerated` }, 409);
      }
      if (req.method === "POST" && u.pathname === "/api/config/storyboard") {
        const on = u.searchParams.get("enabled");
        if (on !== "true" && on !== "false") return json({ error: "enabled must be true or false" }, 400);
        return json({ ok: true, enabled: setStoryboardEnabled(on === "true") });
      }
      if (req.method === "POST" && u.pathname === "/api/config/slots") {
        try { return json({ ok: true, postTimes: setPostTimes((await bodyJSON(req)).postTimes) }); }
        catch (e) { return json({ error: e.message }, 400); }
      }
      if (u.pathname === "/media") return media(req, res, u.searchParams.get("p"));
      if (req.method === "POST" && u.pathname === "/api/approve") {
        const ep = u.searchParams.get("ep");
        if (!/^e\d+$/.test(ep || "")) return json({ error: "bad episode" }, 400);
        approveLocal(ep); return json({ ok: true });
      }
      if (req.method === "POST" && u.pathname === "/api/reject") {
        const ep = u.searchParams.get("ep"), reason = (u.searchParams.get("reason") || "").slice(0, 500);
        if (!/^e\d+$/.test(ep || "")) return json({ error: "bad episode" }, 400);
        const uploaded = library().videos.find((v) => v.episode === ep && v.youtubeId);
        if (uploaded) return json({ error: `${ep} is already uploaded to YouTube. Delete or make it private in YouTube Studio; the studio cannot remove it.` }, 409);
        rejectLocal(ep, reason); return json({ ok: true });
      }
      if (req.method === "POST" && u.pathname === "/api/cmd") {
        const c = u.searchParams.get("c");
        if (!COMMANDS[c]) return json({ error: "unknown command" }, 400);
        if (running.has(c)) return json({ error: c + " already running" }, 409);
        const p = spawn(process.execPath, [join(ROOT, "agent.mjs"), ...COMMANDS[c]], { cwd: ROOT, windowsHide: true, stdio: "ignore" });
        running.set(c, p); p.on("close", () => running.delete(c));
        return json({ ok: true });
      }
      res.writeHead(404); res.end();
    } catch (e) { json({ error: e.message }, 500); }
  }).listen(port, "127.0.0.1", () => {
    const url = `http://127.0.0.1:${port}`;
    console.log(`Dashboard: ${url}  (Ctrl+C to stop)`);
    if (!process.env.NO_OPEN) exec(`start "" "${url}"`);
  });
}
