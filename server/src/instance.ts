import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createChain, type Provider } from "./ai/chain.js";
import { createBatchCommentator, createCommentator } from "./ai/commentary.js";
import { createGemini } from "./ai/gemini.js";
import { createOpenAiCompatible } from "./ai/openai-compatible.js";
import { providersFor, type Job } from "./ai/shares.js";
import { aiModerator, createModerator } from "./chat/moderation.js";
import { createPool } from "./db/pool.js";
import webpush from "web-push";
import { runWhileLeader } from "./live/leader.js";
import { createWicketAlerts } from "./push/alerts.js";
import { connectRedis } from "./live/redis.js";
import { createLiveServer } from "./server.js";
import { createSummarizer, type SummaryFacts } from "./summary/summary.js";

// One instance of the server. index.ts runs one, or, with REDIS_URL set, two that share Redis (G1).
const port = Number(process.env.PORT) || 3000;
const jwtSecret = process.env.JWT_SECRET ?? "";
if (jwtSecret.length < 32) throw new Error("JWT_SECRET must be at least 32 characters");

// With several instances: the lock that lets one of them run the simulator. A dead instance's lock
// expires after ttlMs, so another takes over within about 10 seconds.
const LEADER_TIMING = { ttlMs: 10_000, renewMs: 3000 };
const shared = process.env.REDIS_URL ? await connectRedis(process.env.REDIS_URL) : null;
if (shared) console.log(`Instance ${shared.instance} connected to Redis`);
// Two instances, and two more during a deploy, share the database's connections.
const pool = createPool(undefined, undefined, shared ? 4 : 8);

// Providers are tried in this order. One without a key is left out. With no keys at all, chat
// uses the word filter alone and commentary uses the template.
const env = process.env;

/** Every provider with a key, each giving up after timeoutMs. */
function providersWith(timeoutMs: number): Provider[] {
  const providers: Provider[] = [];
  if (env.GEMINI_API_KEY) {
    const model = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    providers.push({ name: "Gemini", generate: createGemini({ apiKey: env.GEMINI_API_KEY, model, timeoutMs }) });
  }
  if (env.GROQ_API_KEY) {
    const model = env.GROQ_MODEL || "openai/gpt-oss-20b";
    // GPT-OSS models reason before answering, and the reasoning counts towards the output limit:
    // keep it short, leave it out of the reply, and give it room.
    const reasoning = model.startsWith("openai/gpt-oss")
      ? { extraBody: { reasoning_effort: "low", include_reasoning: false }, extraOutputTokens: 400 }
      : {};
    const generate = createOpenAiCompatible({
      name: "Groq",
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: env.GROQ_API_KEY,
      model,
      timeoutMs,
      ...reasoning,
    });
    providers.push({ name: "Groq", generate });
  }
  if (env.OPENROUTER_API_KEY) {
    const generate = createOpenAiCompatible({
      name: "OpenRouter",
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: env.OPENROUTER_API_KEY,
      model: env.OPENROUTER_MODEL || "google/gemma-4-26b-a4b-it:free",
      timeoutMs,
    });
    providers.push({ name: "OpenRouter", generate });
  }

  if (env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_API_TOKEN) {
    const generate = createOpenAiCompatible({
      name: "Cloudflare",
      baseUrl: `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/ai/v1`,
      apiKey: env.CLOUDFLARE_API_TOKEN,
      model: env.CLOUDFLARE_MODEL || "@cf/meta/llama-3.1-8b-instruct-fp8-fast",
      outputLimitField: "max_tokens",
      timeoutMs,
    });
    providers.push({ name: "Cloudflare", generate });
  }
  return providers;
}

// Generous, because thinking models can take a few seconds. Commentary never delays the feed.
const providers = providersWith(6000);

