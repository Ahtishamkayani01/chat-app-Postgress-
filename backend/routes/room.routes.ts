import { Router } from "express";
import {
  addMembers,
  createGroupRoom,
  deliveredAll,
  getRoom,
  leaveRoom,
  listMyRooms,
  listRoomMessages,
  openDirectRoom,
  postRoomMessage,
  readRoom,
  removeMember,
  renameRoom,
} from "../src/controllers/room.controller";
import { requireAuth } from "../src/middleware/auth.middleware";

const router = Router();
router.use(requireAuth);
router.get("/my-rooms", listMyRooms); // sidebar list
router.get("/:roomId", getRoom); // one room
router.post("/direct/open", openDirectRoom); // open/create a DM
router.post("/group/create", createGroupRoom);
router.post("/:roomId/members/add", addMembers);
router.post("/:roomId/members/remove", removeMember);
router.post("/:roomId/leave", leaveRoom);
router.put("/:roomId/rename", renameRoom);
router.post("/:roomId/messages/send", postRoomMessage);
router.get("/:roomId/messages/history", listRoomMessages);
router.post("/delivered", deliveredAll);
router.post("/:roomId/read", readRoom);
export default router;
