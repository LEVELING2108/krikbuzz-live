import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, test } from "vitest";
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
const ones = (count: number) => Array<number>(count).fill(1);
const pick = (over: number, bucket: string, points: number | null = null) =>
  ({ matchId: "demo", innings: 1, over, bucket, points });

function as(role: "fan" | "admin" | null) {
  if (role) localStorage.setItem("krikbuzz-auth", JSON.stringify({ token: "t", user: { ...user, role } }));
}

/** Opens the Predict tab with these balls and picks, and the live connection accepted. */
async function predict(played: unknown[], picks: unknown[] | null, ...more: { status: number; body?: unknown }[]) {
  const replies: { status: number; body?: unknown }[] = [list, { status: 200, body: { balls: played } }];
  if (picks) replies.push({ status: 200, body: { predictions: picks } });
  const fetch = fakeApi(...replies, ...more);
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={["/match/demo/predict"]}>
        <Routes><Route path="/match/:id/*" element={<MatchScreen />} /></Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
  await screen.findByRole("region", { name: "Scoreboard" });
  await acceptSocket();
  return { fetch, ui: userEvent.setup() };
}

test("a fan picks a bucket for the next over and locks it in", async () => {
  as("fan");
  const { fetch, ui } = await predict(balls(1, [1, 1, 1]), [],
    { status: 201, body: { prediction: pick(2, "6-10") } });

  expect(await screen.findByRole("heading", { name: "How many runs in over 2?" })).toBeInTheDocument();
  expect(screen.getByText("Locks in 3 balls")).toBeInTheDocument();
  expect(screen.getByText("10 points if right · 3 if one bucket off")).toBeInTheDocument();

  const choices = screen.getByRole("group", { name: "Runs in over 2" });
  expect(within(choices).getAllByRole("radio").map((r) => r.getAttribute("aria-label") ?? r.parentElement?.textContent))
    .toEqual(["0–5", "6–10", "11+"]);
  await ui.click(within(choices).getByRole("radio", { name: "6–10" }));
  await ui.click(screen.getByRole("button", { name: "Lock in" }));

  const [url, init] = fetch.mock.calls[3]!;
  expect(url).toBe("/api/matches/demo/predictions");
  expect(init?.method).toBe("POST");
  expect(JSON.parse(String(init?.body))).toEqual({ innings: 1, over: 2, bucket: "6-10" });

  const saved = await screen.findByText("Your pick for over 2: 6–10");
  expect(saved.closest("[role=status]")).toHaveTextContent("Saved · locks when over 2 starts");
  expect(screen.queryByRole("button", { name: "Lock in" })).not.toBeInTheDocument();
});

test("locking in with no bucket chosen asks for one", async () => {
  as("fan");
  const { fetch, ui } = await predict(balls(1, [1]), []);
  await ui.click(await screen.findByRole("button", { name: "Lock in" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Pick a bucket first.");
  expect(fetch).toHaveBeenCalledTimes(3);
});

test("if the over started before the pick arrived, it says so", async () => {
  as("fan");
  const { ui } = await predict(balls(1, [1]), [],
    { status: 409, body: { error: "Predictions for this over are closed" } });
  await ui.click(await screen.findByRole("radio", { name: "0–5" }));
  await ui.click(screen.getByRole("button", { name: "Lock in" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Over 2 has started, so it's locked. Pick the next one.");
});

test("a second pick for the same over says it was already picked", async () => {
  as("fan");
  const { ui } = await predict(balls(1, [1]), [],
    { status: 409, body: { error: "You have already predicted this over" } },
    { status: 200, body: { predictions: [pick(2, "11+")] } });
  await ui.click(await screen.findByRole("radio", { name: "0–5" }));
  await ui.click(screen.getByRole("button", { name: "Lock in" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("You've already picked over 2.");
  // It shows the pick the server has.
  expect(await screen.findByText("Your pick for over 2: 11+")).toBeInTheDocument();
});

test("while its over is bowled, the pick shows as locked, and the next over is open", async () => {
  as("fan");
  await predict(balls(1, ones(7)), [pick(2, "6-10")]);
  const locked = await screen.findByRole("region", { name: "Over 2" });
  expect(locked).toHaveTextContent("Locked");
  expect(locked).toHaveTextContent("Over 2 in progress…");
  expect(within(locked).getByText("6–10").parentElement).toHaveTextContent("Your pick");
  expect(screen.getByRole("heading", { name: "How many runs in over 3?" })).toBeInTheDocument();
});

test("when the over is scored, the result appears without a reload", async () => {
  as("fan");
  const { fetch } = await predict(balls(1, ones(7)), [pick(1, "6-10")],
    { status: 200, body: { predictions: [pick(1, "6-10", 10)] } });
  expect(await screen.findByRole("region", { name: "Over 1" })).toHaveTextContent("Locked");

  act(() => FakeSocket.last.receive({ type: "leaderboard", matchId: "demo", leaderboard: [] }));
  const result = await screen.findByRole("heading", { name: "Over 1: 6 runs · you got 10 points" });
  expect(result.closest("section")).toHaveTextContent("+10");
  expect(result.closest("section")).toHaveTextContent("Your pick: 6–10. Right bucket.");
  expect(fetch.mock.calls[3]![0]).toBe("/api/matches/demo/predictions");
});

test("the fan's picks are listed, newest first, with where each stands", async () => {
  as("fan");
  // Over 2 has started; innings 1 of an earlier match never reached its over 9.
  await predict(balls(3, ones(7)), [
    { ...pick(3, "0-5"), innings: 3 },
    { ...pick(1, "11+", 3), innings: 3 },
    { ...pick(9, "6-10"), innings: 1 },
  ]);
  const history = await screen.findByRole("list", { name: "Your picks" });
  const rows = within(history).getAllByRole("listitem");
  expect(rows[0]).toHaveTextContent("Over 3 · India batting");
  expect(rows[0]).toHaveTextContent("0–5");
  expect(rows[0]).toHaveTextContent("Waiting for over 3");
  expect(rows[1]).toHaveTextContent("Over 1 · India batting");
  expect(rows[1]).toHaveTextContent("+3");
  expect(rows[2]).toHaveTextContent("Not bowled");
});

test("logged out, it offers to log in and come back here", async () => {
  as(null);
  await predict(balls(1, [1]), null);
  expect(await screen.findByRole("link", { name: "Log in to predict" }))
    .toHaveAttribute("href", "/login?next=%2Fmatch%2Fdemo%2Fpredict");
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
});

test("an admin is told predictions are for fans", async () => {
  as("admin");
  const { fetch } = await predict(balls(1, [1]), null);
  expect(await screen.findByText("Predictions are for fans. Admins run the match.")).toBeInTheDocument();
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("if the picks can't load it says so, and Retry tries again", async () => {
  as("fan");
  const { ui } = await predict(balls(1, [1]), null, { status: 500 }, { status: 200, body: { predictions: [] } });
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load your picks.");
  await ui.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("heading", { name: "How many runs in over 2?" })).toBeInTheDocument();
});