// Each job gets its own share of the free limits: see ai/shares.ts.
const fanProviders = providersFor("fan", providers);
const ai = providers.length > 0 ? createChain(fanProviders) : null;
const commentaryProviders = providersFor("live", providers);
const commentaryAi = providers.length > 0 ? createChain(commentaryProviders) : null;
const moderator = createModerator(ai ? aiModerator(ai) : null);
// Only balls someone is watching reach the live commentator. At one ball every 2.9 seconds, about
// 21 a minute, this budget lets each of them use the AI. Each provider gives up after 6 seconds, so the timeout
// leaves time for all of them.
const commentate = createCommentator(commentaryAi, { perMinute: 30, timeoutMs: 25_000 });
// Balls nobody watched get their AI lines in one call per innings, about 500 calls a day instead of
// one per ball. A batch of about 60 lines takes longer to write, so each provider gets 30 seconds.
const batchProviders = providersFor("background", providersWith(30_000));
const commentateBatch = createBatchCommentator(batchProviders.length > 0 ? createChain(batchProviders) : null, {
  timeoutMs: 150_000,
});
// When a fan opens the match, the recent balls that still have only the template get AI lines.
const catchUpProviders = providersFor("catch-up", providersWith(30_000));
const catchUp = catchUpProviders.length > 0
  ? { commentate: createBatchCommentator(createChain(catchUpProviders), { timeoutMs: 100_000 }) }
  : undefined;
// One summary per finished innings, about one every 3 minutes. One a fan is waiting to see may ask
// one provider more.
const summaryAi = (job: Job) => createSummarizer(providers.length > 0 ? createChain(providersFor(job, providers)) : null);
const summarizeWatched = summaryAi("watched-summary");
const summarizeUnwatched = summaryAi("background");
const summarize = (facts: SummaryFacts, watched: boolean) => (watched ? summarizeWatched : summarizeUnwatched)(facts);
if (ai) {
  console.log(`AI providers for Ask and chat, in order: ${fanProviders.map((p) => p.name).join(", ")}`);
  console.log(`AI providers for live commentary, in order: ${commentaryProviders.map((p) => p.name).join(", ")}`);
  console.log(`AI providers for recent balls when a fan opens the match, in order: ${catchUpProviders.map((p) => p.name).join(", ")}`);
  console.log(`AI providers for batches and unwatched summaries, in order: ${batchProviders.map((p) => p.name).join(", ")}`);
  console.log(`AI providers for the summary of an innings a fan is watching, in order: ${providersFor("watched-summary", providers).map((p) => p.name).join(", ")}`);
}
else console.warn("No AI key is set: AI features use their fallbacks");

// The built web app sits beside the server in the repo. In production it is served from here, so
// the app and the API share one address. Locally, Vite serves the app instead.
const webBuild = fileURLToPath(new URL("../../web/dist", import.meta.url));
const webDir = existsSync(`${webBuild}/index.html`) ? webBuild : null;
console.log(webDir ? `Serving the web app from ${webDir}` : "No web build found: serving the API only");

// Bonus: wicket alerts, on when both push keys are set (create them with `npx web-push
// generate-vapid-keys`). The subject tells push services whom to contact about this sender.
const pushKeys = env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
  ? { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY }
  : null;
if (pushKeys) {
  webpush.setVapidDetails(env.VAPID_SUBJECT || "https://github.com/LEVELING2108/krikbuzz-live", pushKeys.publicKey, pushKeys.privateKey);
}
console.log(pushKeys ? "Wicket alerts are on" : "No push keys are set: wicket alerts are off");
const alertWicket = pushKeys
  ? createWicketAlerts({
      pool,
      // A wicket alert is stale after a minute: the push service drops it rather than deliver it late.
      send: async (subscription, payload) => void (await webpush.sendNotification(subscription, payload, { TTL: 60, urgency: "high" })),
      // The demo match never ends, so a fan's alerts stop by themselves after 2 hours.
      forMs: 2 * 60 * 60 * 1000,
    })
  : undefined;

const { server, hub, simulator } = createLiveServer({
  pool,
  jwtSecret,
  moderator,
  ai,
  commentate,
  commentateBatch,
  catchUp,
  summarize,
  webDir,
  bus: shared?.bus,
  limits: shared?.limits,
  instance: shared?.instance ?? null,
  alertWicket,
  pushPublicKey: pushKeys?.publicKey ?? null,
});
let leader: ReturnType<typeof runWhileLeader> | null = null;

server.listen(port, () => {
  console.log(`Server listening on port ${port}`);
  if (shared) leader = runWhileLeader(simulator, shared.lock(LEADER_TIMING), LEADER_TIMING);
  else simulator.start();
});

// The host sends SIGTERM before replacing this instance during a deploy.
process.once("SIGTERM", async () => {
  // Lets go of the simulator lock, so the other instance takes over at once.
  await (leader ? leader.stop() : simulator.stop());
  await hub.close();
  await shared?.close();
  process.exit(0);
});
