import { act, fireEvent, render, screen, within } from "@testing-library/react";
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
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const say = (id: number, userId: number, name: string, text: string, minutes = 0) =>
  ({ id, userId, name, text, createdAt: minutesAgo(minutes) });
const history = [
  say(1, 3, "Rahul K", "Need a wicket here", 3),
  say(2, 7, "Priya Sharma", "Gill is on fire today", 2),
];

function as(role: "fan" | null) {
  if (role) localStorage.setItem("krikbuzz-auth", JSON.stringify({ token: "t", user }));
}

/** Opens the Chat tab; the third reply answers GET /chat. */
async function open(...more: { status: number; body?: unknown; headers?: Record<string, string> }[]) {
  const fetch = fakeApi(list, { status: 200, body: { balls: balls(1, [1]) } }, ...more);
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={["/match/demo/chat"]}>
        <Routes><Route path="/match/:id/*" element={<MatchScreen />} /></Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
  await screen.findByRole("region", { name: "Scoreboard" });
  await acceptSocket();
  return { fetch, ui: userEvent.setup() };
}

const bubbles = async () => within(await screen.findByRole("list", { name: "Fan chat" })).getAllByRole("listitem");

test("the chat shows the latest messages, oldest first, with yours on the right", async () => {
  as("fan"); // Priya Sharma, user 7.
  const { fetch } = await open({ status: 200, body: { messages: history } });
  const [rahul, mine] = await bubbles();
  expect(fetch.mock.calls[2]![0]).toBe("/api/matches/demo/chat");
  expect(rahul).toHaveTextContent("Rahul K · 3m ago");
  expect(rahul).toHaveTextContent("Need a wicket here");
  expect(mine).toHaveTextContent("You · 2m ago");
  expect(mine).toHaveClass("chat-mine");
  expect(rahul).not.toHaveClass("chat-mine");
});

test("messages from other fans arrive live, and one already shown appears once", async () => {
  as("fan");
  await open({ status: 200, body: { messages: history } });
  await bubbles();
  const six = say(3, 4, "Meera Iyer", "That six over long-on was huge");
  act(() => FakeSocket.last.receive({ type: "chat", matchId: "demo", message: six }));
  act(() => FakeSocket.last.receive({ type: "chat", matchId: "demo", message: six }));
  const all = await bubbles();
  expect(all).toHaveLength(3);
  expect(all[2]).toHaveTextContent("Meera Iyer · just now");
});

test("a fan's message is posted, then shows as sent", async () => {
  as("fan");
  const { fetch, ui } = await open({ status: 200, body: { messages: history } },
    { status: 201, body: { message: say(3, 7, "Priya Sharma", "Come on India") } });
  const box = await screen.findByRole("textbox", { name: "Message" });
  await ui.type(box, "  Come on India ");
  expect(screen.getByText("16/280")).toBeInTheDocument();
  await ui.click(screen.getByRole("button", { name: "Send" }));

  const [url, init] = fetch.mock.calls[3]!;
  expect(url).toBe("/api/matches/demo/chat");
  expect(JSON.parse(String(init?.body))).toEqual({ text: "Come on India" });
  const last = (await bubbles()).at(-1)!;
  expect(last).toHaveTextContent("Come on India");
  expect(await within(last).findByText("Sent")).toBeInTheDocument();
  expect(box).toHaveValue("");

  // The server's broadcast of the same message doesn't add it twice.
  act(() => FakeSocket.last.receive({ type: "chat", matchId: "demo", message: say(3, 7, "Priya Sharma", "Come on India") }));
  expect(await bubbles()).toHaveLength(3);
});

test("a blank message isn't sent", async () => {
  as("fan");
  const { fetch, ui } = await open({ status: 200, body: { messages: [] } });
  await ui.type(await screen.findByRole("textbox", { name: "Message" }), "   ");
  await ui.click(screen.getByRole("button", { name: "Send" }));
  expect(fetch).toHaveBeenCalledTimes(3);
});

