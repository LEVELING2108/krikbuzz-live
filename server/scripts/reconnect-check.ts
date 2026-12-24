/**
 * The brief's M3: a reconnecting client sends its last seq and gets every missed ball, in order,
 * before live ones. `lastSeq` is the last ball the fan had, `missedUpTo` the newest ball stored
 * while it was away, and `received` every ball seq it got after reconnecting, in arrival order.
 */
export function checkReconnect({ lastSeq, missedUpTo, received }: {
  lastSeq: number;
  missedUpTo: number;
  received: number[];
}): { missed: number; passed: boolean } {
  const missed = missedUpTo - lastSeq;
  // Exactly lastSeq + 1, lastSeq + 2, ... with nothing skipped, repeated or out of order, so the
  // missed balls come first, and at least one live ball after them.
  const inOrder = received.every((seq, i) => seq === lastSeq + 1 + i);
  return { missed, passed: inOrder && received.length > missed };
}
