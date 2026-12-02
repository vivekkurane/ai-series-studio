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
5. **Render the video** with the built-in `tech-shorts` engine: Hindi voice, one scene per line, a mascot character, a cover image and a contact sheet.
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
cd tech-shorts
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
| **Overview** | A "needs attention" strip, today's run progress with action buttons, a channel check, counts, latest videos and publish slots |
| **Video library** | Every video created, with thumbnail, status, length, size, upload link, and in-browser preview |
| **Approvals** | Videos waiting for you, with Approve and Preview |
| **Schedule** | The daily slots and upcoming uploads |
| **Activity log** | Output of the last run |
| **Pipeline** | The step-by-step node graph (also at `/graph`) |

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

---

## The video engine (`tech-shorts/`)

A small ffmpeg-based renderer built into this repo. Run it directly with `node scripts/render.mjs <episode>` inside `tech-shorts/`.

- **Voice:** Hindi text-to-speech (`hi-IN-SwaraNeural` by default) through Microsoft's free Edge service. Needs internet.
- **Scenes:** one 1080x1920 scene per script line, with large Devanagari text and a title, using Mangal Bold from Windows fonts.
- **Mascot:** "Dhun" is drawn as vector art in four poses, chosen from the line's tone.
- **Output** goes to one folder per episode:

```
tech-shorts/out/
  e01/   e01-<slug>.mp4, e01-cover.jpg, review.jpg, voice/
  e02/   ...
  examples/
```

Details in [`tech-shorts/README.md`](tech-shorts/README.md).

---

## Configuration

Everything lives in `config.json`:

| Key | Purpose |
|-----|---------|
| `channel`, `myChannel` | Channel name and `@handle`. The handle is used for the channel check |
| `niche`, `audience` | Passed to every prompt |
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
tech-shorts/               The video engine and its output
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
