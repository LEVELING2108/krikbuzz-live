import { Route, Routes } from "react-router";
import { Header } from "./components/Header";
import { LogIn } from "./screens/LogIn";
import { SignUp } from "./screens/SignUp";

/** Stands in for the match list, which comes next. */
function Home() {
  return (
    <>
      <Header />
      <main className="page">
        <h1>Matches</h1>
        <p className="muted">The match list is on its way.</p>
      </main>
    </>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/signup" element={<SignUp />} />
      <Route path="/login" element={<LogIn />} />
      <Route path="*" element={<Home />} />
    </Routes>
  );
}
