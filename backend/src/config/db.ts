import { PrismaClient } from "../generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

// 1. The adapter: uses the "pg" package to actually talk to Postgres
const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });

// 2. The Prisma client: what you use in your code (prisma.user.create...)
export const prisma = new PrismaClient({ adapter });

// 3. Called once in index.ts when the server starts
export const connectDB = async (): Promise<void> => {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not defined in environment variables");
  }
  await prisma.$connect();
  console.log("Postgres connected");
};