// Visual engine: takes a validated storyboard and produces the video, choosing a production method per scene.
//   motion-graphics     animated headline, optional stat bars, procedural background
//   ai-image            a generated still (provider) with camera movement
//   still-animation     same as ai-image, always animated with the scene's camera movement
//   video-clip          a generated clip (video provider) trimmed to the scene
//   character-animation the Dhun mascot, or a generated character image with gentle motion
//   mascot              Dhun on a procedural background, alternating poses and bouncing
//   audio-reactive      waveform and frequency bars driven by the scene's narration
// Providers are free mocks by default. Scenes are cached, so a changed scene can be re-made without touching the rest.
//
// Usage: node scripts/visual-engine.mjs <episode> [--scene scene-003] [--force]
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { ROOT, OUT, FONT, SIZE, wrap, duration, readScript } from "./lib.mjs";
import { PAD, storyboardDir, storyboardFile, loadStoryboard } from "./storyboard.mjs";
import { directionFor } from "./direction.mjs";
import { mascotPose } from "./mascot.mjs";
import { getImageProvider, generateImage } from "./providers/image/image-provider.mjs";
import { getVideoProvider, generateClip } from "./providers/video/video-provider.mjs";
import { createLedger } from "./providers/usage.mjs";
import { checkAssets, assertValid } from "../../lib/quality-manager.mjs";

const ENGINE_VERSION = 1;
const fp = (p) => resolve(p).replace(/\\/g, "/").replace(/:/g, "\\\\:"); // value inside an ffmpeg filter
const ip = (p) => resolve(p).replace(/\\/g, "/");                          // plain file argument
const font = fp(FONT);

function ffm(args) {
  execFileSync("ffmpeg", ["-y", "-v", "error", ...args], { stdio: ["ignore", "inherit", "inherit"] });
}

// Camera movement text from the storyboard -> a zoompan filter (frames = scene length at 30 fps).
export function kenBurns(movement = "", frames = 90, kind = "") {
  const m = `${movement} ${kind}`.toLowerCase(), N = Math.max(frames, 1);
  let z = `1.0+0.12*on/${N}`, x = "iw/2-(iw/zoom/2)", y = "ih/2-(ih/zoom/2)";
  if (/pull back|zoom out|dolly out|crane down/.test(m)) z = `1.16-0.12*on/${N}`;
  else if (/push|dolly in|zoom in|crane up/.test(m)) z = `1.0+0.16*on/${N}`;
  else if (/pan left/.test(m)) { z = "1.14"; x = `(iw-iw/zoom)*(1-on/${N})`; }
  else if (/pan right/.test(m)) { z = "1.14"; x = `(iw-iw/zoom)*on/${N}`; }
  else if (/tilt up/.test(m)) { z = "1.14"; y = `(ih-ih/zoom)*(1-on/${N})`; }
  else if (/tilt down/.test(m)) { z = "1.14"; y = `(ih-ih/zoom)*on/${N}`; }
  else if (/handheld|shake/.test(m)) { z = "1.07"; x = "iw/2-(iw/zoom/2)+16*sin(on/6)"; y = "ih/2-(ih/zoom/2)+12*sin(on/8)"; }
  else if (/breath|subtle/.test(m)) z = "1.05+0.02*sin(on/10)";
  else if (/static|still|locked/.test(m)) z = "1.0";
  return `scale=1620:2880,zoompan=z='${z}':x='${x}':y='${y}':d=1:s=${SIZE.w}x${SIZE.h}:fps=30`;
}

const fingerprint = (sc, names, extra = "") => createHash("sha1").update(JSON.stringify({ sc, names, v: ENGINE_VERSION, ...(extra ? { extra } : {}) })).digest("hex").slice(0, 12);

