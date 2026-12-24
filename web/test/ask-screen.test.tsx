import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AuthProvider } from "../src/auth";
import { MatchScreen } from "../src/screens/MatchScreen";
import { balls } from "./balls";
import { fakeApi, user } from "./fake-api";
import { acceptSocket, fakeSockets } from "./fake-socket";

beforeEach(() => fakeSockets());
afterEach(() => localStorage.clear());

const list = {
  status: 200,
  body: { matches: [{ id: "demo", teamA: "India", teamB: "Australia", status: "live",
    score: { innings: 1, runs: 0, wickets: 0, overs: "0.0", runRate: 0 }, recentSince: 0 }] },
};
const CANNOT = "I can only answer from this match's data, and it doesn't cover that.";
const answer = (text: string) => ({ status: 200, body: { answer: text } });

function as(role: "fan" | null) {
  if (role) localStorage.setItem("krikbuzz-auth", JSON.stringify({ token: "t", user }));
}

/** Opens the Ask tab; the replies after the first two answer questions. */
async function open(...more: { status: number; body?: unknown; headers?: Record<string, string> }[]) {
  const fetch = fakeApi(list, { status: 200, body: { balls: balls(1, [1]) } }, ...more);
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={["/match/demo/ask"]}>
        <Routes><Route path="/match/:id/*" element={<MatchScreen />} /></Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
  await screen.findByRole("region", { name: "Scoreboard" });
  await acceptSocket();
  return { fetch, ui: userEvent.setup() };
}

const conversation = () => screen.getByRole("list", { name: "Questions and answers" });

test("a question is sent, and its answer appears under it", async () => {
  as("fan");
  const { fetch, ui } = await open(answer("Liam Carter, with 32 runs off 21 balls."));
  const box = await screen.findByRole("textbox", { name: "Your question" });
  await ui.type(box, "  Who is the top scorer? ");
  expect(screen.getByText("25/200")).toBeInTheDocument();
  await ui.click(screen.getByRole("button", { name: "Ask" }));

  const [url, init] = fetch.mock.calls[2]!;
  expect(url).toBe("/api/matches/demo/ask");
  expect(init?.method).toBe("POST");
  expect(JSON.parse(String(init?.body))).toEqual({ question: "Who is the top scorer?" });
  const [turn] = within(conversation()).getAllByRole("listitem");
  expect(turn).toHaveTextContent("Who is the top scorer?");
  expect(await within(turn!).findByText("Liam Carter, with 32 runs off 21 balls.")).toHaveClass("ask-answer");
  expect(box).toHaveValue("");
});

test("while it waits, it says it is thinking", async () => {
  as("fan");
  const { ui } = await open();
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  await ui.click(await screen.findByRole("button", { name: "What's the score?" }));
  expect(within(conversation()).getByRole("status")).toHaveTextContent("Thinking…");
});

test("a suggestion asks its question straight away", async () => {
  as("fan");
  const { fetch, ui } = await open(answer("India are 1/0 after 0.1 overs."));
  const chips = await screen.findByRole("group", { name: "Suggested questions" });
  expect(within(chips).getAllByRole("button").map((b) => b.textContent)).toEqual([
    "Who is the top scorer?", "What's the score?", "Who has the most wickets?", "How many sixes?", "How many runs are needed?",
  ]);
  await ui.click(within(chips).getByRole("button", { name: "What's the score?" }));
  expect(JSON.parse(String(fetch.mock.calls[2]![1]?.body))).toEqual({ question: "What's the score?" });
  expect(await screen.findByText("India are 1/0 after 0.1 overs.")).toBeInTheDocument();
});

test("when the data can't answer, the reply looks like a refusal, not an answer", async () => {
  as("fan");
  const { ui } = await open(answer(CANNOT), answer("No balls have been bowled yet, so there is nothing to answer from."));
  await ui.type(await screen.findByRole("textbox", { name: "Your question" }), "What's the weather like?");
  await ui.click(screen.getByRole("button", { name: "Ask" }));
  expect(await screen.findByText(CANNOT)).toHaveClass("ask-refusal");
  await ui.click(screen.getByRole("button", { name: "How many sixes?" }));
  expect(await screen.findByText(/No balls have been bowled yet/)).toHaveClass("ask-refusal");
});

test("a blank question isn't sent", async () => {
  as("fan");
  const { fetch, ui } = await open();
  await ui.type(await screen.findByRole("textbox", { name: "Your question" }), "   ");
  await ui.click(screen.getByRole("button", { name: "Ask" }));
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("asking too fast says to slow down, and keeps the question", async () => {
  as("fan");
  const { ui } = await open({ status: 429, body: { error: "Slow down: at most 5 questions a minute" }, headers: { "Retry-After": "42" } });
  const box = await screen.findByRole("textbox", { name: "Your question" });
  await ui.type(box, "How many sixes?");
  await ui.click(screen.getByRole("button", { name: "Ask" }));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Slow down: at most 5 questions a minute");
  expect(alert).toHaveTextContent("42s");
  expect(box).toHaveValue("How many sixes?");
  expect(within(screen.getByRole("list", { name: "Questions and answers" })).queryAllByRole("listitem")).toHaveLength(0);
});

test("if the AI is unavailable it says so, and the question can be asked again", async () => {
  as("fan");
  const { ui } = await open({ status: 503, body: { error: "Ask the match is unavailable right now" } });
  const box = await screen.findByRole("textbox", { name: "Your question" });
  await ui.type(box, "Who is the top scorer?");
  await ui.click(screen.getByRole("button", { name: "Ask" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Ask the match is unavailable right now");
  expect(box).toHaveValue("Who is the top scorer?");
});

test("only the last four questions stay on screen", async () => {
  as("fan");
  const { ui } = await open(answer("A1"), answer("A2"), answer("A3"), answer("A4"), answer("A5"));
  for (const n of [1, 2, 3, 4, 5]) {
    await ui.type(await screen.findByRole("textbox", { name: "Your question" }), `Question ${n}`);
    await ui.click(screen.getByRole("button", { name: "Ask" }));
    await screen.findByText(`A${n}`);
  }
  const turns = within(conversation()).getAllByRole("listitem");
  expect(turns).toHaveLength(4);
  expect(turns[0]).toHaveTextContent("Question 2");
  expect(turns[3]).toHaveTextContent("Question 5");
});

test("logged out, it offers to log in and ask", async () => {
  as(null);
  await open();
  expect(await screen.findByRole("link", { name: "Log in to ask" })).toHaveAttribute("href", "/login?next=%2Fmatch%2Fdemo%2Fask");
  expect(screen.queryByRole("textbox", { name: "Your question" })).not.toBeInTheDocument();
  expect(screen.queryByRole("group", { name: "Suggested questions" })).not.toBeInTheDocument();
});

test("before any question, it says what it can answer", async () => {
  as("fan");
  await open();
  expect(await screen.findByText(/Ask about this match/)).toBeInTheDocument();
  // The live region is already there, empty, so screen readers read out the first answer.
  // The scrolling area has a short name: browsers make it a keyboard stop, and it would read out every answer.
  expect(screen.getByRole("region", { name: "Ask the match" })).toBeInTheDocument();
  expect(screen.getByRole("list", { name: "Questions and answers" })).toHaveAttribute("aria-live", "polite");
});
