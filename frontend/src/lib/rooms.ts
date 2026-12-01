import type { Message, MessageStatus, Room, RoomMember } from "@/types/chat";

const time = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : 0);

/**
 * Ticks for one of my messages, from the members' read / delivered times:
 * seen by X  = X.lastReadAt      >= message time
 * delivered  = X.lastDeliveredAt >= message time
 * In a group it only counts once EVERY other member has it (like WhatsApp). Global chat: no ticks.
 */
export function messageStatus(m: Message, room: Room | undefined): MessageStatus | undefined {
  if (!room || room.type === "global" || m.deletedAt) return undefined;
  const others = room.members.filter((u) => u.id !== m.sender?.id);
  if (!others.length) return "sent";
  const at = time(m.createdAt);
  if (others.every((u) => time(u.lastReadAt) >= at)) return "seen";
  if (others.every((u) => time(u.lastDeliveredAt) >= at)) return "delivered";
  return "sent";
}

/** Is there a message from someone else that I haven't read yet? (→ send room:read) */
export function hasUnread(messages: Message[], room: Room, me: string) {
  const myReadAt = time(room.members.find((u) => u.id === me)?.lastReadAt);
  return messages.some((m) => m.sender?.id !== me && !m.deletedAt && time(m.createdAt) > myReadAt);
}

/** The other person in a DM (undefined if they left / were deleted). */
export function dmPartner(room: Room, me: string): RoomMember | undefined {
  return room.members.find((m) => m.id !== me);
}

/** Name to show for a room: "Global chat", the other person in a DM, or the group name. */
export function roomTitle(room: Room, me: string) {
  if (room.type === "global") return "Global chat";
  if (room.type === "direct") return dmPartner(room, me)?.username ?? "Deleted user";
  return room.name || "Group";
}

/** Newest activity first (rooms with no messages yet use their creation time). */
export function byLatestActivity(a: Room, b: Room) {
  const at = (r: Room) => time(r.lastMessage?.at ?? r.lastMessageAt ?? r.createdAt);
  return at(b) - at(a);
}

export const isAdmin = (room: Room, me: string) =>
  room.members.some((m) => m.id === me && m.isAdmin);

/** Members in display order: me first, then admins, then everyone else A→Z. */
export function sortedMembers(room: Room, me: string) {
  const rank = (m: RoomMember) => (m.id === me ? 0 : m.isAdmin ? 1 : 2);
  return [...room.members].sort(
    (a, b) => rank(a) - rank(b) || a.username.localeCompare(b.username),
  );
}

/** Header line for a group: "4 members · You, ali, sara, +1" */
export function groupSubtitle(room: Room, me: string) {
  const names = sortedMembers(room, me).map((m) => (m.id === me ? "You" : m.username));
  const shown = names.slice(0, 3).join(", ");
  const more = names.length > 3 ? `, +${names.length - 3}` : "";
  return `${room.members.length} members · ${shown}${more}`;
}
