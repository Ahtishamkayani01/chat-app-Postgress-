import cors from "cors";
import express, { NextFunction, Request, Response } from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import authRoutes from "./routes/auth.routes";
import messageRoutes from "./routes/message.routes";
import roomRoutes from "./routes/room.routes";
import userRoutes from "./routes/user.routes";
import { allowedOrigins, corsOptions } from "./src/config/cors";
import { connectDB } from "./src/config/db";
import uploadRoutes from "./routes/upload.route";
import { ensureGlobalRoom } from "./src/config/globalRoom";
import { socketAuth } from "./src/socket/auth";
import { setIO } from "./src/socket/emit";
import { registerMessageHandlers } from "./src/socket/message.handler";
import swaggerUi from "swagger-ui-express";
import { openapiSpec } from "./src/docs/openapi";
const app = express();

app.use(cors(corsOptions)); // must be before the routes
app.use(express.json());

// API docs: open /api-docs in the browser
app.use(
  "/api-docs",
  swaggerUi.serve,
  swaggerUi.setup(openapiSpec, { swaggerOptions: { persistAuthorization: true } }),
);

app.get("/", (req: Request, res: Response) => {
  res.send("API is running");
});

app.use("/api/messages", messageRoutes); // new
app.use("/api/users", userRoutes);
app.use("/api/rooms", roomRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/uploads", uploadRoutes);
app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
  console.error(err);
  res.status(500).json({ message: err.message });
});

const PORT = process.env.PORT || 5000;

// Only start a listener when running locally; Vercel imports `app` directly.
if (!process.env.VERCEL) {
  const httpServer = createServer(app);
  // Attach socket.io to the SAME http server Express uses (same port 5000)
  const io = new Server(httpServer, {
    cors: {
      origin: allowedOrigins,
      credentials: true,
    },
  });
  setIO(io);
  io.use(socketAuth);

  // Runs ONCE for every client that connects (each browser tab = its own socket)
  io.on("connection", (socket) => {
    console.log("connected:", socket.id, "user:", socket.data.userId);
    const userId = socket.data.userId as string;
    const channel = `user:${userId}`;
    socket.join(channel);
    //Message send/edit/delete
    registerMessageHandlers(io, socket);
    // Runs when that tab closes / internet drops
    socket.on("disconnect", (reason) => {
      console.log("disconnected:", socket.id, reason);
    });
  });
  connectDB()
    .then(() => ensureGlobalRoom())
    .then(() =>
      httpServer.listen(PORT, () => {
        console.log(`Server running on port ${PORT}`);
        console.log("CORS allowed origins:", allowedOrigins.join(", "));
      }),
    )
    .catch((err) => {
      console.error("Failed to start server:", err);
      process.exit(1);
    });
}

export default app;
