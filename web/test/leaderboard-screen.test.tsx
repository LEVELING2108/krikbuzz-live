import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AuthProvider } from "../src/auth";
import { MatchScreen } from "../src/screens/MatchScreen";
import { balls } from "./balls";
import { fakeApi, user } from "./fake-api";
import { acceptSocket, FakeSocket, fakeSockets } from "./fake-socket";

beforeEach(() => fakeSockets());
afterEach(() => localStorage.clear());

const list = {
  status: 200,
  body: { matches: [{ id: "demo", teamA: "India", teamB: "Australia", status: "live",
    score: { innings: 1, runs: 0, wickets: 0, overs: "0.0", runRate: 0 }, recentSince: 0 }] },
};
const row = (rank: number, userId: number, name: string, points: number, correct: number) =>
  ({ rank, userId, name, points, correct });
const board = [
  row(1, 3, "Rahul K", 50, 4),
  row(2, 7, "Priya Sharma", 43, 4),
  row(2, 4, "Meera Iyer", 43, 3),
  row(4, 5, "Kabir Malhotra", 30, 3),
];

function as(role: "fan" | null) {
  if (role) localStorage.setItem("krikbuzz-auth", JSON.stringify({ token: "t", user }));
}

/** Opens the Leaderboard tab; the third reply answers GET /leaderboard. */
async function open(...more: { status: number; body?: unknown }[]) {
  const fetch = fakeApi(list, { status: 200, body: { balls: balls(1, [1]) } }, ...more);
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={["/match/demo/leaderboard"]}>
        <Routes><Route path="/match/:id/*" element={<MatchScreen />} /></Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
  await screen.findByRole("region", { name: "Scoreboard" });
  await acceptSocket();
  return { fetch, ui: userEvent.setup() };
}

const rows = async () => within(await screen.findByRole("list", { name: "Top 100 fans" })).getAllByRole("listitem");

test("each fan's rank, name, correct picks and points are listed, best first", async () => {
  as("fan");
  const { fetch } = await open({ status: 200, body: { leaderboard: board } });
  const [first, , , fourth] = await rows();
  expect(fetch.mock.calls[2]![0]).toBe("/api/matches/demo/leaderboard");
  expect(first).toHaveTextContent("#1");
  expect(first).toHaveTextContent("Rahul K");
  expect(first).toHaveTextContent("4 correct");
  expect(first).toHaveTextContent("50 pts");
  expect(fourth).toHaveTextContent("#4");
  expect(fourth).toHaveTextContent("Kabir Malhotra");
  expect(screen.getByText("Rank · Fan")).toBeInTheDocument();
});

test("your own row says You, and shared ranks say tied", async () => {
  as("fan"); // Priya Sharma, user 7.
  await open({ status: 200, body: { leaderboard: board } });
  const [first, priya, meera] = await rows();
  expect(within(priya!).getByText("You")).toBeInTheDocument();
  expect(priya).toHaveTextContent("tied");
  expect(meera).toHaveTextContent("tied");
  expect(first).not.toHaveTextContent("tied");
  expect(within(first!).queryByText("You")).not.toBeInTheDocument();
});

test("when an over is scored, the table changes without a reload", async () => {
  as("fan");
  const { fetch } = await open({ status: 200, body: { leaderboard: board } });
  await rows();
  act(() => FakeSocket.last.receive({
    type: "leaderboard", matchId: "demo",
    leaderboard: [row(1, 7, "Priya Sharma", 53, 5), row(2, 3, "Rahul K", 50, 4)],
  }));
  const [first, second] = await rows();
  expect(first).toHaveTextContent("Priya Sharma");
  expect(first).toHaveTextContent("53 pts");
  expect(first).toHaveTextContent("5 correct");
  expect(second).toHaveTextContent("Rahul K");
  expect(fetch).toHaveBeenCalledTimes(3);
});

test("a fan not on the board is pointed to Predict", async () => {
  as("fan");
  await open({ status: 200, body: { leaderboard: [row(1, 3, "Rahul K", 50, 4)] } });
  await rows();
  expect(screen.getByText(/Not on the board yet\?/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Picks on Predict" })).toHaveAttribute("href", "/match/demo/predict");
});

test("logged out, it offers to log in and predict", async () => {
  as(null);
  await open({ status: 200, body: { leaderboard: board } });
  await rows();
  expect(screen.getByRole("link", { name: "Log in to predict" }))
    .toHaveAttribute("href", "/login?next=%2Fmatch%2Fdemo%2Fpredict");
});

test("with no picks yet it says so", async () => {
  as("fan");
  await open({ status: 200, body: { leaderboard: [] } });
  const empty = await screen.findByText((_, el) => el?.tagName === "P" && el.textContent === "No picks yet. Be the first on Predict.");
  expect(within(empty).getByRole("link", { name: "Predict" })).toHaveAttribute("href", "/match/demo/predict");
});

test("while it loads, screen readers hear it", async () => {
  as("fan");
  const replies = [list, { status: 200, body: { balls: balls(1, [1]) } }];
  vi.stubGlobal("fetch", (url: string) => {
    const reply = replies.shift();
    // The leaderboard request is left unanswered.
    if (!reply) return url.endsWith("/leaderboard") ? new Promise(() => {}) : Promise.reject(new Error(url));
    return Promise.resolve(new Response(JSON.stringify(reply.body), { status: reply.status }));
  });
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={["/match/demo/leaderboard"]}>
        <Routes><Route path="/match/:id/*" element={<MatchScreen />} /></Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
  expect(await screen.findByText("Loading leaderboard")).toHaveAttribute("role", "status");
});

test("if it can't load it says so, and Retry tries again", async () => {
  as("fan");
  const { ui } = await open({ status: 500 }, { status: 200, body: { leaderboard: board } });
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the leaderboard.");
  await ui.click(screen.getByRole("button", { name: "Retry" }));
  expect(await rows()).toHaveLength(4);
});