test("a message the moderator blocks says Not sent, and the text goes back in the box", async () => {
  as("fan");
  const { ui } = await open({ status: 200, body: { messages: [] } },
    { status: 422, body: { error: "This message breaks the chat rules" } });
  const box = await screen.findByRole("textbox", { name: "Message" });
  await ui.type(box, "something rude");
  await ui.click(screen.getByRole("button", { name: "Send" }));
  const failed = (await bubbles()).at(-1)!;
  expect(await within(failed).findByText("Not sent.")).toBeInTheDocument();
  expect(failed).toHaveTextContent("This message breaks the chat rules");
  expect(box).toHaveValue("something rude");
});

test("sending too fast says to slow down, with the seconds to wait", async () => {
  as("fan");
  const { ui } = await open({ status: 200, body: { messages: [] } },
    { status: 429, body: { error: "Slow down: at most 5 messages every 10 seconds" }, headers: { "Retry-After": "6" } });
  const box = await screen.findByRole("textbox", { name: "Message" });
  await ui.type(box, "again");
  await ui.click(screen.getByRole("button", { name: "Send" }));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Slow down: at most 5 messages every 10 seconds");
  expect(alert).toHaveTextContent("6s");
  expect(box).toHaveValue("again");
  expect(within(screen.getByRole("list", { name: "Fan chat" })).queryAllByRole("listitem")).toHaveLength(0);
});

test("scrolled up, new messages wait behind a button that goes to the bottom", async () => {
  as("fan");
  const { ui } = await open({ status: 200, body: { messages: history } });
  await bubbles();
  const scroller = document.querySelector(".chat-scroll") as HTMLElement;
  Object.defineProperty(scroller, "scrollHeight", { value: 1000, configurable: true });
  Object.defineProperty(scroller, "clientHeight", { value: 300, configurable: true });
  Object.defineProperty(scroller, "scrollTop", { value: 100, writable: true, configurable: true });
  fireEvent.scroll(scroller);

  act(() => FakeSocket.last.receive({ type: "chat", matchId: "demo", message: say(3, 4, "Meera Iyer", "Wow") }));
  act(() => FakeSocket.last.receive({ type: "chat", matchId: "demo", message: say(4, 5, "Kabir", "Yes!") }));
  await ui.click(screen.getByRole("button", { name: "2 new messages" }));
  expect(scroller.scrollTop).toBe(1000);
  expect(screen.queryByRole("button", { name: /new message/ })).not.toBeInTheDocument();
});

test("logged out, the chat is readable and offers to log in", async () => {
  as(null);
  await open({ status: 200, body: { messages: history } });
  expect(await bubbles()).toHaveLength(2);
  expect(screen.getByRole("link", { name: "Log in to chat" })).toHaveAttribute("href", "/login?next=%2Fmatch%2Fdemo%2Fchat");
  expect(screen.queryByRole("textbox", { name: "Message" })).not.toBeInTheDocument();
});

test("with no messages yet it invites the first one", async () => {
  as("fan");
  await open({ status: 200, body: { messages: [] } });
  expect(await screen.findByText("No messages yet. Start the chat.")).toBeInTheDocument();
  // The live region is already there, empty, so screen readers read out the first message.
  // The scrolling area has a short name: browsers make it a keyboard stop, and it would read out every message.
  expect(screen.getByRole("region", { name: "Chat messages" })).toBeInTheDocument();
  expect(screen.getByRole("list", { name: "Fan chat" })).toHaveAttribute("aria-live", "polite");
});

test("if the chat can't load it says so, and Retry tries again", async () => {
  as("fan");
  const { ui } = await open({ status: 500 }, { status: 200, body: { messages: history } });
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the chat.");
  await ui.click(screen.getByRole("button", { name: "Retry" }));
  expect(await bubbles()).toHaveLength(2);
});
