import { Router } from "express";
import {
  deleteMessage,
  updateMessage,
} from "../src/controllers/message.controller";
import { requireAuth } from "../src/middleware/auth.middleware";

const router = Router();
router.use(requireAuth);

router.put("/:messageId/edit", updateMessage);
router.delete("/:messageId/delete", deleteMessage);

export default router;
