import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { AuthProvider } from "../src/auth";
import { MatchScreen } from "../src/screens/MatchScreen";
import { ball, balls } from "./balls";
import { fakeApi, fakeSummaries, user } from "./fake-api";
import { acceptSocket, FakeSocket, fakeSockets } from "./fake-socket";

beforeEach(() => fakeSockets());
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function open(path = "/match/demo") {
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/" element={<p>All matches</p>} />
          <Route path="/match/:id/*" element={<MatchScreen />} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
  return userEvent.setup();
}

const match = {
  id: "demo", teamA: "India", teamB: "Australia", status: "live",
  score: { innings: 1, runs: 0, wickets: 0, overs: "0.0", runRate: 0 }, recentSince: 40,
};
const list = { status: 200, body: { matches: [match] } };

// Seven balls of India's innings: 1, 4, W, 0, 6, 2 ends over 1 (13 runs); then a single with no line yet.
const played = balls(1, [1, 4, "W", 0, 6, 2, 1]);
played[6]!.commentary = null;

test("the scoreboard shows the batting side, the score, the overs and this over in words", async () => {
  const fetch = fakeApi(list, { status: 200, body: { balls: played } });
  open();

  const board = await screen.findByRole("region", { name: "Scoreboard" });
  expect(board).toHaveTextContent("1st innings");
  expect(board).toHaveTextContent("India");
  expect(board).toHaveTextContent("14/1");
  expect(board).toHaveTextContent("1.1 / 10 ov");
  expect(board).toHaveTextContent("RR 12.00");
  expect(board).toHaveTextContent("India bat first · Australia bowl");
  expect(board).toHaveTextContent("Bat Aarav Mehta · Bowl Max Thornton");
  expect(within(board).getByRole("img", { name: "1 run" })).toBeInTheDocument();
  expect(within(board).getByRole("status")).toHaveTextContent("Live");

  // Only the recent balls are asked for, not the whole history.
  expect(fetch.mock.calls[1]![0]).toBe("/api/matches/demo/balls?since=40");
});

test("the feed is newest first, says when an over ended, and marks a line still coming", async () => {
  fakeApi(list, { status: 200, body: { balls: played } });
  open();

  const feed = await screen.findByRole("list", { name: "Ball by ball, newest first" });
  const rows = within(feed).getAllByRole("listitem");
  expect(rows[0]).toHaveTextContent("1.1");
  expect(rows[0]).toHaveTextContent("Max Thornton to Aarav Mehta");
  expect(rows[0]).toHaveTextContent("Commentary coming…");
  expect(within(rows[0]!).getByRole("img", { name: "1 run" })).toBeInTheDocument();
  expect(rows[1]).toHaveTextContent("End of over 1 · 13 runs");
  expect(rows[2]).toHaveTextContent("0.6");
  expect(rows[2]).toHaveTextContent(played[5]!.commentary!);
  expect(within(rows[5]!).getByRole("img", { name: "Wicket" })).toBeInTheDocument();
  expect(rows.at(-1)).toHaveTextContent("India innings");
});

test("before the first ball the feed says it is waiting", async () => {
  fakeApi(list, { status: 200, body: { balls: [] } });
  open();
  expect(await screen.findByText("Waiting for the first ball…")).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Scoreboard" })).toHaveTextContent("No balls yet");
});

