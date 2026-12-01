import { Request, Response } from "express";
import {
  deleteForEveryone,
  deleteForMe,
  editMessage,
} from "../services/message.service";

// This controller handles a single message (by its id): edit, delete...

// PUT /api/messages/:messageId/edit   body: { text }
export async function updateMessage(req: Request, res: Response) {
  try {
    const message = await editMessage(
      req.params.messageId,
      req.user!.id,
      req.body.text,
    );
    res.json(message);
  } catch (err) {
    res.status(400).json({ message: (err as Error).message });
  }
}

// DELETE /api/messages/:messageId/delete?for=everyone | ?for=me
export async function deleteMessage(req: Request, res: Response) {
  try {
    const { messageId } = req.params;
    const myId = req.user!.id;

    if (req.query.for === "everyone") {
      return res.json(await deleteForEveryone(messageId, myId));
    }
    if (req.query.for === "me") {
      return res.json(await deleteForMe(messageId, myId));
    }
    res.status(400).json({ message: "Use ?for=me or ?for=everyone" });
  } catch (err) {
    res.status(400).json({ message: (err as Error).message });
  }
}