// One scene's audio (its narration lines joined, with the same pause render.mjs uses). Needed for audio-reactive scenes.
function sceneAudio(sc, voiceDir, lineSeconds, file) {
  const [a, b] = sc.lineRange, inputs = [], parts = [];
  for (let l = a, k = 0; l <= b; l++, k++) {
    inputs.push("-i", ip(join(voiceDir, `line-${String(l).padStart(2, "0")}.mp3`)));
    parts.push(`[${k}:a]apad=pad_dur=${PAD}[p${k}]`);
  }
  const n = parts.length;
  ffm([...inputs, "-filter_complex", `${parts.join(";")};${parts.map((_, k) => `[p${k}]`).join("")}concat=n=${n}:v=0:a=1[a]`, "-map", "[a]", ip(file)]);
}

async function baseClip(sc, ctx) {
  // Phase 2 hook (optional): the visual production step may supply the animated clip for scenes that use a generated image.
  if (ctx.visuals?.baseClip) { const custom = await ctx.visuals.baseClip(sc, ctx); if (custom) return custom; }
  const { dir, d, direction, imageProvider, videoProvider, ledger, force, voiceDir, lineSeconds, assets } = ctx;
  const frames = Math.round(d * 30), out = join(dir, `${sc.sceneId}-base.mp4`);
  const palette = direction.palette;
  const bg = async (label) => (await generateImage(ctx.localProvider, { sceneId: sc.sceneId + "-bg", prompt: sc.environment || sc.visualDescription, width: SIZE.w, height: SIZE.h, seed: ctx.seed, palette, label, style: ctx.storyboard.visualStyle }, { assetsDir: ctx.assetsDir, force, ledger })).file;
  const still = async () => {
    const meta = await generateImage(imageProvider, { sceneId: sc.sceneId, prompt: sc.imagePrompt || sc.visualDescription, negativePrompt: sc.negativePrompt, width: SIZE.w, height: SIZE.h, seed: ctx.seed, palette, label: sc.sceneId, style: ctx.storyboard.visualStyle }, { assetsDir: ctx.assetsDir, force, ledger });
    assets.push(meta);
    return meta.file;
  };
  const toVideo = (img, vf) => ffm(["-loop", "1", "-framerate", "30", "-t", d.toFixed(2), "-i", ip(img), "-vf", `${vf},format=yuv420p`, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-an", ip(out)]);

  switch (sc.visualType) {
    case "ai-image":
    case "still-animation":
      toVideo(await still(), kenBurns(sc.camera?.movement, frames, sc.animation?.type));
      break;
    case "motion-graphics":
      toVideo(await bg("motion"), kenBurns("slow push in", frames));
      break;
    case "video-clip": {
      const img = await still();
      const clipLen = Math.min(d, 8);
      const meta = await generateClip(videoProvider, { sceneId: sc.sceneId, prompt: sc.videoPrompt || sc.imagePrompt, imageFile: img, duration: clipLen, width: SIZE.w, height: SIZE.h, seed: ctx.seed }, { assetsDir: ctx.assetsDir, force, ledger });
      assets.push(meta);
      ffm(["-stream_loop", "-1", "-i", ip(meta.file), "-t", d.toFixed(2), "-vf", `scale=${SIZE.w}:${SIZE.h},fps=30,format=yuv420p`, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-an", ip(out)]);
      break;
    }
    case "character-animation":
    case "mascot": {
      const custom = (sc.characterReferences || []).filter((c) => c !== "dhun");
      if (sc.visualType === "character-animation" && custom.length) { // a non-mascot character: generated image with a gentle breathing motion
        toVideo(await still(), kenBurns("breathing", frames, sc.animation?.type));
        break;
      }
      const bgImg = await bg("mascot");
      const poseA = await mascotPose(sc.animation?.pose, { fallbackText: sc.subtitle || sc.narration });
      const poseB = await mascotPose("happy");
      const bob = "'560+18*sin(2*PI*t*2)'";
      ffm(["-loop", "1", "-framerate", "30", "-t", d.toFixed(2), "-i", ip(bgImg), "-loop", "1", "-t", d.toFixed(2), "-i", ip(poseA), "-loop", "1", "-t", d.toFixed(2), "-i", ip(poseB),
        "-filter_complex", `[0:v]${kenBurns("slow push in", frames)},format=yuv420p[b];[1:v]format=rgba[a];[2:v]format=rgba[c];[b][a]overlay=330:${bob}:enable='lt(mod(t,0.5),0.25)'[x];[x][c]overlay=330:${bob}:enable='gte(mod(t,0.5),0.25)'[v]`,
        "-map", "[v]", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-an", ip(out)]);
      break;
    }
    case "audio-reactive": {
      const bgImg = await bg("reactive");
      const wav = join(dir, `${sc.sceneId}-voice.wav`);
      sceneAudio(sc, voiceDir, lineSeconds, wav);
      ffm(["-loop", "1", "-framerate", "30", "-t", d.toFixed(2), "-i", ip(bgImg), "-i", ip(wav),
        "-filter_complex", `[1:a]asplit=2[w][f];[w]showwaves=s=${SIZE.w}x380:mode=cline:rate=30:colors=#ffb43a|#f472b6:scale=sqrt,format=rgba,colorkey=0x000000:0.18:0.1[wv];[f]showfreqs=s=${SIZE.w}x300:mode=bar:fscale=log:colors=#a78bfa|#ff9f1c:win_size=2048,format=rgba,colorkey=0x000000:0.18:0.1[fq];[0:v]scale=${SIZE.w}:${SIZE.h},format=yuv420p[b];[b][wv]overlay=0:700[x];[x][fq]overlay=0:1150[v]`,
        "-map", "[v]", "-t", d.toFixed(2), "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-an", ip(out)]);
      break;
    }
    default:
      throw new Error(`${sc.sceneId}: unsupported visualType "${sc.visualType}"`);
  }
  return out;
}

// Text on top of the base clip: headline, stat bars, subtitle and the scene's entry transition.
function finishClip(sc, base, ctx) {
  const { dir, d, direction } = ctx, out = join(dir, `${sc.sceneId}.mp4`), f = [];
  const textFile = (name, text) => { const p = join(dir, `${sc.sceneId}-${name}.txt`); writeFileSync(p, text); return fp(p); };
  const dt = (name, text, opts) => `drawtext=fontfile=${font}:textfile=${textFile(name, text)}:${opts}`;

  const headline = sc.motion?.headline || (sc.visualType === "motion-graphics" ? sc.subtitle : "");
  if (headline) f.push(dt("headline", wrap(headline, 15), "fontcolor=white:fontsize=96:line_spacing=16:x=(w-text_w)/2:y=230:alpha='min(1,t/0.4)':shadowcolor=black@0.6:shadowx=3:shadowy=3"));
  (sc.motion?.stats || []).slice(0, 4).forEach((s, i, all) => {
    const max = Math.max(...all.map((x) => x.value), 1), y = 760 + i * 150, w = Math.round(760 * (s.value / max));
    f.push(`drawbox=x=160:y=${y + 54}:w=${Math.max(w, 8)}:h=44:color=${direction.palette[2].replace("#", "0x")}@0.95:t=fill:enable='gte(t,${(0.3 + i * 0.25).toFixed(2)})'`);
    f.push(dt(`stat${i}`, `${s.label}  ${s.value}`, `fontcolor=white:fontsize=48:x=160:y=${y}:enable='gte(t,${(0.3 + i * 0.25).toFixed(2)})'`));
  });
  const cues = sc.subtitles?.length ? sc.subtitles : sc.subtitle ? [{ text: sc.subtitle, start: 0, end: d + 1 }] : [];
  cues.forEach((c, i) => { // one cue per narration line, shown while that line is spoken
    const small = c.text.length > 90, text = wrap(c.text, small ? 30 : 24);
    f.push(dt(`sub${i}`, text, `fontcolor=white:fontsize=${small ? 50 : 58}:line_spacing=10:x=(w-text_w)/2:y=1380:box=1:boxcolor=black@0.45:boxborderw=24:enable='between(t,${c.start},${c.end})'`));
  });
  const fadeLen = sc.transition === "dissolve" ? 0.4 : ["fade", "smooth-cinematic-cut"].includes(sc.transition) ? 0.25 : 0; // whip and zoom behave as a cut for now
  if (fadeLen) f.push(`fade=t=in:st=0:d=${fadeLen}`);
  f.push("format=yuv420p");
  ffm(["-i", ip(base), "-vf", f.join(","), "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-an", ip(out)]);
  return out;
}

// Main entry. Returns the files it made. Existing scene clips are reused unless their storyboard entry or providers changed.
export async function renderStoryboard({ storyboard, slug, voiceDir, outDir = OUT, imageProvider = "mock", videoProvider = "mock", ledgerFile, force = false, only = [], log = console.log, visuals = null }) {
  const sb = storyboard, ep = sb.episodeId;
  const dir = storyboardDir(ep, outDir), scenesDir = join(dir, "scenes"), assetsDir = join(dir, "assets");
  mkdirSync(scenesDir, { recursive: true }); mkdirSync(assetsDir, { recursive: true });

  const direction = directionFor(sb.contentType);
  const ctx0 = { storyboard: sb, direction, visuals, ledger: createLedger(ledgerFile || join(ROOT, "..", "data", "provider-usage.json")), force, voiceDir, assets: [],
    imageProvider: await getImageProvider(imageProvider), localProvider: await getImageProvider("local"), videoProvider: await getVideoProvider(videoProvider), seed: parseInt(createHash("sha1").update(ep).digest("hex").slice(0, 6), 16) };
  const names = [ctx0.imageProvider.name, ctx0.videoProvider.name];

  const timing = join(voiceDir, "timing.json");
  const lineSeconds = existsSync(timing) ? JSON.parse(readFileSync(timing, "utf8")).durations
    : Array.from({ length: Math.max(...sb.scenes.map((s) => s.lineRange[1])) + 1 }, (_, l) => duration(join(voiceDir, `line-${String(l).padStart(2, "0")}.mp3`)));

  const clips = [], report = [];
  for (const sc of sb.scenes) {
    const sceneJson = join(scenesDir, `${sc.sceneId}.json`), clip = join(scenesDir, `${sc.sceneId}.mp4`), fpr = fingerprint(sc, names, visuals?.fingerprint?.(sc) || "");
    const wanted = !only.length || only.includes(sc.sceneId);
    const same = existsSync(clip) && existsSync(sceneJson) && JSON.parse(readFileSync(sceneJson, "utf8")).fingerprint === fpr;
    if (same && !(force && wanted) ) { clips.push(clip); report.push({ sceneId: sc.sceneId, reused: true }); continue; }
    if (!wanted) { if (!existsSync(clip)) throw new Error(`${sc.sceneId} has not been made yet and was not selected`); clips.push(clip); report.push({ sceneId: sc.sceneId, reused: true }); continue; }
    log(`  ${sc.sceneId} (${sc.visualType}, ${sc.duration}s)`);
    const ctx = { ...ctx0, dir: scenesDir, assetsDir, d: sc.duration, lineSeconds };
    const base = await baseClip(sc, ctx);
    finishClip(sc, base, ctx);
    writeFileSync(sceneJson, JSON.stringify({ fingerprint: fpr, madeAt: new Date().toISOString() }));
    clips.push(clip); report.push({ sceneId: sc.sceneId, reused: false });
  }
  assertValid(checkAssets(sb, Object.fromEntries(sb.scenes.map((s) => [s.sceneId, [join(scenesDir, `${s.sceneId}.mp4`)]]))), "scene assets");

  // join the scene clips (same codec settings, so no re-encode)
  const list = join(dir, "scenes.txt"), joined = join(dir, "joined.mp4");
  writeFileSync(list, clips.map((c) => `file '${ip(c)}'`).join("\n"));
  ffm(["-f", "concat", "-safe", "0", "-i", ip(list), "-c", "copy", ip(joined)]);

  // narration lines at their start times
  const inputs = [], filters = [], labels = []; let t = 0;
  for (const sc of sb.scenes) {
    let at = t;
    for (let l = sc.lineRange[0]; l <= sc.lineRange[1]; l++) {
      const k = labels.length, ms = Math.round(at * 1000);
      inputs.push("-i", ip(join(voiceDir, `line-${String(l).padStart(2, "0")}.mp3`)));
      filters.push(`[${k}:a]adelay=${ms}|${ms}[a${k}]`); labels.push(`[a${k}]`);
      at += lineSeconds[l] + PAD;
    }
    t += sc.duration;
  }
  const audio = join(dir, "audio.m4a");
  ffm([...inputs, "-filter_complex", `${filters.join(";")};${labels.join("")}amix=inputs=${labels.length}:normalize=0[aout]`, "-map", "[aout]", "-c:a", "aac", "-b:a", "128k", ip(audio)]);

  const videoFile = join(dir, `${ep}-${slug || "episode"}.mp4`);
  ffm(["-i", ip(joined), "-i", ip(audio), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-shortest", ip(videoFile)]);

  // cover and contact sheet
  const coverFile = join(dir, `${ep}-cover.jpg`), reviewFile = join(dir, "review.jpg"), framesDir = join(dir, "frames");
  rmSync(framesDir, { recursive: true, force: true }); mkdirSync(framesDir, { recursive: true });
  ffm(["-ss", String(Math.min(1.5, sb.totalSeconds / 2)), "-i", ip(videoFile), "-frames:v", "1", "-q:v", "3", ip(coverFile)]);
  clips.forEach((c, i) => ffm(["-ss", "0.6", "-i", ip(c), "-frames:v", "1", ip(join(framesDir, `f-${String(i).padStart(2, "0")}.png`))]));
  const cols = Math.min(6, clips.length);
  ffm(["-start_number", "0", "-i", ip(join(framesDir, "f-%02d.png")), "-vf", `scale=270:480,tile=${cols}x${Math.ceil(clips.length / cols)}:padding=8:margin=8:color=black`, "-frames:v", "1", "-q:v", "3", ip(reviewFile)]);

  // asset metadata (kept across runs, newest entry per file wins)
  const assetsFile = join(dir, "assets.json");
  const prev = existsSync(assetsFile) ? JSON.parse(readFileSync(assetsFile, "utf8")) : [];
  const merged = [...prev.filter((p) => !ctx0.assets.some((a) => a.file === p.file)), ...ctx0.assets];
  writeFileSync(assetsFile, JSON.stringify(merged, null, 2));

  return { videoFile, coverFile, reviewFile, assetsFile, scenes: report, usage: ctx0.ledger.summary() };
}

// CLI
if (process.argv[1] && process.argv[1].endsWith("visual-engine.mjs")) {
  const args = process.argv.slice(2), ep = args.find((a) => !a.startsWith("--") && !args[args.indexOf(a) - 1]?.startsWith("--scene"));
  if (!ep) { console.error("usage: node scripts/visual-engine.mjs <episode> [--scene scene-003] [--force]"); process.exit(1); }
  const si = args.indexOf("--scene");
  const sb = loadStoryboard(storyboardFile(ep));
  const cfgFile = join(ROOT, "..", "config.json");
  const sbCfg = existsSync(cfgFile) ? JSON.parse(readFileSync(cfgFile, "utf8")).storyboard || {} : {};
  renderStoryboard({ storyboard: sb, slug: readScript(ep).slug, voiceDir: join(OUT, ep, "voice"), imageProvider: sbCfg.imageProvider || "mock", videoProvider: sbCfg.videoProvider || "mock",
    force: args.includes("--force"), only: si >= 0 ? [args[si + 1]] : [] })
    .then((r) => console.log(`storyboard video: ${r.videoFile}`)).catch((e) => { console.error(e.message); process.exit(1); });
}
