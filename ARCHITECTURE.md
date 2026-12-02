# AI Series Studio: Architecture

A Hindi YouTube Shorts studio. Each run researches a topic, writes a Hindi script, renders a video, waits for your approval, then uploads it to YouTube as private with a scheduled public time.

## 1. System diagram

```
 TRIGGERS
 +---------------------------+   +--------------------+   +---------------------------+
 | Windows Task Scheduler    |   | CLI                |   | Studio buttons            |
 | (runs + 30-min tick)      |   | node agent.mjs ... |   | New video / Plan / Publish|
 +-------------+-------------+   +----------+---------+   +-------------+-------------+
               \                            |                           /
                +---------------------------+--------------------------+
                                            |
                                            v
 PIPELINE  (agent.mjs runs the steps, agents.mjs implements them)
 +------------------------------------------------------------------------------+
 | research -> hooks -> strategy -> script -> factcheck -> style                 |
 |   -> storyboard (optional) -> video -> framecheck -> cover+caption               |
 |   -> [ APPROVAL GATE ] -> publish                                                |
 |                                                                    |         |
 |                          tick: replies, analytics (hit/flop) <-----+         |
 |                                            |                                 |
 |                                            +--> lessons feed back to strategy|
 +----+--------------------+---------------------+----------------------+-------+
      |                    |                     |                      |
      v                    v                     v                      v
 +----------+       +-------------+       +---------------+      +-------------+
 | llm.mjs  |       | youtube.mjs |       | telegram.mjs  |      | VIDEO ENGINE|
 | Claude   |       | Data API,   |       | approval, or  |      | video-engine|
 | Code CLI |       | OAuth,      |       | local file    |      | /scripts    |
 | + prompts|       | Analytics   |       | data/approvals|      |             |
 +----------+       +------+------+       +---------------+      | make-voice  |
                           |                                     | render      |
                           v                                     | characters  |
                      +---------+                                | sheet       |
                      | YouTube |                                | music-video |
                      +---------+                                +------+------+
                                                                        |
 STATE                                                                  v
 +--------------------------------------+        +-----------------------------+
 | config.json, .env                    |        | video-engine/out/<episode>/ |
 | data/ runs, posted, content-map,     |        |  mp4, cover, review.jpg,    |
 | hook-bank, lessons, approvals, token |        |  voice/                     |
 +------------------+-------------------+        +--------------+--------------+
                    |                                           |
                    +-------------------+-----------------------+
                                        v
 STUDIO  (lib/dashboard.mjs, port 4777)
 +------------------------------------------------------------------------------+
 | Overview | Video library | Storyboard | Approvals | Schedule | Log | Pipeline  |
 | library.mjs scans out/ + posted.json; /api/library /api/state /api/health     |
 | Approve button writes data/approvals/<episode>.txt -> unlocks publish         |
 +------------------------------------------------------------------------------+
```

## 2. Components

CLI
- `agent.mjs`: commands (run, plan, step, tick, approve, login, schedule, dashboard), pipeline runner, resume after failure.

Pipeline steps
- `agents.mjs`: research, hooks, strategy, script, factcheck, style, video, framecheck, cover, approval, publish, replies, analytics.

Brains
- `lib/llm.mjs`: calls Claude Code in headless mode. `ask()` = short text/JSON call. `work()` = tool-using agent.
- `prompts/*.md`: editable prompts (Hindi rules, strategy, fact-check, captions, replies).

State
- `lib/store.mjs`: reads `config.json` and `.env`, JSON collections, one state file per run.

Integrations
- `lib/youtube.mjs`: channel lookup, scheduled upload, thumbnails, comments, analytics, OAuth login.
- `lib/telegram.mjs`: approval buttons, or local file fallback.

Video engine (`video-engine/scripts/`)
- `make-voice.mjs`: Hindi voice per line (Microsoft Edge TTS).
- `render.mjs`: one 1080x1920 scene per line with ffmpeg, joined with the voice. Makes cover and sheet.
- `characters.mjs`: mascot "Dhun", four poses, drawn as SVG and rendered with sharp.
- `sheet.mjs`: contact sheet for review.
- `storyboard.mjs`, `direction.mjs`: storyboard assembly and per-content-type visual direction (optional storyboard mode).
- `visual-engine.mjs`: builds the video from a storyboard (motion graphics, stills with camera moves, clips, mascot, audio-reactive), with a scene cache.
- `providers/`: image and video provider interface, cache and usage ledger. Built in: mock and local (free).
- `mascot.mjs`: extra Dhun poses from SVG files.
- `lib/quality-manager.mjs`: validates storyboards before they reach the renderer.
- Phase 2 (optional): `visual-production.mjs` (orchestrator), `visual-director.mjs`, `prompt-builder.mjs` (realistic and anime prompts), `character-manager.mjs` (persistent profiles), `asset-manager.mjs` (versioned assets and cache), `image-animation.mjs` (motion, parallax, particles), `image-quality.mjs`, `hardware.mjs`, and `providers/image/{provider-manager,local-sd-provider,cloud-provider}.mjs`.
- `music-video.mjs`: audio clip to a reactive video (waveform, bars, dancing mascot).

Studio
- `lib/dashboard.mjs`: local HTTP server and JSON API.
- `lib/studio.html`: the studio UI.
- `lib/dashboard.html`: pipeline node graph (embedded in the studio).
- `lib/library.mjs`: matches every video file with its upload and approval state.

## 3. Data flow, one run

1. research: Claude drives Chrome to read YouTube, finds outlier Shorts.
2. hooks: saves reusable opening lines.
3. strategy: picks a topic and a content pillar from config.json pillars.
4. script: Hindi (Devanagari), 12 to 16 lines, about 200 words.
5. factcheck: web search for every claim, up to two rewrites.
6. style: rotates visual style for later comparison.
7. video: engine makes voice, scenes, MP4, cover, review sheet.
8. cover + caption: title, description, tags, pinned comment.
9. approval gate: stops until data/approvals/<episode>.txt says APPROVED.
10. publish (on tick): uploads as private with publishAt = next free slot.
11. follow-up: replies drafted; after 3 days analytics marks hit or flop; lessons feed strategy.

## 4. Where things are stored

```
config.json                  settings, pillars, publish slots
.env                         keys (never committed)
data/runs/<date>[-n].json    one record per run
data/posted.json             uploaded videos (id, publish time, title)
data/content-map.json        topics made or proven
data/hook-bank.json  data/lessons.json  data/discovered-channels.json
data/approvals/<ep>.txt      PENDING or APPROVED
data/youtube-token.json      OAuth login
video-engine/src/scripts.json    episode scripts
video-engine/out/<ep>/           mp4, cover, review.jpg, voice/
```

## 5. External dependencies

- Claude (Claude Code login or Anthropic API key)
- YouTube Data API v3 and Analytics API, Google OAuth
- Microsoft Edge text-to-speech (free, needs internet)
- ffmpeg and ffprobe, Node.js 20+, Google Chrome
- Windows Task Scheduler
- Telegram (optional)

## 6. Design rules

- Human approval is a hard gate: publish only reads a recorded approval.
- Runs are resumable: the run record lists steps done, so a failure resumes where it stopped.
- The studio reads files, not a database, so it shows what the agents actually wrote.
- Pillars gate the strategy step: it only picks pillars the engine can produce.
- Only audio and video you have the rights to is used.

## 7. Not built yet

Real AI image and video providers (the interfaces and free mocks exist), AI music generation, rendering of sound effects and music mood, Telegram notifications, spending cap, analytics view in the studio.
