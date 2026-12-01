import Jwt from "jsonwebtoken";

const SECRET = process.env.JWT_SECRET as string;

export type AuthUser = { id: string; username: string };

export function signToken(user: AuthUser) {
  return Jwt.sign({ username: user.username }, SECRET, {
    subject: user.id,
    expiresIn: "7d",
  });
}

export function verifyToken(token: string): AuthUser {
  const payload = Jwt.verify(token, SECRET) as Jwt.JwtPayload;
  if (!payload.sub) throw new Error("Old token, please log in again");
  return { id: payload.sub, username: payload.username };
}

