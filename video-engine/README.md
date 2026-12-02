# video-engine: the video engine

A small ffmpeg renderer that turns a script into a vertical Hindi Short. It is driven by the agent, and you can also run it by hand.

## Requirements

- Windows, Node.js 20 or newer
- `ffmpeg` and `ffprobe` on PATH, built with `libfreetype` and `libharfbuzz` (needed to shape Devanagari text)
- The Windows font `Mangal Bold` (`C:\Windows\Fonts\mangalb.ttf`)
- Internet access (the voice uses Microsoft's free Edge text-to-speech service)

```powershell
npm install
```

## Use

Episodes are read from `src/scripts.json` (the agent writes this file):

```json
{ "e01": { "slug": "my-topic", "title": "Title shown at the top", "lines": ["First line", "Second line"] } }
```

Render one episode:

```powershell
node scripts/render.mjs e01
```

Other steps, if you need them alone:

```powershell
node scripts/make-voice.mjs e01   # voice only
node scripts/sheet.mjs e01        # rebuild the contact sheet
```

### Storyboard mode

`visual-engine.mjs` builds a video from a validated storyboard (see the main README). `storyboard.mjs` and `direction.mjs` hold the schema helpers and the visual rules for each content type, `providers/` holds the image and video provider interfaces (free mocks only), and `mascot.mjs` adds extra Dhun poses from `src/poses/*.svg`. Output goes to `out/<episode>/storyboard/`. The standard renderer (`render.mjs`) is unchanged.

### Music clips

Turn any audio file into an audio-reactive video (clip, title, credit line, dancing mascot, waveform and frequency bars):

```powershell
node scripts/music-video.mjs song.mp3 --start 30 --length 30 --title "Song title" --credit "Artist, licence" --name my-clip
```

Output goes to `out/music/<name>/`. **Only use audio you have the rights to**: your own, AI-generated music with a commercial licence, or royalty-free / Creative Commons tracks (and add the required credit). Do not use commercial songs: YouTube will claim, mute or block the video and can issue strikes.

A line may use `[spoken|SHOWN]` when the spoken form differs from the written one, for example `[nineteen eighty one|1981]`.

## What it does

1. `make-voice.mjs`: one MP3 per line, plus timings.
2. `render.mjs`: one 1080x1920 scene per line (coloured background, Hindi text, title, mascot), joined and synced to the voice.
3. `characters.mjs`: draws the mascot "Dhun" in four poses (think, surprised, dance, happy) and chooses one from the line.
4. `sheet.mjs`: a contact sheet of all scenes for quick review.

## Output

```
out/<episode>/
  <episode>-<slug>.mp4    final video
  <episode>-cover.jpg     cover image
  review.jpg              contact sheet
  voice/                  line-00.mp3, ...
out/tmp/                  working files
```

`out/`, `node_modules/` and `src/scripts.json` are gitignored.

## Limits

- No background music, and the animation is simple (scene changes only).
- The Hindi voice can rate-limit (HTTP 429). The engine retries with a delay.
- The font path is Windows-only; change `FONT` in `scripts/lib.mjs` on another system.
