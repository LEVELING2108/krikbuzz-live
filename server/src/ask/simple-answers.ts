import type { InningsFacts, MatchFacts } from "./facts.js";

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** Whether a question has a name as a word: "Rao" in "is Rao out?", but not in "programme". */
const mentions = (question: string, name: string) => new RegExp(`\\b${name}\\b`, "i").test(question);

// Questions about anything but the match being played now.
const ELSEWHERE = /\b(ipl|world cup|history|career|ever|all[- ]time|average|last match|previous match|next match|yesterday|tomorrow|man of the match|player of the match)\b/i;

/** Whether a question names someone or something the match doesn't have, such as "Virat Kohli" or "kohli's". */
function namesAStranger(question: string, facts: MatchFacts) {
  const known = [...facts.teams, ...facts.innings.flatMap((i) => [...i.batters, ...i.bowlers].map((player) => player.name))]
    .flatMap((name) => name.toLowerCase().split(" "));
  const words = question.split(/\s+/).map((word) => word.replace(/[^\p{L}'’]/gu, ""));
  return words.some((word, i) => {
    const bare = word.replace(/['’]s?$/, "");
    if (!bare || known.includes(bare.toLowerCase())) return false;
    if (/^(what|who|how|it|that|there|here|let|match|innings|team)$/i.test(bare)) return false;
    // A capital inside the question marks a name; the first word always has one.
    return /['’]s$/.test(word) || (i > 0 && /^\p{Lu}\p{Ll}/u.test(bare));
  });
}

function playerAnswer(question: string, facts: MatchFacts): string | null {
  const names = new Set(facts.innings.flatMap((i) => [...i.batters, ...i.bowlers].map((player) => player.name)));
  // A short first name can be a plain word, as in "the max score", so it doesn't count alone.
  const asked = [...names].filter((name) =>
    name.split(" ").some((part, i, parts) => (i === parts.length - 1 || part.length > 3) && mentions(question, part)));
  if (asked.length !== 1) return null;
  const name = asked[0]!;
  const lines = facts.innings.flatMap((innings) => {
    const bat = innings.batters.find((batter) => batter.name === name);
    const bowl = innings.bowlers.find((bowler) => bowler.name === name);
    return [
      bat && `${name} ${bat.out ? "is out for" : "has"} ${count(bat.runs, "run")} off ${count(bat.balls, "ball")}, ` +
        `with ${count(bat.fours, "four")} and ${count(bat.sixes, "six", "sixes")}.`,
      bowl && `${name} has taken ${count(bowl.wickets, "wicket")} for ${count(bowl.runs, "run")} in ${bowl.overs} overs.`,
    ].filter((line) => line !== undefined);
  });
  return lines.join(" ");
}

function chaseAnswer(facts: MatchFacts): string {
  const { chase } = facts;
  if (!chase) return `${facts.innings[0]!.battingTeam} are batting first, so there is no target yet.`;
  if (chase.runsNeeded === 0) return `${chase.battingTeam} won: they passed the target of ${chase.target}.`;
  if (chase.ballsLeft === 0 || facts.innings[1]!.wickets === 10) return `${chase.battingTeam} did not reach the target of ${chase.target}.`;
  return `${chase.battingTeam} need ${count(chase.runsNeeded, "run")} off ${count(chase.ballsLeft, "ball")} to win, chasing ${chase.target}.`;
}

// A question about the target, in its usual wordings. "I need to know the score" is not one.
const ABOUT_TARGET = /\b(target|chas(e|es|ed|ing)|required (run[- ]?)?rate)\b|\bruns?\b.*\bneed(s|ed)?\b|\bneed(s|ed)?\b.*\bto win\b/i;

/**
 * The answer to a question about the target while there is none, otherwise null. The AI doesn't get
 * these: it took the score for the target, and the number check can't see that, as the score is a
 * real number.
 */
export function noTargetYet(facts: MatchFacts, question: string): string | null {
  if (facts.chase || ELSEWHERE.test(question) || !ABOUT_TARGET.test(question)) return null;
  return chaseAnswer(facts);
}

/** The answer about who leads a list: the best of one innings, or of the whole match. */
function topScorer(innings: InningsFacts[], where: string): string {
  const batters = innings.flatMap((i) => i.batters);
  const most = Math.max(...batters.map((batter) => batter.runs));
  if (most === 0) return "No batter has scored yet.";
  const names = batters.filter((batter) => batter.runs === most).map((batter) => batter.name);
  return names.length === 1
    ? `${names[0]} is the top scorer ${where} with ${count(most, "run")}.`
    : `${list(names)} are the top scorers ${where} with ${count(most, "run")} each.`;
}

function bestBowler(innings: InningsFacts[], where: string): string {
  const best = innings.flatMap((i) => i.bowlers).sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0]!;
  if (best.wickets === 0) return "No bowler has taken a wicket yet.";
  return `${best.name} is the best bowler ${where} with ${count(best.wickets, "wicket")} for ${count(best.runs, "run")}.`;
}

/**
 * An answer to a common question, worked out in code for when no AI answers. Null when it can't be
 * sure what is asked: no answer is better than a true fact about something else.
 */
export function simpleAnswer(facts: MatchFacts, question: string): string | null {
  const latest = facts.innings.at(-1);
  if (!latest || ELSEWHERE.test(question) || namesAStranger(question, facts)) return null;
  const has = (words: RegExp) => words.test(question);

  const player = playerAnswer(question, facts);
  if (player) return player;

  // One innings when the question names it or its team; otherwise the one being played.
  const team = facts.teams.find((name) => mentions(question, name));
  const named = facts.innings.find((i) => (team ? i.battingTeam === team : mentions(question, i.name)));

  if (has(/\b(top|highest|leading|best)[- ]*(scorers?|run|batter|batsman)|\bmost runs\b|\bscored (the )?most\b/i)) {
    if (team && !named) return `${team} have not batted yet.`;
    return named ? topScorer([named], `for ${named.battingTeam}`) : topScorer(facts.innings, "of this match");
  }
  if (has(/\bmost wickets\b|\b(top|best|leading|highest)[- ]*(bowlers?|wicket)/i)) {
    // "India's best bowler" bowled in the other side's innings.
    const bowled = team ? facts.innings.find((i) => i.bowlingTeam === team) : named;
    if (team && !bowled) return `${team} have not bowled yet.`;
    return bowled ? bestBowler([bowled], `for ${bowled.bowlingTeam}`) : bestBowler(facts.innings, "of this match");
  }
  if (has(/\b(target|needs?|needed|required?|chas(e|ing)|wins?|won|winning|winner)\b/i)) return chaseAnswer(facts);

  if (team && !named) return `${team} have not batted yet.`;
  const innings = named ?? latest;
  const { battingTeam } = innings;
  if (has(/\b(six|sixes)\b/i)) return `${battingTeam} have hit ${count(innings.sixes, "six", "sixes")}.`;
  if (has(/\bfours?\b/i)) return `${battingTeam} have hit ${count(innings.fours, "four")}.`;
  if (has(/\bextras?\b/i)) return `${battingTeam} have ${count(innings.extras, "extra")}.`;
  if (has(/\bwickets?\b/i)) return `${battingTeam} have lost ${count(innings.wickets, "wicket")}.`;
  if (has(/\brun[- ]?rate\b/i)) return `${battingTeam}'s run rate is ${innings.runRate}.`;
  if (has(/\bovers?\b/i)) return `${innings.overs} overs have been bowled in ${innings === latest ? "this" : "that"} innings.`;
  if (has(/\b(score|scored|runs|total)\b/i)) {
    return `${battingTeam} ${innings === latest ? "are" : "made"} ${innings.runs} for ${innings.wickets} in ${innings.overs} overs.`;
  }
  return null;
}
