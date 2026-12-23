import { ErrorIcon } from "./Field";

/** A message above a form that screen readers announce as soon as it appears. */
export function FormAlert({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="form-alert">
      <ErrorIcon />
      {message}
    </p>
  );
}