test("the tabs say which one is open, and switch the section below the scoreboard", async () => {
  fakeApi(list, { status: 200, body: { balls: played } });
  const ui = open();

  const tabs = await screen.findByRole("navigation", { name: "Match sections" });
  expect(within(tabs).getByRole("link", { name: "Feed" })).toHaveAttribute("aria-current", "page");
  await ui.click(within(tabs).getByRole("link", { name: "Ask" }));
  expect(within(tabs).getByRole("link", { name: "Ask" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByText(/Ask about this match/)).toBeInTheDocument();
  expect(screen.queryByRole("list", { name: "Ball by ball, newest first" })).not.toBeInTheDocument();
  // The scoreboard stays on every tab.
  expect(screen.getByRole("region", { name: "Scoreboard" })).toHaveTextContent("14/1");
});

test("an unknown section of a match goes to its feed", async () => {
  fakeApi(list, { status: 200, body: { balls: played } });
  open("/match/demo/nowhere");
  expect(await screen.findByRole("list", { name: "Ball by ball, newest first" })).toBeInTheDocument();
  const tabs = screen.getByRole("navigation", { name: "Match sections" });
  expect(within(tabs).getByRole("link", { name: "Feed" })).toHaveAttribute("aria-current", "page");
});

test("the back link goes to all matches", async () => {
  fakeApi(list, { status: 200, body: { balls: played } });
  const ui = open();
  await ui.click(await screen.findByRole("link", { name: "Back to matches" }));
  expect(screen.getByText("All matches")).toBeInTheDocument();
});

test("an admin can bowl the next ball; a fan can't", async () => {
  localStorage.setItem("krikbuzz-auth", JSON.stringify({ token: "t", user: { ...user, role: "admin" } }));
  const fetch = fakeApi(list, { status: 200, body: { balls: played } }, { status: 200, body: { ball: played[0] } });
  const ui = open();

  await ui.click(await screen.findByRole("button", { name: "Bowl next ball" }));
  const [url, init] = fetch.mock.calls[2]!;
  expect(url).toBe("/api/matches/demo/simulate");
  expect(init?.method).toBe("POST");
  expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer t");
});

test("a fan sees no simulator button", async () => {
  localStorage.setItem("krikbuzz-auth", JSON.stringify({ token: "t", user }));
  fakeApi(list, { status: 200, body: { balls: played } });
  open();
  await screen.findByRole("region", { name: "Scoreboard" });
  expect(screen.queryByRole("button", { name: "Bowl next ball" })).not.toBeInTheDocument();
});

test("while the balls load, screen readers hear it", () => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  open();
  expect(screen.getByRole("status")).toHaveTextContent("Loading balls…");
});

test("if the feed can't load it says so, and Retry tries again", async () => {
  fakeApi(list, { status: 500 }, list, { status: 200, body: { balls: played } });
  const ui = open();
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the feed.");
  await ui.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("region", { name: "Scoreboard" })).toHaveTextContent("14/1");
});

test("an unknown match says so", async () => {
  fakeApi(list);
  open("/match/nope");
  expect(await screen.findByRole("heading", { name: "Match not found" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "See all matches" })).toBeInTheDocument();
});

test("a fan's name stays in the header", async () => {
  localStorage.setItem("krikbuzz-auth", JSON.stringify({ token: "t", user }));
  fakeApi(list, { status: 200, body: { balls: played } });
  open();
  expect(await screen.findByText("Priya Sharma")).toBeInTheDocument();
});

/** Opens the screen with the seven balls above, and the live connection accepted. */
async function watching() {
  fakeApi(list, { status: 200, body: { balls: played } });
  const ui = open();
  await screen.findByRole("region", { name: "Scoreboard" });
  await acceptSocket();
  return ui;
}

const next = (runs: number) => ({ type: "ball", ...ball(1, 2, 2, runs, "none", false, null) });

test("once loaded it follows the match from the last ball shown", async () => {
  await watching();
  const url = new URL(FakeSocket.last.url);
  expect(url.searchParams.get("matchId")).toBe("demo");
  expect(url.searchParams.get("since")).toBe(String(played[6]!.seq));
});

test("a ball that arrives goes on top of the feed and into the score", async () => {
  await watching();
  const four = next(4);
  act(() => FakeSocket.last.receive(four));

  const board = screen.getByRole("region", { name: "Scoreboard" });
  expect(board).toHaveTextContent("18/1");
  expect(board).toHaveTextContent("1.2 / 10 ov");
  const rows = within(screen.getByRole("list", { name: "Ball by ball, newest first" })).getAllByRole("listitem");
  expect(rows[0]).toHaveTextContent("1.2");
  expect(within(rows[0]!).getByRole("img", { name: "Four" })).toBeInTheDocument();

  // The same ball again, as after a reconnect, shows once.
  act(() => FakeSocket.last.receive(four));
  expect(screen.getByRole("region", { name: "Scoreboard" })).toHaveTextContent("18/1");
});

