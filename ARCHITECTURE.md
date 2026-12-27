# Architecture

Krikbuzz Live is one Node.js server and one Postgres database. The server serves the React web
client, the REST API and the WebSocket hub on a single address, and runs the ball simulator that
keeps the `demo` match live. With `REDIS_URL` set it runs as 2 instances that share Redis (G1,
below); without it, as one.

## Diagram

```mermaid
flowchart LR
  subgraph Phone["Fan's phone or browser"]
    Web["React web client<br/>(Vite build)"]
  end

  subgraph Render["Render web service (2 Node.js instances with REDIS_URL, 1 without)"]
    API["REST API (Express)<br/>auth, matches, predictions,<br/>chat, ask, simulate"]
    Hub["WebSocket hub (ws)<br/>/ws?matchId=&since="]
    Sim["Ball simulator<br/>one ball every 2.9 s"]
    AI["AI provider chain<br/>commentary, moderation, Ask"]
  end
  Push["Browser push services<br/>(Google, Mozilla, Apple, Microsoft)"]

  DB[("Postgres on Aiven<br/>users, matches, balls,<br/>predictions, chat_messages,<br/>innings_summaries,<br/>push_subscriptions")]
  LLM["Gemini, Groq, OpenRouter,<br/>Cloudflare Workers AI"]
  Redis[("Valkey (Redis) on Aiven<br/>pub/sub, simulator lock,<br/>chat and Ask limits")]

  Web -- "HTTPS: pages, API calls" --> API
  Web <-- "WebSocket: ball, commentary,<br/>chat, leaderboard, summary" --> Hub
  Sim -- "1. store the ball (next seq)" --> DB
  Sim -- "2. broadcast it" --> Hub
  Sim -- "3. commentary, after the broadcast" --> AI
  Hub -- "replay missed balls" --> DB
  API --> DB
  API -- "moderate chat, answer Ask" --> AI
  AI --> LLM
  Hub <-- "messages for fans,<br/>between instances" --> Redis
  Sim -- "4. wicket: alert subscribed fans" --> Push
  Push -- "notification, shown by<br/>the service worker" --> Web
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

**Two instances (G1).** With `REDIS_URL` set, `server/src/index.ts` starts 2 instances on the same
port with Node's cluster module, which hands each new connection to them in turn. They share:

- **Messages for fans** over Redis pub/sub (`server/src/live/redis.ts`). An instance delivers its own
  message to its own fans at once, then publishes it; the other delivers it to its fans. One
  connection publishes in order, so balls arrive in order on both.
- **One simulator.** A Redis lock (`SET ... PX`, renewed every 3 s, lasting 10 s) lets one instance
  bowl (`server/src/live/leader.ts`). A stopped instance lets go at once; a crashed one's lock
  expires, and the other takes over within about 10 s. The `seq` primary key still stops a ball
  being stored twice.
- **The chat and Ask limits**, as a sliding window in a Redis sorted set, so a fan gets 5 messages
  per 10 seconds in total, not per instance.
- **Who is watching.** Each instance says every 3 s which matches its fans have open, so a ball
  gets its live AI line when its only fans are on the other instance.

Replay on reconnect reads Postgres, so it works the same on either instance. Each response and
WebSocket connection carries an `X-Instance` header naming the instance, which the load test
counts. Deleting `REDIS_URL` goes back to one instance.

**Wicket alerts (bonus).** A logged-in fan turns them on with the switch under the match card.
The browser asks to show notifications, subscribes with its push service using the server's
public key (`GET /api/push/key`), and the client sends that subscription to
`POST /api/matches/:id/push`. The server keeps it only if the endpoint is on a known push service
(Google, Mozilla, Apple, Microsoft), so it can never be made to send requests elsewhere. When the
simulator bowls a wicket, the instance bowling it (so each wicket is alerted once) sends every
subscription younger than 2 hours a payload with the score, the bowler, the batter and the overs,
signed with the private key (`server/src/push/alerts.ts`). A subscription the push service says is
gone (404 or 410) is deleted. The service worker shows the alert, with one tag per match so a new
wicket replaces the last, and tapping it opens the match. `DELETE` turns them off.

**Offline (bonus).** `web/public/sw.js` is a hand-written service worker, registered in the built
app only. At install it saves the page and the files it loads. Pages come from the network first,
falling back to the saved page; hashed files under `/assets/` from the cache first; the match list,
the balls and the summaries from the network first, keeping the last good copy. Logins, anything
sent, a fan's own predictions and the WebSocket are never cached. Offline, the match screen shows
the last saved score and says when its last ball was bowled.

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
| `push_subscriptions` | `endpoint`, `user_id`, `match_id`, `p256dh`, `auth`, `created_at` | primary key `endpoint`: one per browser, turning on again refreshes `created_at`; index on `(match_id, created_at)`; deleted with the user |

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
  the AI (up to 5 seconds). Abuse answers 422. The filter (`server/src/chat/moderation.ts`) sees
  through stretched, masked and spelled-out words, and knows common Hindi spellings, threats and
  insults aimed at "you". It decides alone when the AI can't answer; insults with no such words
  need the AI.
- **Ask the match**: the server computes the facts from the stored balls in code (`server/src/ask/facts.ts`),
  and the AI sees only those facts and the question. An answer with any number not in the facts,
  or no answer, becomes "I can only answer from this match's data". That check proves each number is
  real, not that the sentence uses it rightly: the AI once called the score the target. So before the
  chase starts, code answers questions about the target and the AI is not asked. When no AI replies, code answers
  the common questions from the same facts (`server/src/ask/simple-answers.ts`) and says what it can
  answer otherwise. 5 questions a minute per fan;
  up to 10 seconds for the AI.
- **Commentary**: each AI line is checked against its ball before use (`checkedLine` in
  `server/src/ai/commentary.ts`): only the ball's own numbers and players, no extra or wicket the
  ball didn't have, and nothing the ball data doesn't have. A line that fails is replaced by one built from the ball.

## Trade-offs

| Choice | Why | Cost |
| --- | --- | --- |
| G1's 2 instances inside one Render service | Render's free plan gives 750 hours a month per account, enough for one always-on service; a second service would be suspended in January | Both instances share one machine, so this shows the hub scaling across processes, not across machines; more instances behind a load balancer would use the same Redis code |
| Redis pub/sub for messages between instances | Fast, ordered per publisher, and nothing to store | A message published while an instance is reconnecting to Redis is lost for its fans until they reconnect and replay from Postgres |
| Postgres as the only store, with `seq` per match | Replay is a primary-key range read; one source of truth | Every ball is a database write before it is sent, which adds the database round trip to each delivery (still about 100 ms end to end in the load test) |
| Score worked out from balls, not stored | It can never disagree with the balls | Recomputed on reads; fine at one match |
| Commentary after the broadcast, with a built line as fallback | The feed never waits for the AI | A fan sometimes sees "Commentary coming…" or a plain line first |
| AI per ball only while someone watches, one batch per innings otherwise | Every ball gets an AI line within free quotas (about 500 calls a day instead of 30,000) | Unwatched balls get their AI line only when the innings ends; a restart loses the waiting batch |
| Several free AI providers in a chain | One provider's quota or outage doesn't stop the features | Lines vary in style between providers |
| Lines for recent balls are filled in when a fan opens the match (`server/src/live/catch-up.ts`) | Batches for unwatched innings stop when Gemini's and OpenRouter's limits are used up; this spends a few calls when someone looks, instead of one for each of the day's 490 innings | The first fan sees built lines change to AI ones as they arrive; innings nobody opens may keep built lines |
| Each AI job has its own share of the providers (`server/src/ai/shares.ts`) | The match never stops, so batches and summaries make about 1,000 calls a day; sharing everything, they emptied all four free limits and Ask had no AI left | When Gemini's and OpenRouter's limits are used up, unwatched balls and unwatched innings' summaries show built text |
| Facts for Ask computed in code | The AI can't invent a number; the check rejects any that isn't in the facts | Questions the facts don't cover are refused |
| A ball every 2.9 s | The brief asks for at least one every 3 s, and a timer fires late, never early | Slightly faster than the limit |
| Web client served by the API server | One live link, no CORS, one deploy | Web and server deploy together |
| Free tiers (Render, Aiven, free AI keys) | Costs nothing until 31 Jan | Render restarts on each deploy, which drops every live connection; clients reconnect and replay |
