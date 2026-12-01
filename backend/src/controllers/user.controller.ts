import { Request, Response } from "express";
import { prisma } from "../config/db";
import { toUserDto, userSelect } from "../utils/dto";

// GET /api/users/:username  → 200 { username } if they exist, 404 otherwise
export async function getUser(req: Request, res: Response) {
  const username = String(req.params.username || "").trim();
  if (!username)
    return res.status(400).json({ message: "username is required" });
  const user = await prisma.user.findUnique({
    where: { username },
    select: userSelect,
  });

  if (!user) {
    return res
      .status(404)
      .json({ message: `User "${username}" does not exist` });
  }
  res.json(toUserDto(user));
}
