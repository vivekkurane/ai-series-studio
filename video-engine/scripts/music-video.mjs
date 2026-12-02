// Music clip -> vertical audio-reactive video (waveform + frequency bars + dancing mascot).
// Only use audio you have the rights to: your own, AI-generated with a commercial licence, or royalty-free / Creative Commons.
//
// Usage:
//   node scripts/music-video.mjs <audio file> [--start 0] [--length 30] [--title "Song title"] [--credit "Artist, licence"] [--name my-clip]
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve, relative } from "node:path";
import { OUT, ROOT, FONT, SIZE, ff, duration, wrap } from "./lib.mjs";
import { posePng } from "./characters.mjs";

const font = FONT.replace(":", "\\\\:");
const rel = (p) => relative(ROOT, p).replace(/\\/g, "/");

export async function musicVideo({ audio, start = 0, length = 30, title = "AI Series", credit = "", name = "music-clip" }) {
  const src = resolve(audio);
  if (!existsSync(src)) throw new Error(`audio file not found: ${src}`);
  const total = duration(src);
  const len = Math.max(3, Math.min(length, total - start));
  const dir = join(OUT, "music", name);
  mkdirSync(dir, { recursive: true });

  const titleFile = join(dir, "title.txt");
  writeFileSync(titleFile, wrap(title, 22));
  const creditFile = join(dir, "credit.txt");
  writeFileSync(creditFile, credit ? wrap(credit, 40) : " ");

  const dance = rel(await posePng("dance")), happy = rel(await posePng("happy"));
  const L = len.toFixed(2);
  const filter = [
    // slowly shifting colour background
    `[0:v]hue=h='t*22':s=1.25[bg]`,
    // the clip, with a short fade in and a longer fade out; one copy for sound, two for visuals
    `[1:a]afade=t=in:d=0.6,afade=t=out:st=${(len - 1.2).toFixed(2)}:d=1.2,asplit=3[a][aw][af]`,
    `[aw]showwaves=s=${SIZE.w}x380:mode=cline:rate=30:colors=#ffb43a|#f472b6:scale=sqrt,format=rgba,colorkey=0x000000:0.18:0.1[wv]`,
    `[af]showfreqs=s=${SIZE.w}x300:mode=bar:fscale=log:colors=#a78bfa|#ff9f1c:win_size=2048,format=rgba,colorkey=0x000000:0.18:0.1[fq]`,
    `[bg][wv]overlay=0:1000[v1]`,
    `[v1][fq]overlay=0:1400[v2]`,
    // mascot alternates between two poses twice a second so it looks like it is dancing
    `[2:v]format=rgba[d]`, `[3:v]format=rgba[h]`,
    `[v2][d]overlay=330:430:enable='lt(mod(t,0.5),0.25)'[v3]`,
    `[v3][h]overlay=330:430:enable='gte(mod(t,0.5),0.25)'[v4]`,
    `[v4]drawtext=fontfile=${font}:textfile=${rel(titleFile)}:fontcolor=white:fontsize=84:line_spacing=12:x=(w-text_w)/2:y=170,` +
      `drawtext=fontfile=${font}:textfile=${rel(creditFile)}:fontcolor=0xd8d2ff:fontsize=34:line_spacing=8:x=(w-text_w)/2:y=1790[v]`,
  ].join(";");

  const out = join(dir, `${name}.mp4`);
  ff(["-f", "lavfi", "-i", `color=c=0x2b1f5c:s=${SIZE.w}x${SIZE.h}:r=30:d=${L}`,
      "-ss", String(start), "-t", L, "-i", rel(src),
      "-loop", "1", "-t", L, "-i", dance,
      "-loop", "1", "-t", L, "-i", happy,
      "-filter_complex", filter, "-map", "[v]", "-map", "[a]",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-c:a", "aac", "-b:a", "160k", "-shortest", rel(out)]);

  const cover = join(dir, `${name}-cover.jpg`);
  ff(["-ss", String(Math.min(2, len / 2)), "-i", rel(out), "-frames:v", "1", "-q:v", "3", rel(cover)]);
  console.log(`music video: ${out} (${L}s)`);
  return { videoFile: out, coverFile: cover, seconds: len };
}

if (process.argv[1] && process.argv[1].endsWith("music-video.mjs")) {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : d; };
  const audio = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
  if (!audio) { console.error('usage: node scripts/music-video.mjs <audio file> [--start 0] [--length 30] [--title "..."] [--credit "..."] [--name clip]'); process.exit(1); }
  musicVideo({ audio, start: +opt("start", 0), length: +opt("length", 30), title: opt("title", "AI Series"), credit: opt("credit", ""), name: opt("name", "music-clip") })
    .catch((e) => { console.error(e.message); process.exit(1); });
}
