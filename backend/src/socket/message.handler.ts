import { Server, Socket } from "socket.io";
import {
  deleteForEveryone,
  deleteForMe,
  editMessage,
  getContactIds,
  markAllDelivered,
  markRoomDelivered,
  markRoomRead,
  sendMessage,
} from "../services/message.service";
import { getRoomForMember } from "../services/room.service";
import { emitToRoom } from "./emit";

// Called once per connection: attaches all message events to this socket
export function registerMessageHandlers(io: Server, socket: Socket) {
  const userId = socket.data.userId as string; // set by socketAuth
  announceDelivered(io, userId);
  // Client: socket.emit("message:send", { roomId, text }, (res) => ...)
  socket.on("message:send", async (data, ack) => {
    try {
      const message = await sendMessage(
        data?.roomId,
        userId,
        data?.text,
        data?.attachment,
      );
      const room = await getRoomForMember(message.roomId, userId);

      emitToRoom(io, room, "message:new", message);
      if (typeof ack === "function") ack({ ok: true, message }); // reply to sender
    } catch (err) {
      if (typeof ack === "function")
        ack({ ok: false, error: (err as Error).message });
    }
  });

  // Client: socket.emit("message:edit", { messageId, text }, (res) => ...)
  socket.on("message:edit", async (data, ack) => {
    try {
      const message = await editMessage(data?.messageId, userId, data?.text);
      const room = await getRoomForMember(message.roomId, userId);

      emitToRoom(io, room, "message:updated", message);
      if (typeof ack === "function") ack({ ok: true, message });
    } catch (err) {
      if (typeof ack === "function")
        ack({ ok: false, error: (err as Error).message });
    }
  });

  // Client: socket.emit("message:delete", { messageId }, (res) => ...)
  socket.on("message:delete", async (data, ack) => {
    try {
      const message = await deleteForEveryone(data?.messageId, userId);
      const room = await getRoomForMember(message.roomId, userId);

      emitToRoom(io, room, "message:updated", message); // shows as "deleted" everywhere
      if (typeof ack === "function") ack({ ok: true, message });
    } catch (err) {
      if (typeof ack === "function")
        ack({ ok: false, error: (err as Error).message });
    }
  });

  // Client: socket.emit("message:hide", { messageId }, (res) => ...)
  socket.on("message:hide", async (data, ack) => {
    try {
      const result = await deleteForMe(data?.messageId, userId); // { messageId }

      io.to(`user:${userId}`).emit("message:hidden", result); // ONLY my own tabs
      if (typeof ack === "function") ack({ ok: true, ...result });
    } catch (err) {
      if (typeof ack === "function")
        ack({ ok: false, error: (err as Error).message });
    }
  });

  // Client: socket.emit("room:read", { roomId }, (res) => ...)
  socket.on("room:read", async (data, ack) => {
    try {
      const result = await markRoomRead(data?.roomId, userId); // { roomId, lastReadAt }

      if (result.lastReadAt) {
        // not global → tell members who read and when
        const room = await getRoomForMember(result.roomId, userId);
        emitToRoom(io, room, "room:read", { ...result, userId });
      }
      if (typeof ack === "function") ack({ ok: true, ...result });
    } catch (err) {
      if (typeof ack === "function")
        ack({ ok: false, error: (err as Error).message });
    }
  });

  // Client: on every message:new → socket.emit("room:delivered", { roomId })
  socket.on("room:delivered", async (data, ack) => {
    try {
      const result = await markRoomDelivered(data?.roomId, userId);

      if (result.deliveredAt) {
        const room = await getRoomForMember(result.roomId, userId);
        emitToRoom(io, room, "room:delivered", { ...result, userId });
      }
      if (typeof ack === "function") ack({ ok: true, ...result });
    } catch (err) {
      if (typeof ack === "function")
        ack({ ok: false, error: (err as Error).message });
    }
  });
}
async function announceDelivered(io: Server, userId: string) {
  try {
    const { deliveredAt } = await markAllDelivered(userId);
    const contacts = await getContactIds(userId);
    if (contacts.length === 0) return;

    io.to(contacts.map((id) => `user:${id}`)).emit("user:delivered", {
      userId,
      deliveredAt,
    });
  } catch (err) {
    console.error("announceDelivered failed:", err);
  }
}
