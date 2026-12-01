import { prisma } from "../config/db";
import { isUuid } from "../utils/uuid";
import { RoomDto, roomInclude, toRoomDto } from "../utils/dto";
import { GLOBAL_ROOM_ID } from "../config/globalRoom";

//Helper
// Load a room and make sure I'm allowed in it. Reused by messages + groups later.
export async function getRoomForMember(roomId: unknown, myId: string) {
  if (!isUuid(roomId)) throw new Error("Invalid room id");

  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: roomInclude,
  });
  if (!room) throw new Error("Room not found");

  const allowed =
    room.type === "global" || room.members.some((m) => m.userId === myId);
  if (!allowed) throw new Error("You are not a member of this room");

  return room; // the raw room (not a DTO), so other services can read members / isAdmin
}

// Same 2 people -> always the same key, whatever order they come in
export function directKeyOf(a: string, b: string): string {
  return [a, b].sort().join(":");
}

export async function getOrCreateDirectRoom(
  myId: string,
  otherId: unknown,
): Promise<RoomDto> {
  if (!isUuid(otherId)) throw new Error("Invalid user id");
  if (otherId === myId) throw new Error("You can't DM yourself");

  const other = await prisma.user.findUnique({
    where: { id: otherId },
    select: { id: true },
  });
  if (!other) throw new Error("User not found");

  const directKey = directKeyOf(myId, otherId);
  const room = await prisma.room.upsert({
    where: { directKey },
    update: {},
    create: {
      type: "direct",
      directKey,
      createdById: myId,
      members: { create: [{ userId: myId }, { userId: otherId }] },
    },
    include: roomInclude,
  });

  return toRoomDto(room);
}

// Sidebar: global room first, then every room I'm a member of (newest activity first)
export async function getMyRooms(myId: string): Promise<RoomDto[]> {
  const globalRoom = await prisma.room.findUniqueOrThrow({
    where: { id: GLOBAL_ROOM_ID },
    include: roomInclude,
  });
  const rooms = await prisma.room.findMany({
    where: { members: { some: { userId: myId } } },
    include: roomInclude,
    orderBy: [
      { lastMessageAt: { sort: "desc", nulls: "last" } },
      { createdAt: "desc" },
    ],
  });
  return [globalRoom, ...rooms].map(toRoomDto);
}

const MAX_GROUP_MEMBERS = 50;
// Same name rules for create + rename
function cleanGroupName(name: unknown): string {
  const groupName = String(name ?? "").trim();
  if (!groupName) throw new Error("Group name is required");
  if (groupName.length > 50)
    throw new Error("Group name is too long (max 50 characters)");
  return groupName;
}
// Throws if any of these user ids doesn't exist (ONE query for all)
async function assertUsersExist(ids: string[]): Promise<void> {
  const found = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true },
  });
  const foundIds = found.map((u) => u.id);
  const missing = ids.filter((id) => !foundIds.includes(id));
  if (missing.length) throw new Error(`User not found: ${missing.join(", ")}`);
}
export async function createGroup(
  myId: string,
  name: unknown,
  memberIds: unknown,
): Promise<RoomDto> {
  // 1. name
  const groupName = cleanGroupName(name);
  if (!groupName) throw new Error("Group name is required");
  if (groupName.length > 50)
    throw new Error("Group name is too long (max 50 characters)");

  // 2. memberIds must be a list of uuids
  if (!Array.isArray(memberIds) || !memberIds.every(isUuid))
    throw new Error("memberIds must be a list of user ids");

  // 3. no duplicates, not me (I'm added automatically as admin)
  const others = [...new Set(memberIds)].filter((id) => id !== myId);
  if (others.length === 0) throw new Error("Add at least one member");

  // 4. size limit (+1 = me)
  if (others.length + 1 > MAX_GROUP_MEMBERS)
    throw new Error(`A group can have at most ${MAX_GROUP_MEMBERS} members`);

  // 5. all of them must exist (ONE query for everyone)
  await assertUsersExist(others);

  // 6. room + all member rows together; creator is the first admin
  const room = await prisma.room.create({
    data: {
      type: "group",
      name: groupName,
      createdById: myId,
      members: {
        create: [
          { userId: myId, isAdmin: true },
          ...others.map((userId) => ({ userId })),
        ],
      },
    },
    include: roomInclude,
  });

  return toRoomDto(room);
}

