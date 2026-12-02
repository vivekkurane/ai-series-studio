// Voice step: one Hindi-voice MP3 per script line, plus timing.json.
// Usage: node scripts/make-voice.mjs e41
import { EdgeTTS } from "node-edge-tts";
import { mkdirSync, writeFileSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { OUT, VOICE, readScript, splitMarkup, duration } from "./lib.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function makeVoice(ep) {
  const s = readScript(ep);
  const dir = join(OUT, ep, "voice");
  mkdirSync(dir, { recursive: true });
  const tts = new EdgeTTS({ voice: VOICE, lang: VOICE.slice(0, 5) });
  const durations = [];
  for (let i = 0; i < s.lines.length; i++) {
    const file = join(dir, `line-${String(i).padStart(2, "0")}.mp3`);
    const { spoken } = splitMarkup(s.lines[i]);
    if (!existsSync(file) || statSync(file).size < 1000) {
      for (let attempt = 1; ; attempt++) {
        try { await tts.ttsPromise(spoken, file); break; }
        catch (e) {
          if (attempt >= 5) throw new Error(`voice line ${i} failed: ${e.message}`);
          await sleep(6000 * attempt); // the free voice service rate-limits (429)
        }
      }
      await sleep(1500);
    }
    durations.push(duration(file));
  }
  writeFileSync(join(dir, "timing.json"), JSON.stringify({ voice: VOICE, durations }, null, 2));
  console.log(`voice ${ep}: ${s.lines.length} lines, ${durations.reduce((a, b) => a + b, 0).toFixed(1)} s`);
  return durations;
}

if (process.argv[1] && process.argv[1].endsWith("make-voice.mjs")) {
  const ep = process.argv[2];
  if (!ep) { console.error("usage: node scripts/make-voice.mjs <episode>"); process.exit(1); }
  makeVoice(ep).catch((e) => { console.error(e.message); process.exit(1); });
}
