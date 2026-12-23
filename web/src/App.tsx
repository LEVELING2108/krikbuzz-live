import { Link, Route, Routes, useParams } from "react-router";
import { Header } from "./components/Header";
import { LogIn } from "./screens/LogIn";
import { MatchList } from "./screens/MatchList";
import { SignUp } from "./screens/SignUp";

/** Stands in for the match screen, which comes next. */
function MatchStandIn() {
  const { id } = useParams();
  return (
    <>
      <Header />
      <main className="page">
        <h1>Match {id}</h1>
        <p className="muted">The match screen is on its way. <Link to="/">Back to matches</Link></p>
      </main>
    </>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/" element={<MatchList />} />
      <Route path="/signup" element={<SignUp />} />
      <Route path="/login" element={<LogIn />} />
      <Route path="/match/:id/*" element={<MatchStandIn />} />
      <Route path="*" element={<MatchList />} />
    </Routes>
  );
}
