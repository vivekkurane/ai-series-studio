<div align="center">

![AI Series Studio](assets/banner.svg)

# AI Series Studio

**A Hindi YouTube Shorts studio that researches, writes, renders, schedules and tracks your videos, with you approving every upload.**

![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?style=for-the-badge&logo=node.js&logoColor=white)
![Claude Code](https://img.shields.io/badge/Claude_Code-Headless_CLI-6366F1?style=for-the-badge&logo=anthropic&logoColor=white)
![YouTube API](https://img.shields.io/badge/YouTube-Data_%26_Analytics_API-FF0000?style=for-the-badge&logo=youtube&logoColor=white)
![ffmpeg](https://img.shields.io/badge/ffmpeg-video_engine-007808?style=for-the-badge&logo=ffmpeg&logoColor=white)

</div>

---

## What it does

Each run makes one video, end to end:

1. **Research** the niche on YouTube and find *outlier* Shorts (views of 3x or more a channel's usual).
2. **Pick hooks and a topic** that already worked, avoiding anything already made.
3. **Write a Hindi script** (Devanagari, 12 to 16 lines, about 200 words).
4. **Fact-check** every claim on the web, with up to two rewrites.
5. **Render the video** with the built-in `video-engine` engine: Hindi voice, one scene per line, a mascot character, a cover image and a contact sheet.
6. **Wait for your approval.** Nothing is uploaded without it.
7. **Upload to YouTube** as private, scheduled for the next free publish slot. YouTube makes it public at that time.
8. **Follow up:** drafts comment replies, then checks results after three days.

Everything is tracked in a local **studio** dashboard.

---

## Quick start

Requirements: **Windows**, **Node.js 20+**, **Google Chrome**, **ffmpeg and ffprobe on PATH**, and the **Claude Code CLI** (`claude`) signed in.

```powershell
git clone <your repo url>
cd <repo folder>
npm install
cd video-engine
npm install
cd ..
copy .env.example .env
```

Then:

1. Fill in `.env` (see [Keys](#keys)).
2. Edit `config.json` for your channel (see [Configuration](#configuration)).
3. Sign in to YouTube: `node agent.mjs login`
4. Open the studio: `node agent.mjs dashboard`, then go to http://127.0.0.1:4777

Full walkthrough in [`SETUP.md`](SETUP.md).

---

## The studio

`node agent.mjs dashboard` starts it at **http://127.0.0.1:4777**.

| Page | What it shows |
|------|---------------|
| **Overview** | A "needs attention" strip, today's run progress with action buttons, a channel check, the **Storyboard mode** switch, provider usage and cost, counts, latest videos and publish slots |
| **Video library** | Every video created, with thumbnail, status, length, size, upload link, and in-browser preview. Videos made in storyboard mode carry a *Storyboard* badge |
| **Storyboard** | Every scene of a storyboard: frame, narration, visual type, camera, lighting, environment, characters, prompts and transitions, with a live validation result and a **Regenerate this scene** button |
| **Approvals** | Videos waiting for you, with Approve and Preview |
| **Schedule** | The daily slots and upcoming uploads |
| **Activity log** | Output of the last run |
| **Pipeline** | The step-by-step node graph (also at `/graph`), including the optional storyboard step |

Video statuses: `awaiting approval`, `approved`, `scheduled`, `live`, `created`, `backup`.

The **channel check** compares the channel your saved login uploads to against `myChannel` in `config.json`, and warns if they differ.

---

## Commands

| Command | Description |
|---------|-------------|
| `node agent.mjs dashboard` | Start the studio |
| `node agent.mjs status` | Show connected keys and the last run |
| `node agent.mjs plan` | Research, script and fact-check only (no video, cheaper) |
| `node agent.mjs run` | Resume today's run |
| `node agent.mjs run --new` | Start a **new** video |
| `node agent.mjs step <name>` | Re-run one step (`research`, `script`, `video`, `cover`, `publish`, ...) |
| `node agent.mjs approve <eNN>` | Approve an episode without Telegram |
| `node agent.mjs tick` | Publish approved videos, draft replies, check analytics |
| `node agent.mjs login` | Sign in to YouTube |
| `node agent.mjs telegram-id` | Find your Telegram chat ID |
| `node agent.mjs schedule` | Register Windows tasks for daily runs and the 30-minute tick |
| `npm test` | Run the automated tests (no network, no paid calls) |

---

## The video engine (`video-engine/`)

A small ffmpeg-based renderer built into this repo. Run it directly with `node scripts/render.mjs <episode>` inside `video-engine/`.

- **Voice:** Hindi text-to-speech (`hi-IN-SwaraNeural` by default) through Microsoft's free Edge service. Needs internet.
- **Scenes:** one 1080x1920 scene per script line, with large Devanagari text and a title, using Mangal Bold from Windows fonts.
- **Mascot:** "Dhun" is drawn as vector art in four poses, chosen from the line's tone.
- **Output** goes to one folder per episode:

```
video-engine/out/
  e01/   e01-<slug>.mp4, e01-cover.jpg, review.jpg, voice/
  e02/   ...
  examples/
```

Details in [`video-engine/README.md`](video-engine/README.md).

### Storyboard mode (optional, off by default)

Set `storyboard.enabled` to `true` in `config.json` and the pipeline adds a **storyboard** step after the script. A film-director prompt turns the finished Hindi script into a scene-by-scene plan (camera, lighting, characters, prompts, transitions), and the **visual engine** builds the video from it instead of the standard renderer.

- The model only decides how things *look*. Narration, subtitles and durations come from your script and the real voice files.
- Four content types get different treatment, chosen from the strategy pillar: `ai-news` (headlines, charts), `cinematic-story` (consistent characters, camera moves), `animation-music` (anime style, parallax, beat-driven), `dhun-mascot` (the existing mascot).
- Every storyboard is validated (schema, episode id, scene ids, durations against the voice-over, required prompts, 9:16, character references, assets) before it can reach the renderer. Invalid plans get one repair attempt; if it still fails the standard renderer is used and nothing existing is changed.
- Output goes to `video-engine/out/<episode>/storyboard/`, so existing videos are never overwritten. Approval and publishing are unchanged.
- Image and video providers are free **mocks** (placeholder images, a motion clip made from a still). Results are cached by prompt, so only changed scenes are regenerated. Real AI providers are not connected: each must be added as its own file and approved before use. Costs are tracked in `data/provider-usage.json`.
- This machine has no NVIDIA GPU, so local AI image or video generation is not practical. Real generation would use an API.

Try it on an existing script (one Claude call, no uploads):

```powershell
node dev/storyboard-e2e.mjs e02
node dev/storyboard-e2e.mjs e02 "AI Trends & Technology" --reuse   # re-render from the saved storyboard, no Claude call
node video-engine/scripts/visual-engine.mjs e02 --scene scene-003 --force   # regenerate one scene
```

### Visual generation (Phase 2, optional, off by default)

Turn on `visualGeneration.enabled` in `config.json` (storyboard mode must be on too) and scenes that need a picture get a **generated image** instead of a placeholder. A visual director decides the shot, lens, composition, lighting and motion for each scene from the storyboard; nothing in the story is invented.

- **Two styles, one per episode:** *realistic cinematic* (photographic direction, lens, grade) or *anime* (character design, palette, cel shading). The style follows the content type, or set `visualGeneration.style`.
- **Hybrid providers, in this order:** (1) a Stable Diffusion server you run yourself (AUTOMATIC1111 or Forge API), used only if it answers, the hardware can run it and the model is installed; (2) a free or low-cost hosted service, **off until you turn it on** (it sends prompts to a third party); (3) placeholder images, **only if `allowMock` is true** and always labelled MOCK. With none of these, a scene gets a labelled procedural background. Nothing is ever passed off as AI.
- **Cost control:** hosted spend is blocked unless you set a monthly budget and a per-image limit; at most 2 retries; `maxConcurrent` limits parallel jobs; results are cached by prompt, size, seed, model and references.
- **Characters** keep one identity across scenes and episodes (`video-engine/src/characters/`). Reference images are attached when a provider can use them. Text-to-image models cannot guarantee the same face twice, so the studio reports when a provider cannot use references.
- **Assets** are versioned and never overwritten; a regeneration is a new version and the old one is kept. Originals and processed copies are stored separately, and cleanup is a dry run unless you apply it.
- **Animation:** the camera move comes from the storyboard when it names one, otherwise from the scene's mood, and consecutive scenes do not repeat the same move. Effects include push, pull, pan, tilt, handheld, a 2.5D parallax, drifting particles, light leak and vignette.
- **Quality checks** catch broken, blank, duplicate, mismatched-style or missing images. They do not judge how good a picture looks, so review the video before you approve it.

```powershell
node video-engine/scripts/hardware.mjs                              # what this machine can run (nothing is downloaded)
node video-engine/scripts/visual-production.mjs e02 --dry-run       # the plan, the provider that would be used, the cost; generates nothing
node video-engine/scripts/visual-production.mjs e02 --allow-mock --render          # placeholder images, for testing the whole flow
node video-engine/scripts/visual-production.mjs e02 --scene scene-002 --regenerate --render   # a new version of one scene
```

**This machine** has an Intel integrated GPU and no NVIDIA GPU, so local image generation is not realistic here; the practical route is a hosted provider (after you turn it on) or running Stable Diffusion on a stronger machine.

Add mascot poses by dropping an SVG (420x520) named after the pose into `video-engine/src/poses/`.

---

## Configuration

Everything lives in `config.json`:

| Key | Purpose |
|-----|---------|
| `channel`, `myChannel` | Channel name and `@handle`. The handle is used for the channel check |
| `niche`, `audience` | Passed to every prompt |
| `pillars` | Your content pillars. The topic picker only chooses pillars marked `available: true`, so it never plans a video the engine cannot make yet |
| `research` | Search terms, channels to watch, how many pages to read, outlier multiple |
| `script` | Target length and word range |
| `video` | Engine folder and the voice name |
| `publish.postTimes` | Daily publish slots in local time, for example `["07:30", "09:00", "18:00"]` |
| `publish.notBefore` | First day videos may be scheduled |
| `publish.requireApproval` | Keep this `true` |
| `schedule.runTimes` | When `agent.mjs schedule` starts each new video |
| `reply` | Auto-posting is off by default; replies are drafted for you |
| `analytics` | Days to wait and the hit and flop multiples |

Prompts are plain Markdown in `prompts/`. Edit them to change tone, language or rules without touching the code.

---

## Keys

Put these in `.env` (never commit it; it is gitignored):

| Key | Used for |
|-----|----------|
| `YT_API_KEY` | Reading public YouTube data |
| `YT_CLIENT_ID`, `YT_CLIENT_SECRET` | Uploading and analytics for your channel (Desktop OAuth client) |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Optional phone approvals |
| `ANTHROPIC_API_KEY` | Optional. Without it the Claude Code login is used |

A filled-in `.env` value overrides a variable inherited from your shell.

---

## Project structure

```
agent.mjs / agents.mjs     CLI and the pipeline steps
config.json                Channel, niche, slots and settings
lib/
  dashboard.mjs            Studio server and API
  studio.html              Studio UI
  dashboard.html           Pipeline node graph
  library.mjs              Video library (created and uploaded videos)
  llm.mjs  store.mjs       Claude wrapper and JSON data store
  youtube.mjs  telegram.mjs
prompts/                   Editable agent prompts (Hindi rules live here)
video-engine/               The video engine and its output
design/                    UI mockup
data/                      Runs, hook bank, lessons, posted list (gitignored)
```

---

## Limits and safety

- **Uploads from an unverified Google project are private.** They stay private until you pass Google's free [YouTube API audit](https://support.google.com/youtube/contact/yt_api_form), or you switch each one to Public in YouTube Studio. The scheduled public time only applies after that.
- **Approval is required.** Check each video, and especially the fact-check flags, before approving.
- **Check the facts yourself.** Research and fact-checking use web pages that can be wrong or disagree.
- **Music and lyrics:** videos have no music. Don't quote song lyrics, and use only royalty-free or licensed audio.
- **Voice:** the Hindi voice uses an unofficial free endpoint. It can rate-limit (HTTP 429) and needs internet.
- **Windows only** for now (Task Scheduler, font paths).
- Only YouTube is supported. Instagram Reels and TikTok are not implemented.
- Paid usage: scripts, research and fact-checks call Claude. A `plan` costs roughly $1 and a full run a little more.
- Replies are drafted, not posted, until `reply.autoPost` is `true`.
