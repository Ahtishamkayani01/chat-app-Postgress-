import { Server } from "socket.io";
// The one socket.io server, saved at startup so REST controllers can emit too
let io: Server | null = null;

// Anything that has a type + members list (the raw Prisma room fits this)
type RoomTarget = {
  type: string;
  members: { userId: string }[];
};

// Send an event to everyone who belongs to the room, on all their tabs
export function emitToRoom(
  io: Server,
  room: RoomTarget,
  event: string,
  data: unknown,
) {
  if (room.type === "global") {
    io.emit(event, data); // global room = every connected user
    return;
  }
  const channels = room.members.map((m) => `user:${m.userId}`);
  io.to(channels).emit(event, data);
}

export function setIO(server: Server) {
  io = server;
}

// Send an event to specific users (all their tabs) by user id
export function emitToUsers(userIds: string[], event: string, data: unknown) {
  if (!io || userIds.length === 0) return; // no socket server (e.g. on Vercel)
  io.to(userIds.map((id) => `user:${id}`)).emit(event, data);
}
