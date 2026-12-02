# Setup guide: AI Series Studio

About 30 minutes, once. For an overview, see [`README.md`](README.md).

## 1. Install

You need Windows, Node.js 20 or newer, Google Chrome, and the Claude Code CLI signed in.

Check ffmpeg is installed and on your PATH:

```powershell
ffmpeg -version
ffprobe -version
```

Then install the packages (the engine has its own):

```powershell
npm install
cd video-engine
npm install
cd ..
copy .env.example .env
```

## 2. Google Cloud (YouTube)

1. Go to https://console.cloud.google.com and create a project.
2. **APIs and Services, Library:** enable **YouTube Data API v3** and **YouTube Analytics API**.
3. **Credentials, Create credentials, API key.** Put it in `.env` as `YT_API_KEY`.
4. **Consent screen:** choose External. Use a neutral app name with no Google or YouTube product names, or Google will reject it. Under **Audience**, set the status to **Testing** and add the Google account that owns your channel as a **test user**.
5. **Credentials, Create credentials, OAuth client ID, Desktop app.** Put the values in `.env` as `YT_CLIENT_ID` and `YT_CLIENT_SECRET`.

## 3. Sign in (and check the channel)

```powershell
node agent.mjs login
```

Sign in with the account that owns your channel. If the account manages more than one channel, make sure the one you want is the account's default: uploads go to the channel the login resolves to. Then check it:

```powershell
node agent.mjs dashboard
```

Open http://127.0.0.1:4777. The **Channel check** card must say "Uploads go to the right channel." If it shows a mismatch, delete `data/youtube-token.json` and sign in again with the right account.

## 4. Configure the channel

Edit `config.json`:

- `channel` and `myChannel` (your `@handle`)
- `niche` and `audience`
- `research.searches` and, if you want, `research.channels`
- `publish.postTimes` (local publish slots) and `publish.notBefore`
- `schedule.runTimes` (when new videos start)

Prompts for tone and language are in `prompts/`. The scripts are written in Hindi (Devanagari); change `prompts/script.md` to switch language, and `video.voice` to a matching voice.

## 5. Claude

By default the agents use your signed-in Claude Code login. To use an API key instead, set `ANTHROPIC_API_KEY` in `.env` (create it at https://console.anthropic.com and make sure billing has credit). Never paste the key in chat or commit it.

## 6. Telegram (optional)

1. Message @BotFather, send `/newbot`, and put the token in `.env` as `TELEGRAM_BOT_TOKEN`.
2. Send your bot any message, then run `node agent.mjs telegram-id` and put the number in `.env` as `TELEGRAM_CHAT_ID`.

Without Telegram, approve videos in the studio (Approvals page) or with `node agent.mjs approve e01`.

## 7. Try it

```powershell
node agent.mjs plan
```

This does research, a Hindi script and a fact-check, with no video. It costs a small amount of Claude credit. Then make a whole video:

```powershell
node agent.mjs run --new
```

The run stops at approval. Open the studio, preview the video, and approve it if you're happy. Then publish it:

```powershell
node agent.mjs tick
```

The video is uploaded as **private**, scheduled for the next free slot. Your first uploads from an unaudited Google project stay private; see the limits below.

## 8. Schedule (optional)

```powershell
node agent.mjs schedule
```

This registers Windows tasks: a new video at each time in `schedule.runTimes`, and a `tick` every 30 minutes. Remove them with `schtasks /Delete /TN "Bitsnlogic Agent Run 1" /F` (and Run 2, Run 3, Tick). Turn them off while you are testing, since every run spends credit.

## Where things are saved

| What | Where |
|------|-------|
| Videos, covers, contact sheets, voice | `video-engine/out/<episode>/` |
| Runs, hook bank, lessons, posted videos | `data/` |
| Approvals | `data/approvals/<episode>.txt` |
| Reply drafts | `data/reply-drafts.json` |
| YouTube login | `data/youtube-token.json` |

## Limits

- Uploads from an unverified Google project are **locked to private** until you pass Google's free [API audit](https://support.google.com/youtube/contact/yt_api_form). Until then, switch each video to Public or Scheduled in YouTube Studio.
- YouTube has no DMs, so keyword replies are public replies with your guide link.
- Replies are drafted, not posted, until `reply.autoPost` is `true`.
- Only YouTube is supported.
- The Hindi voice needs internet and can rate-limit.
