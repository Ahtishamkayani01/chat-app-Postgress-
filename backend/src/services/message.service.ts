import { prisma } from "../config/db";
import { getRoomForMember } from "./room.service";
import { messageInclude, toMessageDto, MessageDto } from "../utils/dto";
import { isUuid } from "../utils/uuid";
import { AttachmentKind } from "../generated/prisma/client"; // the enum (a real value, so no "type")
import type { AttachmentDto } from "../utils/dto";
import { deleteAttachmentFile } from "./upload.service";
const MAX_TEXT = 1000; // same as text VarChar(1000) in schema.prisma
const PAGE_SIZE = 30; // default messages per page
const MAX_PAGE_SIZE = 100; // nobody can ask for more than this
export type MessagePage = { messages: MessageDto[]; hasMore: boolean };

// ?limit=50 -> 50, missing/bad -> 30, 500 -> 100
function pageSizeOf(limit: unknown): number {
  const n = Number(limit);
  if (!Number.isInteger(n) || n < 1) return PAGE_SIZE;
  return Math.min(n, MAX_PAGE_SIZE);
}

// Same text rules for send + edit. allowEmpty = true when there is an attachment.
function cleanText(text: unknown, allowEmpty = false): string {
  const body = String(text ?? "").trim();
  if (!body && !allowEmpty) throw new Error("Message can't be empty");
  if (body.length > MAX_TEXT)
    throw new Error(`Message is too long (max ${MAX_TEXT} characters)`);
  return body;
}
// Only accept files from OUR Cloudinary account
const CLOUD_URL = `https://res.cloudinary.com/${process.env.CLOUDINARY_CLOUD_NAME}/`;
// "3.7" -> 4, "abc" -> null, missing -> null, 0 -> null
function optionalInt(v: unknown): number | null {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? n : null;
}
// The attachment comes from the client: check everything before saving it
function cleanAttachment(raw: unknown, myId: string): AttachmentDto {
  if (typeof raw !== "object" || raw === null)
    throw new Error("Invalid attachment");
  const a = raw as Record<string, unknown>;

  const kind = a.kind as AttachmentKind;
  if (!Object.values(AttachmentKind).includes(kind))
    throw new Error("Invalid attachment kind");

  const publicId = String(a.publicId ?? "");
  if (!publicId.startsWith(`chat-app/${myId}/`))
    throw new Error("You can only attach your own uploads");

  const url = String(a.url ?? "");
  if (!url.startsWith(CLOUD_URL) || !url.includes(publicId))
    throw new Error("Invalid attachment url");

  const thumb = a.thumbnailUrl;
  return {
    kind,
    url,
    publicId,
    name: String(a.name ?? "file").slice(0, 200), // VarChar(200)
    ext: String(a.ext ?? "").slice(0, 50), // VarChar(50)
    mimeType: String(a.mimeType ?? "application/octet-stream"),
    size: optionalInt(a.size) ?? 0,
    thumbnailUrl:
      typeof thumb === "string" && thumb.startsWith(CLOUD_URL) ? thumb : null,
    duration: optionalInt(a.duration),
    width: optionalInt(a.width),
    height: optionalInt(a.height),
  };
}
// Load a message by id and make sure I'm in its room. Reused by edit + delete.
async function getMessageForMember(messageId: unknown, myId: string) {
  if (!isUuid(messageId)) throw new Error("Invalid message id");

  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: {
      id: true,
      roomId: true,
      senderId: true,
      deletedAt: true,
      attachment: { select: { publicId: true, kind: true } }, // null if no file
    },
  });
  if (!message) throw new Error("Message not found");

  await getRoomForMember(message.roomId, myId); // am I in this room?
  return message;
}

// Send a text message to a room I'm in, and bump the room to the top of the sidebar
export async function sendMessage(
  roomId: unknown,
  myId: string,
  text: unknown,
  rawAttachment?: unknown, // optional: what /api/uploads/attachment returned
): Promise<MessageDto> {
  const room = await getRoomForMember(roomId, myId);

  const attachment =
    rawAttachment == null ? null : cleanAttachment(rawAttachment, myId);
  const body = cleanText(text, attachment !== null); // caption optional with a file

  const message = await prisma.$transaction(async (tx) => {
    const m = await tx.message.create({
      data: {
        roomId: room.id,
        senderId: myId,
        text: body,
        attachment: attachment ? { create: attachment } : undefined, // + Attachment row
      },
      include: messageInclude,
    });

    await tx.room.update({
      where: { id: room.id },
      data: { lastMessageAt: m.createdAt },
    });
    return m;
  });

  return toMessageDto(message);
}

