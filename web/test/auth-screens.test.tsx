import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, test } from "vitest";
import { AuthProvider } from "../src/auth";
import { LogIn } from "../src/screens/LogIn";
import { SignUp } from "../src/screens/SignUp";
import { fakeApi, user } from "./fake-api";

/** Renders the app's auth pages at a URL, with stand-ins for where they send you. */
function open(url: string) {
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/signup" element={<SignUp />} />
          <Route path="/login" element={<LogIn />} />
          <Route path="/" element={<p>Match list</p>} />
          <Route path="/match/demo/predict" element={<p>Predict page</p>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
  return userEvent.setup();
}

test("sign up shows every field's error under it, without calling the server", async () => {
  const fetch = fakeApi();
  const ui = open("/signup");
  await ui.type(screen.getByLabelText("Email"), "priya@mail");
  await ui.type(screen.getByLabelText("Password"), "short");
  await ui.click(screen.getByRole("button", { name: "Create account" }));

  expect(screen.getByLabelText("Name")).toHaveAccessibleDescription("Name must be 1 to 80 characters");
  expect(screen.getByLabelText("Email")).toHaveAccessibleDescription("Enter a valid email address");
  expect(screen.getByLabelText("Password")).toHaveAccessibleDescription(
    "Password must be 8 to 200 characters 8 or more characters",
  );
  expect(screen.getByLabelText("Email")).toHaveAttribute("aria-invalid", "true");
  expect(fetch).not.toHaveBeenCalled();
});

test("sign up shows the server's refusal above the form", async () => {
  fakeApi({ status: 409, body: { error: "An account with this email already exists" } });
  const ui = open("/signup");
  await ui.type(screen.getByLabelText("Name"), "Priya Sharma");
  await ui.type(screen.getByLabelText("Email"), "priya@example.com");
  await ui.type(screen.getByLabelText("Password"), "long enough");
  await ui.click(screen.getByRole("button", { name: "Create account" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("An account with this email already exists");
});

test("signing up keeps the login and goes back to where the fan came from", async () => {
  const fetch = fakeApi({ status: 201, body: { token: "t0k3n", user } });
  const ui = open("/signup?next=/match/demo/predict");
  await ui.type(screen.getByLabelText("Name"), "Priya Sharma");
  await ui.type(screen.getByLabelText("Email"), "priya@example.com");
  await ui.type(screen.getByLabelText("Password"), "long enough");
  await ui.click(screen.getByRole("button", { name: "Create account" }));

  expect(await screen.findByText("Predict page")).toBeInTheDocument();
  expect(JSON.parse(String(fetch.mock.calls[0]![1]!.body))).toEqual({
    name: "Priya Sharma", email: "priya@example.com", password: "long enough",
  });
  expect(JSON.parse(localStorage.getItem("krikbuzz-auth")!)).toEqual({ token: "t0k3n", user });
});

test("the eye button shows and hides the password", async () => {
  const ui = open("/signup");
  const password = screen.getByLabelText("Password");
  expect(password).toHaveAttribute("type", "password");
  await ui.click(screen.getByRole("button", { name: "Show password" }));
  expect(password).toHaveAttribute("type", "text");
  await ui.click(screen.getByRole("button", { name: "Hide password" }));
  expect(password).toHaveAttribute("type", "password");
});

test("log in asks for both fields before calling the server", async () => {
  const fetch = fakeApi();
  const ui = open("/login");
  await ui.click(screen.getByRole("button", { name: "Log in" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Enter your email and password");
  expect(fetch).not.toHaveBeenCalled();
});

test("a wrong password shows the server's message", async () => {
  fakeApi({ status: 401, body: { error: "Wrong email or password" } });
  const ui = open("/login");
  await ui.type(screen.getByLabelText("Email"), "priya@example.com");
  await ui.type(screen.getByLabelText("Password"), "not it at all");
  await ui.click(screen.getByRole("button", { name: "Log in" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Wrong email or password");
});

test.each([
  ["/login?next=/match/demo/predict", "Predict page"],
  ["/login", "Match list"],
  ["/login?next=//evil.example/steal", "Match list"],
  ["/login?next=https://evil.example", "Match list"],
])("logging in at %s goes to %s", async (url, page) => {
  fakeApi({ status: 200, body: { token: "t0k3n", user } });
  const ui = open(url);
  await ui.type(screen.getByLabelText("Email"), "priya@example.com");
  await ui.type(screen.getByLabelText("Password"), "long enough");
  await ui.click(screen.getByRole("button", { name: "Log in" }));
  expect(await screen.findByText(page)).toBeInTheDocument();
});

test("the tab's title says which page this is", () => {
  open("/login");
  expect(document.title).toBe("Log in · Krikbuzz Live");
});

test("the sign up page has its own title", () => {
  open("/signup");
  expect(document.title).toBe("Sign up · Krikbuzz Live");
});
