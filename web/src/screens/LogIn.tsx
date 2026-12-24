import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ApiError } from "../api";
import { safeNext, useAuth } from "../auth";
import { Field } from "../components/Field";
import { FormAlert } from "../components/FormAlert";
import { Logo } from "../components/Logo";
import { useTitle } from "../title";

export function LogIn() {
  useTitle("Log in");
  const { login } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get("next");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!email.trim() || !password) {
      setError("Enter your email and password");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await login({ email: email.trim(), password });
      navigate(safeNext(next), { replace: true });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Something went wrong. Try again.");
      setBusy(false);
    }
  }

  return (
    <main className="auth">
      <Link to="/" className="auth-logo"><Logo /></Link>
      <h1>Welcome back</h1>
      <p className="auth-lead">Log in to predict, chat and ask.</p>
      <FormAlert message={error} />
      <form onSubmit={submit} noValidate>
        <Field label="Email" type="email" autoComplete="email" inputMode="email" value={email}
          onChange={(event) => setEmail(event.target.value)} />
        <Field label="Password" type="password" autoComplete="current-password" value={password}
          onChange={(event) => setPassword(event.target.value)} />
        <button type="submit" className="button-primary" disabled={busy}>
          {busy ? <><span className="spinner" aria-hidden="true" />Logging in…</> : "Log in"}
        </button>
      </form>
      <p className="auth-switch">
        New here? <Link to={next ? `/signup?next=${encodeURIComponent(next)}` : "/signup"}>Sign up</Link>
      </p>
    </main>
  );
}