// Chat history, one page at a time (newest page first).
// before = id of the oldest message the client already has (omit for the first page)
export async function getRoomMessages(
  roomId: unknown,
  myId: string,
  before?: unknown,
  limit?: unknown,
): Promise<MessagePage> {
  const room = await getRoomForMember(roomId, myId);
  const take = pageSizeOf(limit);

  // 1. find the cursor message (must be in THIS room)
  let cursor: { id: string; createdAt: Date } | null = null;
  if (before !== undefined) {
    if (!isUuid(before)) throw new Error("Invalid 'before' message id");
    cursor = await prisma.message.findFirst({
      where: { id: before, roomId: room.id },
      select: { id: true, createdAt: true },
    });
    if (!cursor) throw new Error("'before' message not found in this room");
  }

  // 2. "older than the cursor" (same tie-breaker as the sort: createdAt, then id)
  const olderThan = cursor
    ? {
        OR: [
          { createdAt: { lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { lt: cursor.id } },
        ],
      }
    : {}; // first page: no limit

  // 3. newest first, one extra row to know if there's more
  const rows = await prisma.message.findMany({
    where: {
      roomId: room.id,
      messageHides: { none: { userId: myId } },
      ...olderThan,
    },
    include: messageInclude,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
  });

  const hasMore = rows.length > take;
  const page = rows.slice(0, take).reverse(); // oldest -> newest for the screen

  return { messages: page.map(toMessageDto), hasMore };
}

// Only the sender can edit, only while still in the room, not after "delete for everyone"
export async function editMessage(
  messageId: unknown,
  myId: string,
  text: unknown,
): Promise<MessageDto> {
  const body = cleanText(text);
  const message = await getMessageForMember(messageId, myId);

  if (message.senderId !== myId)
    throw new Error("You can only edit your own messages");
  if (message.deletedAt) throw new Error("This message was deleted");

  const updated = await prisma.message.update({
    where: { id: message.id },
    data: { text: body, editedAt: new Date() },
    include: messageInclude,
  });
  return toMessageDto(updated);
}

// Sender only. Row stays ("This message was deleted"), text + attachment row + file are removed.
export async function deleteForEveryone(
  messageId: unknown,
  myId: string,
): Promise<MessageDto> {
  const message = await getMessageForMember(messageId, myId);
  if (message.senderId !== myId)
    throw new Error("You can only delete your own messages for everyone");

  // 1. database: both changes together
  const updated = await prisma.$transaction(async (tx) => {
    await tx.attachment.deleteMany({ where: { messageId: message.id } }); // 0 or 1 row
    return tx.message.update({
      where: { id: message.id },
      data: { text: "", deletedAt: message.deletedAt ?? new Date() },
      include: messageInclude,
    });
  });

  // 2. Cloudinary: only after the DB is saved (it can't be rolled back)
  if (message.attachment) await deleteAttachmentFile(message.attachment);

  return toMessageDto(updated);
}

// Anyone in the room. Only hides it from MY history.
export async function deleteForMe(
  messageId: unknown,
  myId: string,
): Promise<{ messageId: string }> {
  const message = await getMessageForMember(messageId, myId);

  await prisma.messageHide.upsert({
    where: { messageId_userId: { messageId: message.id, userId: myId } },
    update: {}, // already hidden: nothing to do
    create: { messageId: message.id, userId: myId },
  });
  return { messageId: message.id };
}

// I opened this chat: everything in it up to now is read (and so delivered)
export async function markRoomRead(
  roomId: unknown,
  myId: string,
): Promise<{ roomId: string; lastReadAt: Date | null }> {
  const room = await getRoomForMember(roomId, myId);
  if (room.type === "global") return { roomId: room.id, lastReadAt: null }; // no ticks in global

  const now = new Date();
  await prisma.roomMember.update({
    where: { roomId_userId: { roomId: room.id, userId: myId } },
    data: { lastReadAt: now, lastDeliveredAt: now }, // read => delivered too
  });
  return { roomId: room.id, lastReadAt: now };
}
// My device received new messages in this room → update my ✓✓ time
export async function markRoomDelivered(
  roomId: unknown,
  myId: string,
): Promise<{ roomId: string; deliveredAt: Date | null }> {
  const room = await getRoomForMember(roomId, myId);
  if (room.type === "global") return { roomId: room.id, deliveredAt: null }; // no ticks in global

  const deliveredAt = new Date();
  await prisma.roomMember.update({
    where: { roomId_userId: { roomId: room.id, userId: myId } },
    data: { lastDeliveredAt: deliveredAt },
  });
  return { roomId: room.id, deliveredAt };
}

// My app came online: everything sent to me so far is delivered, in ALL my rooms
export async function markAllDelivered(
  myId: string,
): Promise<{ count: number; deliveredAt: Date }> {
  const deliveredAt = new Date();
  const result = await prisma.roomMember.updateMany({
    where: { userId: myId },
    data: { lastDeliveredAt: deliveredAt },
  });
  return { count: result.count, deliveredAt };
}

// Ids of everyone who shares a DM/group with me (not me, no duplicates)
export async function getContactIds(myId: string): Promise<string[]> {
  const rows = await prisma.roomMember.findMany({
    where: {
      room: { members: { some: { userId: myId } } }, // rooms I'm in
      userId: { not: myId }, // other people only
    },
    select: { userId: true },
    distinct: ["userId"], // each person once
  });
  return rows.map((r) => r.userId);
}

