import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ApiError } from "../api";
import { safeNext, useAuth } from "../auth";
import { Field } from "../components/Field";
import { FormAlert } from "../components/FormAlert";
import { Logo } from "../components/Logo";
import { useTitle } from "../title";

type Fields = { name: string; email: string; password: string };
type Errors = Partial<Record<keyof Fields, string>>;

// The same rules and words as the server, so most mistakes are caught before sending.
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MESSAGES = {
  name: "Name must be 1 to 80 characters",
  email: "Enter a valid email address",
  password: "Password must be 8 to 200 characters",
} as const;

function check({ name, email, password }: Fields): Errors {
  const errors: Errors = {};
  if (!name.trim() || name.trim().length > 80) errors.name = MESSAGES.name;
  if (!EMAIL.test(email.trim()) || email.trim().length > 254) errors.email = MESSAGES.email;
  if (password.length < 8 || password.length > 200) errors.password = MESSAGES.password;
  return errors;
}

/** Which field a server message is about, so it shows under that field. */
const fieldOf = (message: string) =>
  (Object.keys(MESSAGES) as (keyof Fields)[]).find((field) => MESSAGES[field] === message);

export function SignUp() {
  useTitle("Sign up");
  const { signup } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get("next");
  const [fields, setFields] = useState<Fields>({ name: "", email: "", password: "" });
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (field: keyof Fields) => (event: { target: { value: string } }) =>
    setFields({ ...fields, [field]: event.target.value });

  async function submit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const found = check(fields);
    setErrors(found);
    if (Object.keys(found).length) return;

    setBusy(true);
    try {
      await signup({ name: fields.name.trim(), email: fields.email.trim(), password: fields.password });
      navigate(safeNext(next), { replace: true });
    } catch (error) {
      const message = error instanceof ApiError ? error.message : "Something went wrong. Try again.";
      const field = fieldOf(message);
      if (field) setErrors({ [field]: message });
      else setFormError(message);
      setBusy(false);
    }
  }

  return (
    <main className="auth">
      <Link to="/" className="auth-logo"><Logo /></Link>
      <h1>Create your account</h1>
      <p className="auth-lead">Predict overs, chat with fans and ask the match.</p>
      <FormAlert message={formError} />
      <form onSubmit={submit} noValidate>
        <Field label="Name" autoComplete="name" value={fields.name} onChange={set("name")} error={errors.name} />
        <Field label="Email" type="email" autoComplete="email" inputMode="email" value={fields.email}
          onChange={set("email")} error={errors.email} />
        <Field label="Password" type="password" autoComplete="new-password" value={fields.password}
          onChange={set("password")} error={errors.password} hint="8 or more characters" />
        <button type="submit" className="button-primary" disabled={busy}>
          {busy ? <><span className="spinner" aria-hidden="true" />Creating account…</> : "Create account"}
        </button>
      </form>
      <p className="auth-switch">
        Already have an account? <Link to={next ? `/login?next=${encodeURIComponent(next)}` : "/login"}>Log in</Link>
      </p>
    </main>
  );
}
