# Krikbuzz Live

Live cricket match centre: ball-by-ball updates, over predictions, a leaderboard, fan chat and "Ask the match".

Live: https://krikbuzz-live-94js.onrender.com (health check at [`/api/health`](https://krikbuzz-live-94js.onrender.com/api/health))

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
- Every AI line is checked before it is used. It must name no player but the ball's batter and bowler, use only the ball's own numbers, and make no claim the ball data can't support (free hits, milestones, partnerships, what came before or after). A line that fails keeps the built line.
- If no provider answers, for example when every free quota is used up, the built line stays. Balls bowled just before a restart keep it too, because their innings' batch is lost.

On free tiers, providers may keep what is sent to them and use it to improve their products. That means chat messages and ball details, so don't put personal information in chat.
