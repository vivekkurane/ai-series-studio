// Render one episode: voice -> scenes -> video + audio -> final MP4, cover JPG, contact sheet.
// Usage: node scripts/render.mjs e41
import { mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { OUT, FONT, SIZE, colorFor, splitMarkup, wrap, readScript, ff } from "./lib.mjs";
import { makeVoice } from "./make-voice.mjs";
import { buildSheet } from "./sheet.mjs";
import { poseFor, posePng } from "./characters.mjs";

const PAD = 0.35; // silence after each line, seconds
// ffmpeg filter values: quote the font path so its drive colon is not read as a separator,
// and pass text files as paths relative to the engine folder (ff() runs there).
const font = FONT.replace(":", "\\\\:"); // C:/... -> C\\:/... (filtergraph and drawtext each unescape once)
const rel = (p) => p.replace(/\\/g, "/");
const relTmp = (ep, f) => `out/tmp/${ep}/${f}`;

export async function render(ep) {
  const s = readScript(ep);
  const durations = await makeVoice(ep);
  const tmp = join(OUT, "tmp", ep);
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  mkdirSync(join(OUT, ep), { recursive: true });

  // 1) one silent scene per line, with the on-screen text and the episode title
  const titleFile = join(tmp, "title.txt");
  writeFileSync(titleFile, wrap(s.title, 26));
  const sceneFiles = [];
  for (let i = 0; i < s.lines.length; i++) {
    const line = s.lines[i];
    const n = String(i).padStart(2, "0");
    const textFile = join(tmp, `text-${n}.txt`);
    writeFileSync(textFile, wrap(splitMarkup(line).shown, 20));
    const d = durations[i] + PAD;
    const scene = join(tmp, `scene-${n}.mp4`);
    const character = await posePng(poseFor(splitMarkup(line).shown)); // Dhun, the mascot, in the pose that fits the line
    // text sits in the middle band (y 330-1230); the character stands in the bottom band (y 1300-1820)
    ff(["-f", "lavfi", "-i", `color=c=${colorFor(i)}:s=${SIZE.w}x${SIZE.h}:r=30:d=${d.toFixed(2)}`,
        "-loop", "1", "-t", d.toFixed(2), "-i", rel(character),
        "-filter_complex",
          `[0:v]drawtext=fontfile=${font}:textfile=${relTmp(ep, `text-${n}.txt`)}:fontcolor=white:fontsize=80:line_spacing=14:x=(w-text_w)/2:y=330+(900-text_h)/2,` +
          `drawtext=fontfile=${font}:textfile=${relTmp(ep, "title.txt")}:fontcolor=0xfacc15:fontsize=50:x=(w-text_w)/2:y=170[bg];` +
          `[bg][1:v]overlay=330:1300:shortest=1[v]`,
        "-map", "[v]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", rel(scene)]);
    sceneFiles.push(scene);
  }

  // 2) join the scenes
  const list = join(tmp, "scenes.txt");
  writeFileSync(list, sceneFiles.map((f) => `file '${rel(f)}'`).join("\n"));
  const video = join(tmp, "video.mp4");
  ff(["-f", "concat", "-safe", "0", "-i", rel(list), "-c", "copy", rel(video)]);

  // 3) place each voice line at its start time
  const inputs = [], filters = [], labels = [];
  let t = 0;
  durations.forEach((d, i) => {
    const file = join(OUT, ep, "voice", `line-${String(i).padStart(2, "0")}.mp3`);
    inputs.push("-i", rel(file));
    const ms = Math.round(t * 1000);
    filters.push(`[${i}:a]adelay=${ms}|${ms}[a${i}]`);
    labels.push(`[a${i}]`);
    t += d + PAD;
  });
  const audio = join(tmp, "audio.m4a");
  ff([...inputs, "-filter_complex", `${filters.join(";")};${labels.join("")}amix=inputs=${labels.length}:normalize=0[aout]`,
      "-map", "[aout]", "-c:a", "aac", "-b:a", "128k", rel(audio)]);

  // 4) final MP4 named the way the agent expects
  const finalMp4 = join(OUT, ep, `${ep}-${s.slug}.mp4`);
  ff(["-i", rel(video), "-i", rel(audio), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-shortest", rel(finalMp4)]);

  // 5) cover still and contact sheet
  const cover = join(OUT, ep, `${ep}-cover.jpg`);
  ff(["-ss", "1", "-i", rel(finalMp4), "-frames:v", "1", "-q:v", "3", rel(cover)]);
  buildSheet(ep);

  if (!existsSync(finalMp4)) throw new Error("render did not produce the MP4");
  console.log(`render ${ep}: ${finalMp4}`);
  return { videoFile: finalMp4, coverFile: cover };
}

if (process.argv[1] && process.argv[1].endsWith("render.mjs")) {
  const ep = process.argv[2];
  if (!ep) { console.error("usage: node scripts/render.mjs <episode>"); process.exit(1); }
  render(ep).catch((e) => { console.error(e.message); process.exit(1); });
}
