import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useParams } from "react-router";
import { expect, test, vi } from "vitest";
import { AuthProvider } from "../src/auth";
import { MatchList } from "../src/screens/MatchList";
import { fakeApi } from "./fake-api";

function MatchStandIn() {
  return <p>Match page {useParams().id}</p>;
}

function open() {
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/" element={<MatchList />} />
          <Route path="/match/:id" element={<MatchStandIn />} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
  return userEvent.setup();
}

const demo = (innings: number, status = "live") => ({
  id: "demo", teamA: "India", teamB: "Australia", status,
  score: { innings, runs: 50, wickets: 4, overs: "7.5", runRate: 6.38 },
});

test("a match card shows the teams, the status and the batting side's score, and opens the match", async () => {
  fakeApi({ status: 200, body: { matches: [demo(2)] } });
  const ui = open();
  const card = await screen.findByRole("link", {
    name: "India v Australia, live. Australia 50 for 4, 7.5 overs, run rate 6.38. Open match",
  });
  expect(card).toHaveTextContent("India v Australia");
  expect(card).toHaveTextContent("Live");
  expect(card).toHaveTextContent("Australia 50/4 (7.5 ov) · RR 6.38");

  await ui.click(card);
  expect(await screen.findByText("Match page demo")).toBeInTheDocument();
});

test("in an odd innings the first team is batting, and other statuses read as such", async () => {
  fakeApi({ status: 200, body: { matches: [{ ...demo(3, "completed"), score: { ...demo(3).score, runRate: 6 } }] } });
  open();
  const card = await screen.findByRole("link", { name: /India v Australia, completed\. India 50 for 4/ });
  expect(card).toHaveTextContent("India 50/4 (7.5 ov) · RR 6.00");
  expect(card).toHaveTextContent("Completed");
});

test("while the matches load, skeletons show and screen readers hear it", () => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  open();
  expect(screen.getByRole("status")).toHaveTextContent("Loading matches");
  expect(screen.queryByRole("link", { name: /Open match/ })).not.toBeInTheDocument();
});

test("no matches shows the empty state", async () => {
  fakeApi({ status: 200, body: { matches: [] } });
  open();
  expect(await screen.findByText("No matches yet")).toBeInTheDocument();
});

test("a failed load says so, and Retry loads again", async () => {
  fakeApi({ status: 500 }, { status: 200, body: { matches: [demo(2)] } });
  const ui = open();
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load matches.");
  await ui.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("link", { name: /India v Australia, live/ })).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("the tab's title says this is the match list", async () => {
  fakeApi({ status: 200, body: { matches: [demo(1)] } });
  open();
  await screen.findByRole("heading", { name: "Matches" });
  await waitFor(() => expect(document.title).toBe("Matches · Krikbuzz Live"));
});
