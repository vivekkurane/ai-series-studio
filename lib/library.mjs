// Video library: every video the engine created, matched with its upload and approval state.
import { readdirSync, statSync, existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { ROOT, DATA, cfg, posted, readJSON } from "./store.mjs";

const PROJECT = () => resolve(ROOT, cfg().video.project);
const durationCache = new Map();

function durationOf(file, mtime) {
  const key = file + ":" + mtime;
  if (!durationCache.has(key)) {
    try {
      const out = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" });
      durationCache.set(key, Math.round(parseFloat(out)));
    } catch { durationCache.set(key, null); }
  }
  return durationCache.get(key);
}

const humanize = (slug) => (slug || "").replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

function approvalState(ep) {
  const f = join(DATA, "approvals", ep + ".txt");
  if (!existsSync(f)) return null;
  const t = readFileSync(f, "utf8");
  return /^APPROVED/.test(t) ? "approved" : /^REJECTED/.test(t) ? "rejected" : "pending";
}

export function library() {
  const out = join(PROJECT(), "out");
  const scripts = readJSON(join(PROJECT(), "src/scripts.json"), {});
  const uploads = posted.get();
  const now = Date.now();
  const videos = [];

  const files = [];
  for (const d of existsSync(out) ? readdirSync(out) : []) {
    const dir = join(out, d);
    if (!statSync(dir).isDirectory()) continue;
    for (const f of readdirSync(dir)) if (f.endsWith(".mp4")) files.push({ dir, f });
    const sbDir = join(dir, "storyboard"); // videos made by the storyboard pipeline
    if (existsSync(sbDir)) for (const f of readdirSync(sbDir)) if (/^e\d+-.+\.mp4$/.test(f)) files.push({ dir: sbDir, f, storyboard: true });
  }
  const samePath = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase();
  const standardEps = new Set(files.filter((x) => !x.storyboard).map((x) => (/^(e\d+)-/.exec(x.f) || [])[1]).filter(Boolean));
  for (const { dir, f, storyboard } of files) {
    const base = f.slice(0, -4);
    const m = /^(e\d+)-(.*)$/.exec(base);
    const ep = m ? m[1] : "example";
    const slug = m ? m[2] : base;
    const path = join(dir, f);
    const st = statSync(path);
    const isBackup = /uploaded-v\d+$/.test(slug);
    // An upload belongs to the file it was published from. Older records have no file and mean the standard video.
    const up = ep !== "example" && !isBackup ? uploads.filter((u) => u.episode === ep && u.youtubeId && (u.file ? samePath(u.file, path) : !storyboard)).at(-1) : null;
    const cover = join(dir, `${ep}-cover.jpg`);
    const sheet = join(dir, "review.jpg");

    let status;
    if (isBackup) status = "backup";
    else if (up) status = new Date(up.postAt) > new Date() ? "scheduled" : "live";
    else if (storyboard && standardEps.has(ep)) status = "created";
    else if (approvalState(ep) === "approved") status = "approved";
    else if (approvalState(ep) === "rejected") status = "rejected";
    else if (approvalState(ep) === "pending") status = "awaiting";
    else status = "created";

    videos.push({
      id: f,
      episode: ep,
      title: up?.title || scripts[ep]?.title || humanize(slug),
      status,
      isExample: ep === "example",
      variant: storyboard ? "storyboard" : "standard",
      createdAt: st.mtimeMs,
      sizeMB: +(st.size / 1e6).toFixed(1),
      seconds: durationOf(path, st.mtimeMs),
      path,
      cover: existsSync(cover) ? cover : null,
      sheet: existsSync(sheet) ? sheet : null,
      youtubeId: up?.youtubeId || null,
      youtubeUrl: up?.youtubeId ? `https://youtube.com/shorts/${up.youtubeId}` : null,
      publishAt: up?.postAt || null,
      channel: up ? cfg().channel : null,
    });
  }
  videos.sort((a, b) => b.createdAt - a.createdAt);

  const count = (s) => videos.filter((v) => v.status === s).length;
  const real = videos.filter((v) => v.status !== "backup");
  return {
    channel: cfg().channel,
    handle: cfg().myChannel,
    postTimes: cfg().publish.postTimes || [cfg().publish.postTime],
    stats: {
      created: real.length,
      awaiting: count("awaiting"),
      approved: count("approved"),
      rejected: count("rejected"),
      scheduled: count("scheduled"),
      live: count("live"),
      totalMB: +real.reduce((a, v) => a + v.sizeMB, 0).toFixed(1),
      uploads: uploads.filter((u) => u.youtubeId).length,
    },
    videos,
    checkedAt: now,
  };
}
