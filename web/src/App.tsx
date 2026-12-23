import { Route, Routes } from "react-router";
import { LogIn } from "./screens/LogIn";
import { MatchScreen } from "./screens/MatchScreen";
import { MatchList } from "./screens/MatchList";
import { SignUp } from "./screens/SignUp";

export function App() {
  return (
    <Routes>
      <Route path="/" element={<MatchList />} />
      <Route path="/signup" element={<SignUp />} />
      <Route path="/login" element={<LogIn />} />
      <Route path="/match/:id/*" element={<MatchScreen />} />
      <Route path="*" element={<MatchList />} />
    </Routes>
  );
}
