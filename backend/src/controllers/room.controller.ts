import { Request, Response } from "express";
import {
  addGroupMembers,
  createGroup,
  getMyRooms,
  getOrCreateDirectRoom,
  getRoomForMember,
  leaveGroup,
  removeGroupMember,
  renameGroup,
} from "../services/room.service";
import { toRoomDto } from "../utils/dto";
import {
  getRoomMessages,
  markAllDelivered,
  markRoomRead,
  sendMessage,
} from "../services/message.service";
import { emitToUsers } from "../socket/emit";

// POST /api/rooms/direct/open   body: { userId }
export async function openDirectRoom(req: Request, res: Response) {
  try {
    const room = await getOrCreateDirectRoom(req.user!.id, req.body.userId);
    emitToUsers(
      room.members.map((m) => m.id),
      "room:new",
      room,
    ); // DM appears for both

    res.json(room);
  } catch (err) {
    res.status(400).json({ message: (err as Error).message });
  }
}

// GET /api/rooms/my-rooms   sidebar list
export async function listMyRooms(req: Request, res: Response) {
  try {
    const rooms = await getMyRooms(req.user!.id);
    res.json(rooms);
  } catch (err) {
    res.status(500).json({ message: (err as Error).message });
  }
}

// GET /api/rooms/:roomId   one room (members only)
export async function getRoom(req: Request, res: Response) {
  try {
    const room = await getRoomForMember(req.params.roomId, req.user!.id);
    res.json(toRoomDto(room));
  } catch (err) {
    res.status(400).json({ message: (err as Error).message });
  }
}

// POST /api/rooms/group/create   body: { name, memberIds: [...] }
export async function createGroupRoom(req: Request, res: Response) {
  try {
    const room = await createGroup(
      req.user!.id,
      req.body.name,
      req.body.memberIds,
    );
    // tell every member (incl. me, for my other tabs): new room in your sidebar
    emitToUsers(
      room.members.map((m) => m.id),
      "room:new",
      room,
    );
    res.status(201).json(room); // 201 = "Created"
  } catch (err) {
    res.status(400).json({ message: (err as Error).message });
  }
}

// POST /api/rooms/:roomId/members/add   body: { memberIds: [...] }   (admin)
export async function addMembers(req: Request, res: Response) {
  try {
    const room = await addGroupMembers(
      req.params.roomId,
      req.user!.id,
      req.body.memberIds,
    );
    emitToUsers(
      room.members.map((m) => m.id),
      "room:updated",
      room,
    ); // new members get it too
    res.json(room);
  } catch (err) {
    res.status(400).json({ message: (err as Error).message });
  }
}

// POST /api/rooms/:roomId/members/remove   body: { userId }   (admin)
export async function removeMember(req: Request, res: Response) {
  try {
    const room = await removeGroupMember(
      req.params.roomId,
      req.user!.id,
      req.body.userId,
    );
    emitToUsers(
      room.members.map((m) => m.id),
      "room:updated",
      room,
    ); // the rest
    emitToUsers([req.body.userId], "room:removed", { roomId: room.id }); // the removed person
    res.json(room);
  } catch (err) {
    res.status(400).json({ message: (err as Error).message });
  }
}

// POST /api/rooms/:roomId/leave   (any member; their messages stay)
export async function leaveRoom(req: Request, res: Response) {
  try {
    const result = await leaveGroup(req.params.roomId, req.user!.id);
    emitToUsers([req.user!.id], "room:removed", { roomId: result.roomId }); // my other tabs
    emitToUsers(
      result.room.members.map((m) => m.id),
      "room:updated",
      result.room,
    ); // the rest
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: (err as Error).message });
  }
}

// PUT /api/rooms/:roomId/rename   body: { name }   (admin)
export async function renameRoom(req: Request, res: Response) {
  try {
    const room = await renameGroup(
      req.params.roomId,
      req.user!.id,
      req.body.name,
    );
    emitToUsers(
      room.members.map((m) => m.id),
      "room:updated",
      room,
    );
    res.json(room);
  } catch (err) {
    res.status(400).json({ message: (err as Error).message });
  }
}

// POST /api/rooms/:roomId/messages/send   body: { text }
export async function postRoomMessage(req: Request, res: Response) {
  try {
    const message = await sendMessage(
      req.params.roomId,
      req.user!.id,
      req.body.text,
      req.body.attachment, // ← add this line
    );
    res.status(201).json(message); // 201 = Created
  } catch (err) {
    res.status(400).json({ message: (err as Error).message });
  }
}

// GET /api/rooms/:roomId/messages/history
export async function listRoomMessages(req: Request, res: Response) {
  try {
    const page = await getRoomMessages(
      req.params.roomId,
      req.user!.id,
      req.query.before, // ?before=<message id>
      req.query.limit, // ?limit=50
    );
    res.json(page);
  } catch (err) {
    res.status(400).json({ message: (err as Error).message });
  }
}

// POST /api/rooms/:roomId/read   I opened this chat
export async function readRoom(req: Request, res: Response) {
  try {
    res.json(await markRoomRead(req.params.roomId, req.user!.id));
  } catch (err) {
    res.status(400).json({ message: (err as Error).message });
  }
}

// POST /api/rooms/delivered   my app came online
export async function deliveredAll(req: Request, res: Response) {
  try {
    res.json(await markAllDelivered(req.user!.id));
  } catch (err) {
    res.status(500).json({ message: (err as Error).message });
  }
}
