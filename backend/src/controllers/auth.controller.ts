import bcrypt from "bcryptjs";
import { Request, Response } from "express";
import { prisma } from "../config/db";
import { signToken } from "../utils/token";

// POST /api/auth/register   body: { username, email, password }
export async function register(req: Request, res: Response) {
  const username = String(req.body.username ?? "")
    .trim()
    .toLowerCase();
  const email = String(req.body.email ?? "")
    .trim()
    .toLowerCase();
  const password = String(req.body.password ?? "");
  if (!username || !email || password.length < 6) {
    return res
      .status(400)
      .json({ message: "username, email and password (min 6) are required" });
  }

  //Email already taken
  const taken = await prisma.user.findFirst({
    where: { OR: [{ username }, { email }] },
    select: { id: true },
  });
  if (taken)
    return res
      .status(409)
      .json({ message: "Username or email already in use" });

  const hash = await bcrypt.hash(password, 10);
  
  const user = await prisma.user.create({
    data: { username, email, password: hash },
    select: { id: true, username: true },
  });

  res.status(201).json({ token: signToken(user), user });
}

// POST /api/auth/login   body: { identifier, password }
export async function login(req: Request, res: Response) {
  const identifier = String(req.body.identifier ?? "")
    .trim()
    .toLowerCase();
  const password = String(req.body.password ?? "");

  if (!identifier || !password) {
    return res
      .status(400)
      .json({ message: "username/email and password are required" });
  }

  const user = await prisma.user.findFirst({
    where: { OR: [{ username: identifier }, { email: identifier }] },
  });

  const ok = user && (await bcrypt.compare(password, user.password));
  if (!ok) return res.status(401).json({ message: "Invalid credentials" });

  res.json({
    token: signToken({ id: user.id, username: user.username }),
    user: { id: user.id, username: user.username },
  });
}
