import { Socket } from "socket.io";
import { verifyToken } from "../utils/token";

export function socketAuth(socket: Socket, next: (err?: Error) => void) {
  const token = socket.handshake.auth?.token;
  if (!token) return next(new Error("Not logged in"));

  try {
    const user = verifyToken(token);
    socket.data.userId = user.id;
    socket.data.username = user.username;
    next();
  } catch {
    next(new Error("Invalid or expired token"));
  }
}
