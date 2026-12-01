import { io } from "socket.io-client";

// Run: npx tsx --env-file=scripts/<user>.env scripts/test-socket.ts
// TOKEN = who I am, ROOM = (optional) room to send a message to
const socket = io("http://localhost:5000", {
  auth: { token: process.env.TOKEN },
});
// My user id = "sub" inside the JWT (middle part is base64 JSON)
const myId = JSON.parse(
  Buffer.from(String(process.env.TOKEN).split(".")[1], "base64url").toString(),
).sub;
socket.on("connect", () => {
  console.log("✅ connected, my socket id:", socket.id);

  // Only send if ROOM was given; otherwise just listen
  if (process.env.ROOM) {
    socket.emit(
      "message:send",
      { roomId: process.env.ROOM, text: "hello from socket 👋" },
      (res: any) => {
        console.log("📨 ack:", res.ok, res.message?.id ?? res.error);

        // If EDIT is set, edit the message we just sent
        if (res.ok && process.env.EDIT) {
          socket.emit(
            "message:edit",
            { messageId: res.message.id, text: "edited ✏️" },
            (r: any) => console.log("✏️ edit ack:", r.ok, r.error ?? ""),
          );
        }
        if (res.ok && process.env.DEL) {
          socket.emit(
            "message:delete",
            { messageId: res.message.id },
            (r: any) => console.log("🗑️ delete ack:", r.ok, r.error ?? ""),
          );
        }
        // If HIDE is set, delete the message just for me
        if (res.ok && process.env.HIDE) {
          socket.emit("message:hide", { messageId: res.message.id }, (r: any) =>
            console.log("🙈 hide ack:", r.ok, r.error ?? ""),
          );
        }
      },
    );
  }
  // If READ=<roomId> is set, mark that room as read
  if (process.env.READ) {
    socket.emit("room:read", { roomId: process.env.READ }, (r: any) =>
      console.log("👀 read ack:", r.ok, r.lastReadAt ?? r.error),
    );
  }

  // Stay 15s so we can run a second terminal
  setTimeout(() => {
    socket.disconnect();
    console.log("👋 disconnected myself");
  }, 15000);
});

socket.on("connect_error", (err) => {
  console.log("❌ connect error:", err.message);
});

// Live messages pushed by the server.
// For OTHER people's messages, tell the server "my device got it" (✓✓)
socket.on("message:new", (msg) => {
  console.log("🔔 message:new from", msg.sender?.username, ":", msg.text);
  if (msg.sender?.id !== myId) {
    socket.emit("room:delivered", { roomId: msg.roomId });
  }
});

socket.on("message:updated", (msg) => {
  console.log(
    "✏️ message:updated:",
    msg.id,
    "→",
    msg.text,
    "| editedAt:",
    msg.editedAt,
  );
});
socket.on("message:hidden", (data) => {
  console.log("🙈 message:hidden:", data.messageId);
});
socket.on("room:read", (data) => {
  console.log(
    "👀 room:read:",
    data.userId,
    "read",
    data.roomId,
    "at",
    data.lastReadAt,
  );
});
socket.on("user:delivered", (data) => {
  console.log("✓✓ user:delivered:", data.userId, "at", data.deliveredAt);
});
socket.on("room:delivered", (data) => {
  console.log("✓✓ room:delivered:", data.userId, "in", data.roomId);
});
socket.on("room:new", (room) => {
  console.log(
    "🆕 room:new:",
    room.type,
    room.name,
    "members:",
    room.members.map((m: any) => m.username),
  );
});
socket.on("room:updated", (room) => {
  console.log(
    "♻️ room:updated:",
    room.name,
    "members:",
    room.members.map((m: any) => m.username),
  );
});
