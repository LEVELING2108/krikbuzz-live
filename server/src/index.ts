import { createCommentator } from "./ai/commentary.js";
import { createGemini } from "./ai/gemini.js";
import { createModerator, geminiModerator } from "./chat/moderation.js";
import { createPool } from "./db/pool.js";
import { createLiveServer } from "./server.js";

const port = Number(process.env.PORT) || 3000;
const jwtSecret = process.env.JWT_SECRET ?? "";
if (jwtSecret.length < 32) throw new Error("JWT_SECRET must be at least 32 characters");

// Without a key, chat uses the word filter alone and commentary uses the template.
const apiKey = process.env.GEMINI_API_KEY;
const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const moderator = createModerator(apiKey ? geminiModerator({ apiKey, model }) : null);
const commentate = createCommentator(apiKey ? createGemini({ apiKey, model, timeoutMs: 4000 }) : null);
if (!apiKey) console.warn("GEMINI_API_KEY is not set: AI features use their fallbacks");

const { server, hub, simulator } = createLiveServer({
  pool: createPool(),
  jwtSecret,
  moderator,
  commentate,
});

server.listen(port, () => {
  console.log(`Server listening on port ${port}`);
  simulator.start();
});

// The host sends SIGTERM before replacing this instance during a deploy.
process.once("SIGTERM", async () => {
  await simulator.stop();
  await hub.close();
  process.exit(0);
});