test("a page left open keeps only the match being played and the one before it", async () => {
  await watching();
  const first = played[0]!.commentary!;
  const arrive = (innings: number, line: string) =>
    act(() => FakeSocket.last.receive({ type: "ball", ...ball(innings, 1, 1, 1, "none", false, line) }));

  arrive(2, "Australia start the chase.");
  arrive(3, "A new match begins.");
  // The match before the one being played still shows how it went.
  expect(screen.getByText(first)).toBeInTheDocument();

  arrive(5, "And another one.");
  expect(screen.queryByText(first)).not.toBeInTheDocument();
  expect(screen.queryByText("Australia start the chase.")).not.toBeInTheDocument();
  expect(screen.getByText("A new match begins.")).toBeInTheDocument();
  expect(screen.getByText("And another one.")).toBeInTheDocument();
});

const allOut = balls(1, ["W", "W", "W", "W", "W", "W", "W", "W", "W", "W"]);
const indiaSummary = { innings: 1, summary: "India were bowled out for 0.", highlights: ["Ten wickets.", "No runs.", "Over fast."] };

test("an innings summary already written shows under its innings break", async () => {
  fakeApi(list, { status: 200, body: { balls: [...allOut, ...balls(2, [1])] } });
  fakeSummaries([indiaSummary]);
  open();
  const card = await screen.findByRole("region", { name: "India innings summary" });
  expect(card).toHaveTextContent("India were bowled out for 0.");
  expect(within(card).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Ten wickets.", "No runs.", "Over fast."]);
});

test("a new innings summary appears as it arrives", async () => {
  fakeApi(list, { status: 200, body: { balls: [...allOut, ...balls(2, [1])] } });
  open();
  await screen.findByRole("region", { name: "Scoreboard" });
  await acceptSocket();
  expect(screen.queryByRole("region", { name: "India innings summary" })).not.toBeInTheDocument();
  act(() => FakeSocket.last.receive({ type: "summary", matchId: "demo", ...indiaSummary }));
  expect(screen.getByRole("region", { name: "India innings summary" })).toHaveTextContent("India were bowled out for 0.");
});

test("a commentary line replaces the one still coming", async () => {
  await watching();
  act(() => FakeSocket.last.receive({ type: "commentary", matchId: "demo", ballSeq: played[6]!.seq, commentary: "Nudged away for one." }));
  const rows = within(screen.getByRole("list", { name: "Ball by ball, newest first" })).getAllByRole("listitem");
  expect(rows[0]).toHaveTextContent("Nudged away for one.");
  expect(screen.queryByText("Commentary coming…")).not.toBeInTheDocument();
});

test("when the connection drops the scoreboard says it is reconnecting, then live again", async () => {
  await watching();
  const board = screen.getByRole("region", { name: "Scoreboard" });
  expect(within(board).getByRole("status")).toHaveTextContent("Live");

  act(() => FakeSocket.last.drop());
  expect(within(board).getByRole("status")).toHaveTextContent("Reconnecting…");

  await act(() => new Promise((resolve) => setTimeout(resolve, 1050)));
  await acceptSocket();
  expect(within(board).getByRole("status")).toHaveTextContent("Live");
});

test("offline, the match says so and when the last ball shown was bowled; back online, the note goes", async () => {
  // A fixed zone, so the last ball (10:12 UTC) reads as a known time.
  vi.stubEnv("TZ", "Asia/Kolkata");
  const last = { ...played.at(-1)!, createdAt: "2026-12-24T10:12:00.000Z" };
  fakeApi(list, { status: 200, body: { balls: [...played.slice(0, -1), last] } });
  open();
  await screen.findByRole("region", { name: "Scoreboard" });
  expect(screen.queryByText(/offline/)).not.toBeInTheDocument();

  const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  act(() => void window.dispatchEvent(new Event("offline")));
  // A status, so screen readers hear it too.
  expect(await screen.findByText("You're offline · last ball at 15:42")).toHaveAttribute("role", "status");

  onLine.mockReturnValue(true);
  act(() => void window.dispatchEvent(new Event("online")));
  await waitFor(() => expect(screen.queryByText(/offline/)).not.toBeInTheDocument());
});

test("going offline just as the match appears, before the page listens for it, still shows the note", async () => {
  // Online when the page is drawn, offline a moment later, with the event already gone.
  vi.spyOn(navigator, "onLine", "get").mockReturnValueOnce(true).mockReturnValue(false);
  fakeApi(list, { status: 200, body: { balls: played } });
  open();
  expect(await screen.findByText(/^You're offline/)).toBeInTheDocument();
});

test("opened offline, the note shows from the start", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  fakeApi(list, { status: 200, body: { balls: played } });
  open();
  expect(await screen.findByText(/^You're offline · last ball at \d\d:\d\d$/)).toBeInTheDocument();
});

test("scrolled down, new balls wait behind a button that goes back to the top", async () => {
  const ui = await watching();
  const feed = screen.getByRole("main");
  Object.defineProperty(feed, "scrollTop", { value: 300, writable: true });
  fireEvent.scroll(feed);

  act(() => FakeSocket.last.receive(next(1)));
  await ui.click(screen.getByRole("button", { name: "New balls ↑" }));
  expect(feed.scrollTop).toBe(0);
  expect(screen.queryByRole("button", { name: "New balls ↑" })).not.toBeInTheDocument();
});

test("at the top, new balls just appear", async () => {
  await watching();
  act(() => FakeSocket.last.receive(next(1)));
  expect(screen.queryByRole("button", { name: "New balls ↑" })).not.toBeInTheDocument();
});

test("leaving the match closes the connection", async () => {
  await watching();
  const socket = FakeSocket.last;
  expect(socket.closed).toBe(false);
  cleanup(); // Unmounts the screen, as leaving it does.
  expect(socket.closed).toBe(true);
});

/** The quiet live region the Feed reads key moments into, found by what it says. */
const updates = () => document.querySelector(".feed-announcer");

test("on the Feed, screen readers hear a four as it arrives, but not a single", async () => {
  await watching();
  expect(updates()).toHaveAttribute("aria-live", "polite");
  expect(updates()).toHaveTextContent(/^$/); // The balls already shown are not read out.

  act(() => FakeSocket.last.receive(next(4)));
  expect(updates()).toHaveTextContent("Four, 1.2. India 18 for 1.");

  act(() => FakeSocket.last.receive({ type: "ball", ...ball(1, 2, 3, 1, "none", false, null) }));
  expect(updates()).toHaveTextContent("Four, 1.2. India 18 for 1.");
});

test("on another tab, the Feed's updates are not read out", async () => {
  fakeApi(list, { status: 200, body: { balls: played } }, { status: 200, body: { messages: [] } });
  open("/match/demo/chat");
  await screen.findByRole("region", { name: "Scoreboard" });
  await acceptSocket();
  act(() => FakeSocket.last.receive(next(4)));
  expect(updates()).toBeNull();
});

test("each section has a heading, a named main area and a tab title, so screen readers know where they are", async () => {
  fakeApi(list, { status: 200, body: { balls: played } });
  const ui = open();

  expect(await screen.findByRole("heading", { level: 1, name: "India v Australia: Feed" })).toBeInTheDocument();
  expect(screen.getByRole("main", { name: "Feed" })).toBeInTheDocument();
  await waitFor(() => expect(document.title).toBe("Feed · India v Australia · Krikbuzz Live"));

  await ui.click(within(screen.getByRole("navigation", { name: "Match sections" })).getByRole("link", { name: "Leaderboard" }));
  expect(screen.getByRole("heading", { level: 1, name: "India v Australia: Leaderboard" })).toBeInTheDocument();
  expect(screen.getByRole("main", { name: "Leaderboard" })).toBeInTheDocument();
  await waitFor(() => expect(document.title).toBe("Leaderboard · India v Australia · Krikbuzz Live"));
});

test("an unknown match has its own tab title", async () => {
  fakeApi({ status: 200, body: { matches: [] } });
  open("/match/nope");
  await screen.findByRole("heading", { name: "Match not found" });
  await waitFor(() => expect(document.title).toBe("Match not found · Krikbuzz Live"));
});

/** A window this many pixels tall, as far as CSS media queries go. */
function windowHeight(px: number) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(max-height: 640px)" && px <= 640,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

test("on a short screen, Chat and Ask fold the scoreboard to one line, to leave room to type", async () => {
  windowHeight(450);
  fakeApi(list, { status: 200, body: { balls: played } }, { status: 200, body: { messages: [] } });
  const ui = open("/match/demo/chat");
  const board = await screen.findByRole("region", { name: "Scoreboard" });
  expect(board).toHaveTextContent("India 14/1 · 1.1 ov · RR 12.00");
  expect(board).not.toHaveTextContent("This over");

  await ui.click(within(screen.getByRole("navigation", { name: "Match sections" })).getByRole("link", { name: "Feed" }));
  expect(screen.getByRole("region", { name: "Scoreboard" })).toHaveTextContent("This over");
});

test("on a tall screen, Chat keeps the full scoreboard", async () => {
  windowHeight(800);
  fakeApi(list, { status: 200, body: { balls: played } }, { status: 200, body: { messages: [] } });
  open("/match/demo/chat");
  expect(await screen.findByRole("region", { name: "Scoreboard" })).toHaveTextContent("This over");
});

/** Gives the section below the scoreboard a size, as a browser would, then scrolls it. */
function scrollSection(overflowPx: number, scrollTop: number) {
  const section = screen.getByRole("main");
  Object.defineProperty(section, "clientHeight", { value: 300, configurable: true });
  Object.defineProperty(section, "scrollHeight", { value: 300 + overflowPx, configurable: true });
  Object.defineProperty(section, "scrollTop", { value: scrollTop, writable: true, configurable: true });
  // The full scoreboard's height on a phone.
  Object.defineProperty(screen.getByRole("region", { name: "Scoreboard" }), "offsetHeight", { value: 204, configurable: true });
  fireEvent.scroll(section);
}

test("a section only a little taller than the screen keeps the full scoreboard, so scrolling doesn't snap back", async () => {
  await watching();
  // Folding would free 156 px, more than the 100 px there is to scroll, so everything would fit
  // and the browser would jump back to the top, unfolding it again, over and over.
  scrollSection(100, 50);
  expect(screen.getByRole("region", { name: "Scoreboard" })).toHaveTextContent("This over");
});

test("a long section folds the scoreboard once scrolled, and unfolds it back at the top", async () => {
  await watching();
  scrollSection(300, 50);
  expect(screen.getByRole("region", { name: "Scoreboard" })).not.toHaveTextContent("This over");
  scrollSection(300, 0);
  expect(screen.getByRole("region", { name: "Scoreboard" })).toHaveTextContent("This over");
});

/** Records what is animated. jsdom has neither animations nor media queries. */
function watchMotion(reduced = false) {
  const animated: Element[] = [];
  Element.prototype.animate = function (this: Element) {
    animated.push(this);
    return {} as Animation;
  };
  onTestFinished(() => void Reflect.deleteProperty(Element.prototype, "animate"));
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("reduced-motion") && reduced, addEventListener: () => {}, removeEventListener: () => {},
  }));
  return animated;
}

test("the score bumps when it changes, and not on load, on a dot ball or when the scoreboard unfolds", async () => {
  const animated = watchMotion();
  await watching();
  expect(animated).toEqual([]);

  act(() => FakeSocket.last.receive(next(4)));
  expect(animated.map((element) => element.textContent)).toEqual(["18/1"]);

  act(() => FakeSocket.last.receive(next(0)));
  scrollSection(300, 50);
  scrollSection(300, 0);
  expect(animated).toHaveLength(1);
});

test("the score does not bump for a fan who asks for less motion", async () => {
  const animated = watchMotion(true);
  await watching();
  act(() => FakeSocket.last.receive(next(4)));
  expect(screen.getByRole("region", { name: "Scoreboard" })).toHaveTextContent("18/1");
  expect(animated).toEqual([]);
});

test("a four, a six and a wicket are highlighted as they arrive, and other balls are not", async () => {
  await watching();
  const top = () => within(screen.getByRole("list", { name: "Ball by ball, newest first" })).getAllByRole("listitem")[0]!;
  // The four, six and wicket loaded with the page stay still.
  expect(document.querySelectorAll(".feed-moment")).toHaveLength(0);

  for (const [delivery, kind] of [[next(4), "four"], [next(6), "six"], [{ ...next(0), wicket: true }, "wicket"]] as const) {
    act(() => FakeSocket.last.receive(delivery));
    expect(top()).toHaveClass("feed-moment", `feed-moment-${kind}`);
  }
  act(() => FakeSocket.last.receive(next(1)));
  expect(top()).not.toHaveClass("feed-moment");
});
