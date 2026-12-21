import type { Ball } from "../matches/balls.js";

export const OVERS_PER_INNINGS = 20;
export const WICKETS_PER_INNINGS = 10;
const BALLS_PER_OVER = 6;

type Delivery = Pick<Ball, "runs" | "extraType" | "wicket">;
export type SimulatedBall = Delivery &
  Pick<Ball, "innings" | "over" | "ball" | "batter" | "bowler">;

/** Where an innings stands. Batters are positions in the batting order. */
export interface InningsState {
  innings: number;
  legalBalls: number;
  wickets: number;
  striker: number;
  nonStriker: number;
}

// Invented players, in batting order. The last five bowl.
const TEAMS = [
  ["Aarav Mehta", "Rohan Desai", "Kabir Nair", "Vihaan Rao", "Dev Malhotra", "Ishaan Pillai",
   "Arjun Bhatt", "Nikhil Sethi", "Yash Kulkarni", "Karan Gill", "Manav Joshi"],
  ["Jack Hollis", "Tom Brennan", "Liam Archer", "Noah Whitlock", "Ethan Marsden", "Cooper Hale",
   "Max Thornton", "Riley Dunn", "Oscar Finch", "Hugo Lane", "Zac Merrick"],
] as const;

// [weight out of 100, runs added to the total, extra type, wicket]
const OUTCOMES: [number, number, Ball["extraType"], boolean][] = [
  [33, 0, "none", false],
  [33, 1, "none", false],
  [7, 2, "none", false],
  [1, 3, "none", false],
  [11, 4, "none", false],
  [5, 6, "none", false],
  [5, 0, "none", true],
  [2.5, 1, "wide", false],
  [0.3, 5, "wide", false],
  [0.5, 1, "no-ball", false],
  [0.2, 5, "no-ball", false],
  [0.5, 1, "bye", false],
  [1, 1, "leg-bye", false],
];

export function startInnings(innings: number): InningsState {
  return { innings, legalBalls: 0, wickets: 0, striker: 0, nonStriker: 1 };
}

const isLegal = (delivery: Delivery) =>
  delivery.extraType !== "wide" && delivery.extraType !== "no-ball";

/** Bowls the next ball. `random` returns a number from 0 up to 1, like Math.random. */
export function bowl(state: InningsState, random: () => number): SimulatedBall {
  // Innings keep counting up across matches: odd ones are India's, even ones Australia's.
  const batting = (state.innings - 1) % 2;
  const overIndex = Math.floor(state.legalBalls / BALLS_PER_OVER);
  const [, runs, extraType, wicket] = pickOutcome(random());
  return {
    innings: state.innings,
    over: overIndex + 1,
    // A wide or no-ball keeps the number of the legal ball still to be bowled.
    ball: (state.legalBalls % BALLS_PER_OVER) + 1,
    batter: TEAMS[batting]![state.striker]!,
    bowler: TEAMS[1 - batting]![6 + (overIndex % 5)]!,
    runs,
    extraType,
    wicket,
  };
}

function pickOutcome(roll: number) {
  let left = roll * 100;
  for (const outcome of OUTCOMES) {
    left -= outcome[0];
    if (left < 0) return outcome;
  }
  return OUTCOMES[0]!;
}

/** The state after a ball. Starts the next innings when this one is over. */
export function advance(state: InningsState, delivery: Delivery): InningsState {
  const next = { ...state };
  const legal = isLegal(delivery);

  if (delivery.wicket) {
    next.wickets += 1;
    next.striker = next.wickets + 1;
  }
  if (legal) next.legalBalls += 1;
  if (
    next.wickets === WICKETS_PER_INNINGS ||
    next.legalBalls === OVERS_PER_INNINGS * BALLS_PER_OVER
  ) {
    return startInnings(state.innings + 1);
  }

  // The one-run penalty for a wide or no-ball is not run by the batters.
  const ran = legal ? delivery.runs : delivery.runs - 1;
  const overEnded = legal && next.legalBalls % BALLS_PER_OVER === 0;
  if ((ran % 2 === 1) !== overEnded) {
    [next.striker, next.nonStriker] = [next.nonStriker, next.striker];
  }
  return next;
}
