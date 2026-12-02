// Turns a still image into an animated clip with FFmpeg and Sharp. Modular: another animator (a real image-to-video model)
// can be registered later with registerAnimator() and chosen per call, without touching the storyboard or the renderer.
import { execFileSync } from "node:child_process";
import { mkdirSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { kenBurns } from "./visual-engine.mjs";

export const MOTIONS = ["push-in", "pull-out", "pan-left", "pan-right", "tilt-up", "tilt-down", "handheld", "parallax", "still"];
export const OVERLAYS = ["particles-dust", "particles-bokeh", "particles-petals", "particles-sparkle", "light-leak", "vignette"];
const KB_TEXT = { "push-in": "slow push in", "pull-out": "pull back", "pan-left": "pan left", "pan-right": "pan right", "tilt-up": "tilt up", "tilt-down": "tilt down", handheld: "handheld", still: "static" };
const DEFAULT_ROTATION = ["push-in", "pan-right", "pull-out", "tilt-up", "pan-left", "tilt-down"];

// What the storyboard says about the camera wins. Otherwise the mood decides.
const MOOD_RULES = [
  [/romantic|love|tender|sweet|warm/, { motion: ["push-in", "pan-right"], overlays: ["particles-petals", "light-leak"], speed: 0.8 }],
  [/suspense|mystery|tense|fear|dark|thriller|ominous/, { motion: ["push-in", "handheld"], overlays: ["particles-dust", "vignette"], speed: 0.6 }],
  [/hope|inspir|triumph|uplift|dawn|sunrise|golden/, { motion: ["pull-out", "tilt-up"], overlays: ["light-leak", "particles-dust"], speed: 1 }],
  [/sad|melanchol|lonely|grief|rain|emotional/, { motion: ["pull-out", "pan-left"], overlays: ["particles-bokeh", "vignette"], speed: 0.7 }],
  [/beat|dance|energ|party|fun|chorus|music|playful/, { motion: ["parallax", "pan-right", "push-in"], overlays: ["particles-sparkle"], speed: 1.4 }],
  [/tech|\bai\b|futur|cyber|digital|data|news|curious/, { motion: ["pan-left", "push-in", "tilt-down"], overlays: ["particles-sparkle", "vignette"], speed: 1 }],
];
const explicit = (t) => {
  if (/parallax/.test(t)) return "parallax";
  if (/pull back|zoom out|dolly out|pull-out|crane down/.test(t)) return "pull-out";
  if (/push|dolly in|zoom in|crane up/.test(t)) return "push-in";
  if (/pan left/.test(t)) return "pan-left"; if (/pan right/.test(t)) return "pan-right";
  if (/tilt up/.test(t)) return "tilt-up"; if (/tilt down/.test(t)) return "tilt-down";
  if (/handheld|shake/.test(t)) return "handheld";
  if (/static|locked|still/.test(t)) return "still";
  return null;
};

// Choose the motion and atmosphere for one scene. `previous` is the motion planned for the scene before, so effects do not repeat.
export function planMotion({ scene, style = "realistic", index = 0, previous = null, options = {} }) {
  const { particles = true, parallax = true } = options;
  // The music mood is the clearest statement of feeling, so it is read first; lighting and animation notes only break a tie.
  // Continuity notes are not read: they talk about palettes and outfits ("warm amber jacket"), not about the mood of the scene.
  const mood = `${scene.musicMood || ""} ${scene.lighting || ""} ${scene.animation?.type || ""}`.toLowerCase();
  const rule = (MOOD_RULES.find(([re]) => re.test((scene.musicMood || "").toLowerCase())) || MOOD_RULES.find(([re]) => re.test(mood)))?.[1] || { motion: [], overlays: [], speed: 1 };
  let name = explicit(`${scene.camera?.movement || ""} ${scene.animation?.type || ""} ${scene.animation?.instructions || ""}`.toLowerCase()), reason = "the storyboard names this camera move";
  if (!name) { name = rule.motion[index % Math.max(rule.motion.length, 1)]; reason = name ? "chosen from the scene's mood" : ""; }
  if (!name) { name = DEFAULT_ROTATION[index % DEFAULT_ROTATION.length]; reason = "default rotation, so scenes do not all move the same way"; }
  if (name === "parallax" && !parallax) { name = "push-in"; reason += " (parallax is turned off)"; }
  if (previous && name === previous.name) { // the same move twice in a row is almost always a repeated default, so the second one is varied
    const pool = [...new Set([...rule.motion, ...DEFAULT_ROTATION])].filter((m) => m !== previous.name && (m !== "parallax" || parallax));
    const alt = pool[index % pool.length]; // rotate through the pool (by scene number) so the alternatives vary too
    if (alt) { name = alt; reason = `changed from ${previous.name} so consecutive scenes differ`; }
  }
  const wantsParticles = /particle|petal|sparkle|dust|bokeh/.test(mood);
  const overlays = particles ? [...new Set([...(rule.overlays || []), ...(wantsParticles && !(rule.overlays || []).some((o) => o.startsWith("particles")) ? ["particles-dust"] : [])])].slice(0, 2) : (rule.overlays || []).filter((o) => !o.startsWith("particles")).slice(0, 2);
  return { name, overlays, speed: rule.speed, style, reason };
}

const rng = (seed) => { let s = parseInt(createHash("sha1").update(String(seed)).digest("hex").slice(0, 8), 16) || 1; return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296; };

// Transparent sprite layers, drawn once with Sharp and cached. Particle sheets are 2x frame height so they can scroll.
export async function overlayFile(kind, cacheDir) {
  mkdirSync(cacheDir, { recursive: true });
  const file = join(cacheDir, `${kind}.png`);
  if (existsSync(file)) return file;
  const W = 1080, H = kind.startsWith("particles") ? 3840 : 1920, r = rng(kind);
  let body = "", blur = 0;
  if (kind === "light-leak") {
    body = `<defs><radialGradient id="g" cx="0.9" cy="0.08" r="0.8"><stop offset="0" stop-color="#ffb347" stop-opacity="0.55"/><stop offset="0.5" stop-color="#ff7a59" stop-opacity="0.18"/><stop offset="1" stop-color="#ff7a59" stop-opacity="0"/></radialGradient></defs><rect width="${W}" height="${H}" fill="url(#g)"/>`;
  } else {
    const spec = { "particles-dust": { n: 90, r: [2, 5], c: ["#ffe9c4", "#ffffff"], o: [0.25, 0.6], b: 1.2 }, "particles-bokeh": { n: 26, r: [24, 70], c: ["#ffd9a0", "#ffffff", "#a5d8ff"], o: [0.08, 0.2], b: 6 },
      "particles-petals": { n: 40, r: [8, 16], c: ["#ffc2d9", "#ff9ec4", "#ffe0ec"], o: [0.55, 0.9], b: 0.8, petal: true }, "particles-sparkle": { n: 70, r: [2, 6], c: ["#ffffff", "#fff3b0", "#b8f1ff"], o: [0.5, 1], b: 0.6 } }[kind];
    if (!spec) throw new Error(`unknown overlay "${kind}"`);
    blur = spec.b;
    for (let i = 0; i < spec.n; i++) {
      const x = Math.round(r() * W), y = Math.round(r() * H), rad = spec.r[0] + r() * (spec.r[1] - spec.r[0]), c = spec.c[Math.floor(r() * spec.c.length)], o = (spec.o[0] + r() * (spec.o[1] - spec.o[0])).toFixed(2);
      body += spec.petal ? `<ellipse cx="${x}" cy="${y}" rx="${(rad * 1.6).toFixed(1)}" ry="${rad.toFixed(1)}" fill="${c}" opacity="${o}" transform="rotate(${Math.round(r() * 180)} ${x} ${y})"/>` : `<circle cx="${x}" cy="${y}" r="${rad.toFixed(1)}" fill="${c}" opacity="${o}"/>`;
    }
    body = `<defs><filter id="b"><feGaussianBlur stdDeviation="${blur}"/></filter></defs><g filter="url(#b)">${body}</g>`;
  }
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${body}</svg>`)).png().toFile(file);
  return file;
}

// Soft elliptical mask used to lift the subject off a blurred background (cheap 2.5D parallax; it assumes the subject is near the centre).
export async function parallaxMask(cacheDir) {
  mkdirSync(cacheDir, { recursive: true });
  const file = join(cacheDir, "parallax-mask.png");
  if (existsSync(file)) return file;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920"><defs><filter id="b"><feGaussianBlur stdDeviation="46"/></filter></defs><rect width="1080" height="1920" fill="black"/><ellipse cx="540" cy="900" rx="360" ry="780" fill="white" filter="url(#b)"/></svg>`;
  await sharp(Buffer.from(svg)).greyscale().png().toFile(file);
  return file;
}

// Colour grade, vignette and light leak do not change over time, so they are applied ONCE to the still with Sharp.
// Doing the same with FFmpeg filters on every frame was about 5 times slower on a laptop CPU. Film grain stays off unless asked for (it is slow).
const vignetteSvg = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><radialGradient id="v" cx="0.5" cy="0.5" r="0.75"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.55"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#v)"/></svg>`;
const leakSvg = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><radialGradient id="g" cx="0.9" cy="0.08" r="0.8"><stop offset="0" stop-color="#ffb347" stop-opacity="0.5"/><stop offset="0.5" stop-color="#ff7a59" stop-opacity="0.16"/><stop offset="1" stop-color="#ff7a59" stop-opacity="0"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`;
export async function prepareStill({ imageFile, style = "realistic", overlays = [], cacheDir }) {
  const key = createHash("sha1").update(JSON.stringify({ imageFile, style, v: overlays.filter((o) => o === "vignette" || o === "light-leak").sort() })).digest("hex").slice(0, 12);
  mkdirSync(join(cacheDir, "baked"), { recursive: true });
  const out = join(cacheDir, "baked", `${key}.png`);
  if (existsSync(out)) return out;
  const { width: w, height: h } = await sharp(imageFile).metadata();
  let img = style === "anime"
    ? sharp(imageFile).modulate({ saturation: 1.18 }).linear(1.04, -4)
    : sharp(imageFile).modulate({ saturation: 0.96 }).linear(1.06, -8).recomb([[1.03, 0, 0], [0, 1, 0], [0, 0, 0.97]]); // slightly warm highlights
  const layers = [];
  if (overlays.includes("light-leak")) layers.push({ input: Buffer.from(leakSvg(w, h)), blend: "screen" });
  if (overlays.includes("vignette")) layers.push({ input: Buffer.from(vignetteSvg(w, h)), blend: "over" });
  if (layers.length) img = sharp(await img.png().toBuffer()).composite(layers);
  await img.png().toFile(out);
  return out;
}
const fpath = (p) => resolve(p).replace(/\\/g, "/");

// Two cached layers for the 2.5D effect: a blurred, enlarged background and a subject-centred foreground with a soft alpha edge.
async function parallaxLayers(imageFile, cacheDir) {
  const key = createHash("sha1").update(imageFile).digest("hex").slice(0, 12), dir = join(cacheDir, "parallax");
  mkdirSync(dir, { recursive: true });
  const bg = join(dir, `${key}-bg.png`), fg = join(dir, `${key}-fg.png`);
  if (existsSync(bg) && existsSync(fg)) return { bg, fg };
  await sharp(imageFile).resize(1350, 2400, { fit: "cover" }).blur(16).png().toFile(bg);
  const [W, H] = [1188, 2112];
  const mask = await sharp(await parallaxMask(cacheDir)).resize(W, H).greyscale().raw().toBuffer();
  const rgb = await sharp(imageFile).resize(W, H, { fit: "cover" }).removeAlpha().raw().toBuffer();
  await sharp(rgb, { raw: { width: W, height: H, channels: 3 } }).joinChannel(mask, { raw: { width: W, height: H, channels: 1 } }).png().toFile(fg);
  return { bg, fg };
}

async function ffmpegAnimate({ imageFile, duration, motion, outFile, style = "realistic", cacheDir }) {
  const d = Math.max(0.5, duration), frames = Math.round(d * 30), speed = motion.speed || 1;
  imageFile = await prepareStill({ imageFile, style, overlays: motion.overlays || [], cacheDir });
  const inputs = ["-loop", "1", "-framerate", "30", "-t", d.toFixed(2), "-i", fpath(imageFile)], chain = [];
  let idx = 1, cur;
  if (motion.name === "parallax") {
    // The blurred background and the masked foreground are made once with Sharp; FFmpeg only slides them against each other.
    const layers = await parallaxLayers(imageFile, cacheDir);
    inputs.splice(0, inputs.length, "-loop", "1", "-framerate", "30", "-t", d.toFixed(2), "-i", fpath(layers.bg), "-loop", "1", "-framerate", "30", "-t", d.toFixed(2), "-i", fpath(layers.fg));
    idx = 2;
    const a = (28 * speed).toFixed(1), b = (60 * speed).toFixed(1);
    chain.push(`[0:v]crop=1080:1920:x='135+${a}*sin(t*0.9)':y='240+${a}*sin(t*0.6)'[bg]`, `[1:v]format=rgba[fg]`,
      `[bg][fg]overlay=x='(W-w)/2-${b}*sin(t*0.9)':y='(H-h)/2-${b}*sin(t*0.6)'[m0]`);
    cur = "[m0]";
  } else {
    chain.push(`[0:v]${kenBurns(KB_TEXT[motion.name] || "static", frames)}[m0]`);
    cur = "[m0]";
  }
  for (const o of motion.overlays || []) {
    if (o === "vignette" || o === "light-leak") continue; // already baked into the still by prepareStill()
    inputs.push("-loop", "1", "-framerate", "30", "-t", d.toFixed(2), "-i", fpath(await overlayFile(o, cacheDir)));
    const px = (70 * speed).toFixed(0), rise = o === "particles-dust" || o === "particles-sparkle";
    chain.push(`[${idx}:v]format=rgba[p${idx}]`, `${cur}[p${idx}]overlay=x='${rise ? "18" : "-24"}*sin(t*0.8)':y='${rise ? `-mod(t*${px},1920)` : `mod(t*${px},1920)-1920`}':shortest=1[o${idx}]`);
    cur = `[o${idx}]`; idx++;
  }
  chain.push(`${cur}${motion.grain ? "noise=alls=4:allf=t," : ""}format=yuv420p[vout]`);
  execFileSync("ffmpeg", ["-y", "-v", "error", ...inputs, "-filter_complex", chain.join(";"), "-map", "[vout]", "-t", d.toFixed(2), "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-an", fpath(outFile)], { stdio: ["ignore", "inherit", "inherit"] });
  return outFile;
}

const animators = { ffmpeg: ffmpegAnimate };
export function registerAnimator(name, fn) { animators[name] = fn; }
export const listAnimators = () => Object.keys(animators);

export async function animateImage({ animator = "ffmpeg", ...req }) {
  if (!animators[animator]) throw new Error(`unknown animator "${animator}" (registered: ${listAnimators().join(", ")})`);
  if (!req.imageFile || !existsSync(req.imageFile)) throw new Error(`image not found: ${req.imageFile}`);
  return animators[animator](req);
}
