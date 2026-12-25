# Architecture

Krikbuzz Live is one Node.js server and one Postgres database. The server serves the React web
client, the REST API and the WebSocket hub on a single address, and runs the ball simulator that
keeps the `demo` match live.

## Diagram

```mermaid
flowchart LR
  subgraph Phone["Fan's phone or browser"]
    Web["React web client<br/>(Vite build)"]
  end

  subgraph Render["Render web service (one Node.js process)"]
    API["REST API (Express)<br/>auth, matches, predictions,<br/>chat, ask, simulate"]
    Hub["WebSocket hub (ws)<br/>/ws?matchId=&since="]
    Sim["Ball simulator<br/>one ball every 2.9 s"]
    AI["AI provider chain<br/>commentary, moderation, Ask"]
  end

  DB[("Postgres on Aiven<br/>users, matches, balls,<br/>predictions, chat_messages,<br/>innings_summaries")]
  LLM["Gemini, Groq, OpenRouter,<br/>Cloudflare Workers AI"]

  Web -- "HTTPS: pages, API calls" --> API
  Web <-- "WebSocket: ball, commentary,<br/>chat, leaderboard, summary" --> Hub
  Sim -- "1. store the ball (next seq)" --> DB
  Sim -- "2. broadcast it" --> Hub
  Sim -- "3. commentary, after the broadcast" --> AI
  Hub -- "replay missed balls" --> DB
  API --> DB
  API -- "moderate chat, answer Ask" --> AI
  AI --> LLM
```

## How a ball travels

1. The simulator works out the next ball from the stored balls (`server/src/simulator/engine.ts`)
   and inserts it with the next `seq` for the match. The primary key `(match_id, seq)` means a
   ball is stored once, even if two servers overlap during a deploy.
2. As soon as the insert returns, the hub sends `{type: "ball", ...}` to every fan of the match
   (`server/src/live/hub.ts`). The message is encoded once and sent to each socket.
3. Only then does commentary start, so the feed never waits for the AI. The line arrives later
   as `{type: "commentary", ballSeq, commentary}`.
4. When the ball ends an over, finished overs are scored and a `{type: "leaderboard", ...}`
   message goes out.
5. When the ball starts a new innings, the innings that just ended is summed up once: its facts
   (scores, top scorer, best bowler, fours, sixes, extras, result) are worked out from the stored
   balls, the AI writes a summary and 3 highlights from those facts only, and the server checks
   every number and name against them, falling back to a summary built from the facts. It is
   stored in `innings_summaries` and sent as `{type: "summary", innings, summary, highlights}`.
   A fan opening the match later gets them from `GET /api/matches/:id/summaries`.

**Reconnect.** A fan connects with `since` set to the last `seq` it has. The hub adds the fan
before reading the database, so a ball bowled during the read is held, not lost. It then replays
every ball after `since` in pages of 500, in order, and only then sends the held live balls.
A ball the fan already has is skipped, so nothing arrives twice.

**The web client** keeps only the match being played and the one before it, works the scoreboard
out from the balls it has (`web/src/match.ts`), and reconnects with backoff from 1 to 15 seconds.

## Data model

| Table | Columns | Keys and rules |
| --- | --- | --- |
| `users` | `id`, `email`, `password_hash`, `name`, `role` | `email` unique and lower case; `role` is `fan` or `admin`; passwords hashed with scrypt and a random salt |
| `matches` | `id`, `team_a`, `team_b`, `status` | `demo` is created by a migration |
| `balls` | `match_id`, `seq`, `innings`, `over`, `ball`, `batter`, `bowler`, `runs`, `extra_type`, `wicket`, `commentary`, `created_at` | primary key `(match_id, seq)`, which also serves replay (`seq > since ORDER BY seq`); index on `(match_id, innings, over)`; `extra_type` is `wide`, `no-ball`, `bye`, `leg-bye` or `none` |
| `predictions` | `user_id`, `match_id`, `innings`, `over`, `bucket`, `points` | primary key `(user_id, match_id, innings, over)`: one prediction per fan per over; `bucket` is `0-5`, `6-10` or `11+`; `points` is 0, 3 or 10, null until the over is scored |
| `chat_messages` | `id`, `match_id`, `user_id`, `text`, `created_at` | index on `(match_id, id)` |
| `innings_summaries` | `match_id`, `innings`, `summary`, `highlights`, `created_at` | primary key `(match_id, innings)`: one summary per innings, the first one stored wins; `highlights` holds exactly 3 |

The demo match loops forever, so `seq` keeps growing across loops and is never reset. Innings
1 and 2 are the first loop, 3 and 4 the next, and so on. The scoreboard, the result and the facts
for Ask are all worked out from the stored balls, so there is no second copy of the score to keep
in step.

## Rules enforced on the server

- **Roles.** A Bearer JWT (HS256, 7 days) identifies the user; the role is read from the database
  on each request. `POST /api/matches/:id/simulate` answers 403 to fans. An admin can only bowl
  one extra ball: there is no way to stop the demo match.
- **Predictions** are accepted only for an over that has not started, and the primary key turns a
  second prediction for the same over into a 409. After an over ends: 10 points for the right
  bucket, 3 for either bucket next to it, 0 otherwise. The brief says "the next one"; we read it
  as either neighbouring bucket.
- **Chat**: 5 messages per 10 seconds per fan (429 with `Retry-After`), then a word filter, then
  the AI (up to 5 seconds). Abuse answers 422.
- **Ask the match**: the server computes the facts from the stored balls in code (`server/src/ask/facts.ts`),
  and the AI sees only those facts and the question. An answer with any number not in the facts,
  or no answer, becomes "I can only answer from this match's data". 5 questions a minute per fan;
  up to 10 seconds for the AI.
- **Commentary**: each AI line is checked against its ball before use (`checkedLine` in
  `server/src/ai/commentary.ts`): only the ball's own numbers and players, and nothing the ball
  data doesn't have. A line that fails is replaced by one built from the ball.

## Trade-offs

| Choice | Why | Cost |
| --- | --- | --- |
| One server process for API, hub and simulator | Fits one free Render instance; nothing to coordinate | No horizontal scaling: fan counts, rate limits and the commentary queue live in one process's memory. G1 (Redis pub/sub and a simulator lock) is the way to two instances |
| Postgres as the only store, with `seq` per match | Replay is a primary-key range read; one source of truth | Every ball is a database write before it is sent, which adds the database round trip to each delivery (still about 100 ms end to end in the load test) |
| Score worked out from balls, not stored | It can never disagree with the balls | Recomputed on reads; fine at one match |
| Commentary after the broadcast, with a built line as fallback | The feed never waits for the AI | A fan sometimes sees "Commentary coming…" or a plain line first |
| AI per ball only while someone watches, one batch per innings otherwise | Every ball gets an AI line within free quotas (about 500 calls a day instead of 30,000) | Unwatched balls get their AI line only when the innings ends; a restart loses the waiting batch |
| Several free AI providers in a chain | One provider's quota or outage doesn't stop the features | Lines vary in style between providers |
| Facts for Ask computed in code | The AI can't invent a number; the check rejects any that isn't in the facts | Questions the facts don't cover are refused |
| A ball every 2.9 s | The brief asks for at least one every 3 s, and a timer fires late, never early | Slightly faster than the limit |
| Web client served by the API server | One live link, no CORS, one deploy | Web and server deploy together |
| Free tiers (Render, Aiven, free AI keys) | Costs nothing until 31 Jan | Render restarts on each deploy, which drops every live connection; clients reconnect and replay |