// --------------------------------------------------------------------

// A group I'm in (and, if adminOnly, where I'm an admin). Reused by add/remove/rename/leave.
async function getGroupForMember(
  roomId: unknown,
  myId: string,
  adminOnly = false,
) {
  const room = await getRoomForMember(roomId, myId); // valid id + exists + I'm in it
  if (room.type !== "group") throw new Error("This is not a group");

  const me = room.members.find((m) => m.userId === myId);
  if (adminOnly && !me?.isAdmin)
    throw new Error("Only group admins can do this");

  return room;
}

async function loadRoomDto(roomId: string): Promise<RoomDto> {
  const room = await prisma.room.findUniqueOrThrow({
    where: { id: roomId },
    include: roomInclude,
  });
  return toRoomDto(room);
}

export async function addGroupMembers(
  roomId: unknown,
  myId: string,
  memberIds: unknown,
): Promise<RoomDto> {
  const room = await getGroupForMember(roomId, myId, true); // admins only

  if (!Array.isArray(memberIds) || !memberIds.every(isUuid))
    throw new Error("memberIds must be a list of user ids");

  // only people who aren't in the group yet
  const currentIds = room.members.map((m) => m.userId);
  const toAdd = [...new Set(memberIds)].filter(
    (id) => !currentIds.includes(id),
  );
  if (toAdd.length === 0) throw new Error("They are already in the group");

  if (currentIds.length + toAdd.length > MAX_GROUP_MEMBERS)
    throw new Error(`A group can have at most ${MAX_GROUP_MEMBERS} members`);

  await assertUsersExist(toAdd);

  await prisma.roomMember.createMany({
    data: toAdd.map((userId) => ({ roomId: room.id, userId })),
    skipDuplicates: true,
  });
  return loadRoomDto(room.id);
}
export async function removeGroupMember(
  roomId: unknown,
  myId: string,
  userId: unknown,
): Promise<RoomDto> {
  const room = await getGroupForMember(roomId, myId, true); // admins only

  if (!isUuid(userId)) throw new Error("Invalid user id");
  if (userId === myId) throw new Error("Use 'Leave group' to remove yourself");

  const isMember = room.members.some((m) => m.userId === userId);
  if (!isMember) throw new Error("That user is not in this group");

  await prisma.roomMember.delete({
    where: { roomId_userId: { roomId: room.id, userId } },
  });

  return loadRoomDto(room.id);
}

// Any member can leave. If the last admin leaves, the oldest remaining member becomes admin.
export async function leaveGroup(
  roomId: unknown,
  myId: string,
): Promise<{ roomId: string; room: RoomDto }> {
  const room = await getGroupForMember(roomId, myId); // any member (adminOnly = false)

  await prisma.$transaction(async (tx) => {
    // 1. remove me
    await tx.roomMember.delete({
      where: { roomId_userId: { roomId: room.id, userId: myId } },
    });

    // 2. is there still an admin? then we're done
    const adminCount = await tx.roomMember.count({
      where: { roomId: room.id, isAdmin: true },
    });
    if (adminCount > 0) return;

    // 3. no admin left: promote the longest-standing member (if anyone is left)
    const oldest = await tx.roomMember.findFirst({
      where: { roomId: room.id },
      orderBy: [{ joinedAt: "asc" }, { userId: "asc" }], // userId = tie-breaker
    });
    if (!oldest) return; // nobody left: room stays, messages stay

    await tx.roomMember.update({
      where: { roomId_userId: { roomId: room.id, userId: oldest.userId } },
      data: { isAdmin: true },
    });
  });

  return { roomId: room.id, room: await loadRoomDto(room.id) };
}

// Admin renames a group
export async function renameGroup(
  roomId: unknown,
  myId: string,
  name: unknown,
): Promise<RoomDto> {
  const room = await getGroupForMember(roomId, myId, true); // admins only
  const groupName = cleanGroupName(name);

  const updated = await prisma.room.update({
    where: { id: room.id },
    data: { name: groupName },
    include: roomInclude, // update returns the room with members in one go
  });
  return toRoomDto(updated);
}
