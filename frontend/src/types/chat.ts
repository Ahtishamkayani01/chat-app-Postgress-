// Shapes the backend sends (see backend/src/utils/dto.ts).
// Every id is a UUID; usernames are display-only.

export type RoomType = "global" | "direct" | "group";

export type AttachmentKind = "image" | "video" | "audio" | "document" | "archive";

export interface Attachment {
  kind: AttachmentKind;
  url: string; // Cloudinary CDN URL
  publicId: string;
  name: string; // "report.pdf"
  ext: string; // "pdf"
  mimeType: string;
  size: number; // bytes
  thumbnailUrl?: string | null; // video poster
  duration?: number | null; // seconds (audio/video)
  width?: number | null;
  height?: number | null;
}

/** A user as the API shows them (UserDto) */
export interface User {
  id: string;
  username: string;
  lastSeen: string;
}

export interface Message {
  id: string;
  roomId: string;
  sender: User | null; // null = the sender's account was deleted
  text: string; // "" when the message is only an attachment (or deleted)
  attachment: Attachment | null;
  editedAt: string | null; // set when the sender edited the text
  deletedAt: string | null; // set = "This message was deleted" placeholder
  createdAt: string;
}

/** One page of history: GET /rooms/:roomId/messages/history */
export interface MessagePage {
  messages: Message[]; // oldest → newest
  hasMore: boolean;
}

/** Ticks on my own messages: ✓ sent, ✓✓ delivered, blue ✓✓ seen */
export type MessageStatus = "sent" | "delivered" | "seen";

export type DeleteScope = "me" | "everyone";

/** A room member: the user + their role and how far they've received / read */
export interface RoomMember extends User {
  isAdmin: boolean;
  lastReadAt: string | null; // messages created up to this time are "seen" by them
  lastDeliveredAt: string | null; // ... and up to this time "delivered" to them
}

/** Sidebar preview of the newest message (kept up to date from socket events) */
export interface LastMessagePreview {
  text: string;
  kind?: AttachmentKind;
  senderId: string | null;
  senderName: string | null;
  at: string;
}

export interface Room {
  id: string;
  type: RoomType;
  name: string | null; // groups only
  createdById: string | null;
  members: RoomMember[]; // empty for the global room (= everyone)
  lastMessageAt: string | null;
  createdAt: string;
  lastMessage?: LastMessagePreview; // filled in on the client when messages arrive
}

// ---------- socket event payloads (server → client) ----------

/** room:read: `userId` has read `roomId` up to `lastReadAt` */
export interface RoomReadEvent {
  roomId: string;
  userId: string;
  lastReadAt: string;
}

/** room:delivered: `userId`'s device received messages in `roomId` */
export interface RoomDeliveredEvent {
  roomId: string;
  userId: string;
  deliveredAt: string;
}

/** user:delivered: `userId` came online, so everything up to now reached them (all rooms) */
export interface UserDeliveredEvent {
  userId: string;
  deliveredAt: string;
}
