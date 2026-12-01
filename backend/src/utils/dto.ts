import type {
  Message,
  Attachment,
  User,
  Room,
  RoomMember,
  RoomType,
} from "../generated/prisma/client";

export type UserDto = {
  id: string;
  username: string;
  lastSeen: Date;
};
export const userSelect = { id: true, username: true, lastSeen: true } as const;
export function toUserDto(
  user: Pick<User, "id" | "username" | "lastSeen">,
): UserDto {
  return {
    id: user.id,
    username: user.username,
    lastSeen: user.lastSeen,
  };
}

// What every message query must load, so toMessageDto has what it needs
export const messageInclude = {
  sender: { select: userSelect }, // reuse the user rule: never the password
  attachment: true,
} as const;

type MessageWithRelations = Message & {
  sender: Pick<User, "id" | "username" | "lastSeen"> | null;
  attachment: Attachment | null;
};
export type AttachmentDto = Omit<Attachment, "id" | "messageId">;

export type MessageDto = {
  id: string;
  roomId: string;
  sender: UserDto | null; // null = the user was deleted
  text: string;
  attachment: AttachmentDto | null;
  editedAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
};

export function toAttachmentDto(a: Attachment): AttachmentDto {
  const { id, messageId, ...rest } = a;
  return rest;
}

export function toMessageDto(m: MessageWithRelations): MessageDto {
  const deleted = m.deletedAt !== null;
  return {
    id: m.id,
    roomId: m.roomId,
    sender: m.sender ? toUserDto(m.sender) : null,
    text: deleted ? "" : m.text,
    attachment: deleted || !m.attachment ? null : toAttachmentDto(m.attachment),
    editedAt: m.editedAt,
    deletedAt: m.deletedAt,
    createdAt: m.createdAt,
  };
}

// What every room query must load, so toRoomDto has what it needs
export const roomInclude = {
  members: { include: { user: { select: userSelect } } },
} as const;

type RoomWithMembers = Room & {
  members: (RoomMember & {
    user: Pick<User, "id" | "username" | "lastSeen">;
  })[];
};
export type RoomMemberDto = UserDto & {
  isAdmin: boolean;
  lastReadAt: Date | null; // for 🔵 seen ticks
  lastDeliveredAt: Date | null; // for ✓✓ delivered ticks };
};
export type RoomDto = {
  id: string;
  type: RoomType;
  name: string | null;
  createdById: string | null;
  members: RoomMemberDto[];
  lastMessageAt: Date | null;
  createdAt: Date;
};

export function toRoomDto(r: RoomWithMembers): RoomDto {
  return {
    id: r.id,
    type: r.type,
    name: r.name,
    createdById: r.createdById,
    members: r.members.map((m) => ({
      ...toUserDto(m.user),
      isAdmin: m.isAdmin,
      lastReadAt: m.lastReadAt,
      lastDeliveredAt: m.lastDeliveredAt,
    })),
    lastMessageAt: r.lastMessageAt,
    createdAt: r.createdAt,
  };
}
