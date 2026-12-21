import jwt from "jsonwebtoken";

const ALGORITHM = "HS256";

export function createToken(userId: number, secret: string): string {
  return jwt.sign({}, secret, { algorithm: ALGORITHM, subject: String(userId), expiresIn: "7d" });
}

/** Returns the user id, or null if the token is invalid or expired. */
export function readToken(token: string, secret: string): number | null {
  try {
    const { sub } = jwt.verify(token, secret, { algorithms: [ALGORITHM] });
    const userId = Number(sub);
    return Number.isInteger(userId) ? userId : null;
  } catch {
    return null;
  }
}
