# Krikbuzz Live

Live cricket match centre: ball-by-ball updates, over predictions, a leaderboard, fan chat and "Ask the match".

Live: https://krikbuzz-live-94js.onrender.com (health check at [`/api/health`](https://krikbuzz-live-94js.onrender.com/api/health))

How it is built: [ARCHITECTURE.md](ARCHITECTURE.md).

## Test logins

On the live link, the match, the feed and the scoreboard need no login. These accounts are for
trying the rest; you can also sign up as a new fan.

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@example.com` | `Krik-Admin-2612` |
| Fan | `fan1@example.com` | `Krik-fan-2612` |
| Fan | `fan2@example.com` | `Krik-fan-2612` |

An admin can bowl an extra ball from the match screen but cannot predict; there is no way to stop
the `demo` match.

## Feature status

| Requirement | Status | Where to see it |
| --- | --- | --- |
| M1 Auth and roles | Done | Sign up, log in; `POST /api/matches/demo/simulate` answers 403 to a fan |
| M2 Live feed | Done | Every ball stored with a `seq`; scoreboard with runs, wickets, overs (legal balls only) and run rate |
| M3 Realtime | Done | WebSocket fan-out, and replay from `since` on reconnect; see Realtime proof below |
| M4 Predictions | Done | Predict tab: locked when the over starts, one per over, 10 or 3 points, live leaderboard |
| M5 Fan chat | Done | Chat tab: realtime, 5 messages per 10 seconds, AI moderation (422) |
| M6 AI | Done | AI commentary for every ball, checked against the ball; Ask tab answers from computed facts and refuses the rest |
| M7 Product quality | Done | Mobile first; loading, empty and error states; keyboard and screen-reader support, with key moments read out |
| G1 Two instances with Redis | Done | With `REDIS_URL` set: 2 instances share the port; Redis pub/sub carries every message for fans between them, a Redis lock keeps one simulator running, and the chat and Ask limits are counted across both. See ARCHITECTURE.md |
| G2 AI innings summary | Done | When an innings ends: a summary and 3 highlights, written from computed facts only, stored once and shown in the feed under the innings break; a built summary is used if the AI fails or adds a number or name not in the facts |
| Bonus: voice Ask the match | Done | Mic button on the Ask tab: the browser's speech recognition (Chrome, Edge, Safari) fills the question and sends it to the same `/ask`; hidden where the browser has none |
| Bonus: push notifications for wickets | Done | "Wicket alerts" switch under the match card, for a logged-in fan: the browser subscribes with its push service and the server pushes "Wicket! India 44/2" with the bowler, batter and overs when a wicket falls, for 2 hours. Tapping the alert opens the match. Needs `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`; without them there is no switch |
| Bonus: offline scorecard (PWA) | Done | Installable (manifest and icons). A hand-written service worker (`web/public/sw.js`) keeps the app and the last good copy of the match list, balls and summaries; offline, the match opens with its last score and says "You're offline · last ball at 15:42" |

Interpretation: the brief scores 3 points for "the next one" bucket. We give 3 for either bucket
next to the right one (for `6-10`, both `0-5` and `11+`).

## AI usage log

**Tools.** Claude Code (Anthropic's Claude, in VS Code) wrote most of the code, the tests and the
pull request descriptions. Inside the app, Gemini, Groq, OpenRouter and Cloudflare Workers AI write
the commentary, moderate chat and answer Ask the match.

**How I worked with it.** Every change started as a plan that I read and approved before any file
changed. The code was written test first: a failing test, then the code to pass it. Each change
went through its own pull request with CI, and I reviewed and merged every one. I checked each
deploy on the live link, on my phone as well as a desktop browser.

**Where I checked it and changed course.**

- The Predict tab froze while scrolling up on my phone. I reported it; the cause was the scoreboard
  folding and unfolding in a loop as the page height changed, and the fix only folds it when there
  is room to.
- I noticed balls coming too fast. We went back to the brief ("at least one ball every 3 seconds")
  and set 2.9 s, so that a timer firing late still stays under 3 s; live gaps measured 2.8 to 3.0 s.
- Reading live commentary showed the AI inventing details the ball data doesn't have ("overcast",
  "full-length", "down the ground"). Each line is now checked against its ball, and a line that
  fails is replaced by one built from the ball.
- The first load test failed. Instead of changing the server, we recorded when each fan connected:
  every late delivery went to a fan that connected after the ball was stored, so the test now
  times balls once all fans are connected and checks the rest for order (see Realtime proof).

**Decisions I made, not the AI.** Keeping to the brief's names and values exactly; 10-over innings
with no pauses between innings or matches; reading "the next one" bucket as either neighbour;
using only free tiers; keeping the design files out of the public repo.

**What the AI in the app is allowed to do.** It never decides a number: scores and facts are
computed in code, AI lines are checked against the data, and when the AI fails or is out of quota
the app falls back to built lines (commentary), the word filter (chat) or an "unavailable"
message (Ask).

## Run locally

Needs Node.js 22.12 or newer and Docker.

Start Postgres:

```sh
docker compose up -d --wait
```

Copy `.env.example` to `.env` and set:

```
DATABASE_URL=postgres://krikbuzz@127.0.0.1:5442/krikbuzz
JWT_SECRET=<at least 32 random characters>
SEED_ADMIN_PASSWORD=<8 or more characters>
SEED_FAN_PASSWORD=<8 or more characters>
```

To make a `JWT_SECRET`:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

API, on http://localhost:3000:

```sh
cd server
npm install
npm run migrate
npm run seed
npm run dev
```

`npm run seed` creates `admin@example.com`, `fan1@example.com` and `fan2@example.com` with the passwords from `.env`.

Web client, in a second terminal:

```sh
cd web
npm install
npm run dev
```

## Test

The tests need the local Postgres running. Each test file uses its own temporary schema.

```sh
cd server
npm test
```

## Realtime proof on the live link

Two scripts check the brief's M3 against the live link. They need no login and write nothing.

```sh
cd server
npm run load-test -- --url https://krikbuzz-live-94js.onrender.com --clients 50 --seconds 120 --clock-offset-ms <ms>
npm run reconnect-test -- --url https://krikbuzz-live-94js.onrender.com --rounds 10
```

**Load test.** 50 fans open their live connections at once and follow the `demo` match. Every ball each fan receives is timed from when the database stored it (`createdAt`) to when it arrived. The script fails the run if any fan misses a ball, gets one twice or gets them out of order, or if any ball takes 1 second or more.

- Balls stored once all 50 fans are connected are timed against the 1 second limit.
- A ball stored while fans are still connecting reaches the later ones as a missed ball, so it is checked for order but not timed. Opening 50 secure connections from one computer takes about 0.6 s; an earlier version timed these balls too, and every late delivery it found (144 of them, over 6 runs) went to a fan whose connection opened only after the ball was stored. No fan that was already connected got a ball late.
- The delays compare this computer's clock with the database's, so `--clock-offset-ms` takes off how far this computer's clock is ahead. It was measured before each run from the server's `Date` header, and agreed with `w32tm /stripchart /computer:time.windows.com`.

Results on 24 Dec, 3 runs of 2 minutes:

| Run | Deliveries timed | Median | 95th percentile | Max | Missed or out of order |
| --- | --- | --- | --- | --- | --- |
| 1 | 2,050 | 126 ms | 204 ms | 454 ms | 0 |
| 2 | 2,050 | 92 ms | 151 ms | 296 ms | 0 |
| 3 | 2,050 | 103 ms | 209 ms | 378 ms | 0 |

Sending one ball to all 50 fans took a median of 9 to 10 ms from the first fan to the last.

**Reconnect test.** Each round connects and waits for a live ball, drops the connection, waits until at least 3 balls have been missed, then reconnects with `since` set to the last ball it had. It passes if the missed balls arrive, in order, before the live ones. Result on 24 Dec: 10 of 10 rounds passed.

## Deploy

The app runs on Render, from [render.yaml](render.yaml), with Postgres on Aiven. Render builds `main` after CI passes, and applies new migrations each time the server starts.

Render builds the web client and the server, and the server serves the built client (`web/dist`) next to the API and the WebSocket, so the whole app is on one address. Without a `web/dist` folder the server is API only, as in local development, where Vite serves the client.

1. Create a free PostgreSQL service on Aiven. Aiven picks the region; ours is in Bangalore, so `render.yaml` uses Singapore, the closest Render region.
2. In Render, choose **New > Blueprint** and pick this repo.
3. Enter the values Render asks for:
   - `DATABASE_URL`: the Service URI from Aiven
   - `DATABASE_CA_CERT`: the full CA certificate from Aiven, including the `BEGIN` and `END` lines
   - `SEED_ADMIN_PASSWORD` and `SEED_FAN_PASSWORD`: 8 or more characters each
   - `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`: optional, see below
   - `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`: optional, they turn on wicket alerts. Make a pair with `cd server && npx web-push generate-vapid-keys`, and keep the private key only in Render
4. Point an uptime monitor at `/api/health`, every 5 minutes. Render's free plan puts a service to sleep after 15 minutes without traffic.

### AI providers

Chat moderation and Ask the match ask Gemini first, then Groq, then OpenRouter, then Cloudflare Workers AI. Ball commentary makes far more calls, so it asks Cloudflare first, whose free daily allowance is the largest, and then the others in the same order. A provider whose key is not set is skipped. One that fails or times out (6 seconds) passes the request to the next, and one that reports its quota is used up is skipped for 10 minutes. If no provider answers, chat uses the word filter alone and commentary uses a line built from the ball.

| Key | Model, unless overridden |
| --- | --- |
| `GEMINI_API_KEY` | `GEMINI_MODEL`, default `gemini-3.5-flash-lite` |
| `GROQ_API_KEY` | `GROQ_MODEL`, default `openai/gpt-oss-20b` |
| `OPENROUTER_API_KEY` | `OPENROUTER_MODEL`, default `google/gemma-4-26b-a4b-it:free` |
| `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` | `CLOUDFLARE_MODEL`, default `@cf/meta/llama-3.1-8b-instruct-fp8-fast` |

Every ball gets an AI commentary line, and the feed never waits for one:

- While at least one fan has the match open, each ball goes to the AI as it is bowled (up to 30 a minute).
- A ball nobody is watching first gets a line built from the ball. When its innings ends, one AI call writes the lines for all such balls of the innings at once, and they replace the built lines. That is about 500 AI calls a day instead of one per ball, about 30,000, which no free quota covers. Batches ask Gemini first, then Cloudflare, Groq and OpenRouter, with 30 seconds each.
- A watched ball whose AI line failed joins the next batch.
- Every AI line is checked before it is used. It must name no player but the ball's batter and bowler, use only the ball's own numbers, and make no claim the ball data can't support (free hits, milestones, partnerships, what came before or after, and details the data never has: conditions, the delivery, the shot, the field or how a batter got out). A line that fails keeps the built line.
- If no provider answers, for example when every free quota is used up, the built line stays. Balls bowled just before a restart keep it too, because their innings' batch is lost.

On free tiers, providers may keep what is sent to them and use it to improve their products. That means chat messages and ball details, so don't put personal information in chat.
