import { prisma } from "./db";

// Fixed forever. Frontend + sockets can use this id for the global chat.
export const GLOBAL_ROOM_ID = "fa39d627-d124-4646-984e-7ec8d7b35434";
//Runs once at startup: create the global room if misssing otherwise do nothing
export const ensureGlobalRoom = async (): Promise<void> => {
  await prisma.room.upsert({
    where: { id: GLOBAL_ROOM_ID },
    update: {},
    create: {
      id: GLOBAL_ROOM_ID,
      type: "global",
      name: "Global Chat",
    },
  });
  console.log("Global room ready");
};
