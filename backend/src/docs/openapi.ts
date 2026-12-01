// OpenAPI 3 description of the REST API, rendered by swagger-ui-express at /api-docs.
// Socket.IO events are NOT here: Swagger only describes HTTP.
// When you add/change a route, update its entry in `paths` below.

// ---------- small helpers so each route stays short ----------
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

// a JSON response with a schema
const json = (description: string, schema: object) => ({
  description,
  content: { "application/json": { schema } },
});

// an error response: always { message }
const err = (description: string) => json(description, ref("Error"));

// a JSON request body
const body = (schema: object) => ({
  required: true,
  content: { "application/json": { schema } },
});

// a path parameter like :roomId
const pathId = (name: string, description: string) => ({
  name,
  in: "path",
  required: true,
  description,
  schema: { type: "string", format: "uuid" },
});

// every route except /api/auth/* needs the JWT
const secured = [{ bearerAuth: [] }];
const unauthorized = err("Missing or invalid token");

// ---------- the spec ----------
export const openapiSpec = {
  openapi: "3.0.3",
  info: {
    title: "Chat App API",
    version: "1.0.0",
    description:
      "Express + Prisma/Postgres REST API.\n\n" +
      "**How to test protected routes:** call `POST /api/auth/login`, copy the `token`, " +
      "click **Authorize** (top right) and paste it.\n\n" +
      "Live updates (new messages, room changes) go over Socket.IO and are not listed here.",
  },
  // "/" = the same server that is showing this page (local or Railway)
  servers: [
    { url: "/", description: "This server" },
    { url: "http://localhost:5000", description: "Local" },
    { url: "https://chat-app-postgress-production.up.railway.app", description: "Railway" },
  ],
  tags: [
    { name: "Auth", description: "Register and log in (no token needed)" },
    { name: "Users" },
    { name: "Rooms", description: "Sidebar, DMs, groups and members" },
    { name: "Room messages", description: "Send, load history, read/delivered ticks" },
    { name: "Messages", description: "Edit or delete one message" },
    { name: "Uploads" },
  ],

  components: {
    // matches src/middleware/auth.middleware.ts: Authorization: Bearer <jwt>
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
    },

    // mirrors src/utils/dto.ts
    schemas: {
      Error: {
        type: "object",
        properties: { message: { type: "string" } },
      },
      AuthResponse: {
        type: "object",
        properties: {
          token: { type: "string" },
          user: {
            type: "object",
            properties: {
              id: { type: "string", format: "uuid" },
              username: { type: "string" },
            },
          },
        },
      },
      User: {
        type: "object",
        properties: {
          id: { type: "string", format: "uuid" },
          username: { type: "string" },
          lastSeen: { type: "string", format: "date-time" },
        },
      },
      RoomMember: {
        allOf: [
          ref("User"),
          {
            type: "object",
            properties: {
              isAdmin: { type: "boolean" },
              lastReadAt: { type: "string", format: "date-time", nullable: true },
              lastDeliveredAt: { type: "string", format: "date-time", nullable: true },
            },
          },
        ],
      },
      Room: {
        type: "object",
        properties: {
          id: { type: "string", format: "uuid" },
          type: { type: "string", enum: ["global", "direct", "group"] },
          name: { type: "string", nullable: true },
          createdById: { type: "string", format: "uuid", nullable: true },
          members: { type: "array", items: ref("RoomMember") },
          lastMessageAt: { type: "string", format: "date-time", nullable: true },
          createdAt: { type: "string", format: "date-time" },
        },
      },
      Attachment: {
        type: "object",
        description: "Returned by POST /api/uploads/attachment; send it back as-is when sending a message.",
        properties: {
          kind: { type: "string", enum: ["image", "video", "audio", "document", "archive"] },
          url: { type: "string" },
          publicId: { type: "string" },
          name: { type: "string" },
          ext: { type: "string" },
          mimeType: { type: "string" },
          size: { type: "integer" },
          thumbnailUrl: { type: "string", nullable: true },
          duration: { type: "integer", nullable: true },
          width: { type: "integer", nullable: true },
          height: { type: "integer", nullable: true },
        },
      },
      Message: {
        type: "object",
        properties: {
          id: { type: "string", format: "uuid" },
          roomId: { type: "string", format: "uuid" },
          sender: { allOf: [ref("User")], nullable: true, description: "null = the user was deleted" },
          text: { type: "string", description: "empty when deleted" },
          attachment: { allOf: [ref("Attachment")], nullable: true },
          editedAt: { type: "string", format: "date-time", nullable: true },
          deletedAt: { type: "string", format: "date-time", nullable: true },
          createdAt: { type: "string", format: "date-time" },
        },
      },
      MessagePage: {
        type: "object",
        properties: {
          messages: { type: "array", items: ref("Message") },
          hasMore: { type: "boolean", description: "true = older messages exist; ask again with ?before=<oldest id>" },
        },
      },
    },
  },

  paths: {
    // ===== Auth =====
    "/api/auth/register": {
      post: {
        tags: ["Auth"],
        summary: "Create an account",
        requestBody: body({
          type: "object",
          required: ["username", "email", "password"],
          properties: {
            username: { type: "string", example: "ali" },
            email: { type: "string", format: "email", example: "ali@example.com" },
            password: { type: "string", minLength: 6, example: "secret123" },
          },
        }),
        responses: {
          201: json("Created", ref("AuthResponse")),
          400: err("Missing fields / password shorter than 6"),
          409: err("Username or email already in use"),
        },
      },
    },
    "/api/auth/login": {
      post: {
        tags: ["Auth"],
        summary: "Log in with username or email",
        requestBody: body({
          type: "object",
          required: ["identifier", "password"],
          properties: {
            identifier: { type: "string", description: "username or email", example: "ali" },
            password: { type: "string", example: "secret123" },
          },
        }),
        responses: {
          200: json("Logged in", ref("AuthResponse")),
          400: err("Missing fields"),
          401: err("Invalid credentials"),
        },
      },
    },

    // ===== Users =====
    "/api/users/{username}": {
      get: {
        tags: ["Users"],
        summary: "Look up a user by username",
        security: secured,
        parameters: [{ name: "username", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          200: json("Found", ref("User")),
          401: unauthorized,
          404: err("User does not exist"),
        },
      },
    },

    // ===== Rooms =====
    "/api/rooms/my-rooms": {
      get: {
        tags: ["Rooms"],
        summary: "Sidebar list: global room first, then my DMs and groups",
        security: secured,
        responses: {
          200: json("My rooms", { type: "array", items: ref("Room") }),
          401: unauthorized,
        },
      },
    },
    "/api/rooms/{roomId}": {
      get: {
        tags: ["Rooms"],
        summary: "One room (members only)",
        security: secured,
        parameters: [pathId("roomId", "Room id")],
        responses: {
          200: json("The room", ref("Room")),
          400: err("Not found or not a member"),
          401: unauthorized,
        },
      },
    },
    "/api/rooms/direct/open": {
      post: {
        tags: ["Rooms"],
        summary: "Open a DM with a user (creates it the first time)",
        description: "Emits `room:new` to both users over Socket.IO.",
        security: secured,
        requestBody: body({
          type: "object",
          required: ["userId"],
          properties: { userId: { type: "string", format: "uuid" } },
        }),
        responses: {
          200: json("The DM room", ref("Room")),
          400: err("Invalid user"),
          401: unauthorized,
        },
      },
    },
    "/api/rooms/group/create": {
      post: {
        tags: ["Rooms"],
        summary: "Create a group (I become admin)",
        description: "Emits `room:new` to every member.",
        security: secured,
        requestBody: body({
          type: "object",
          required: ["name", "memberIds"],
          properties: {
            name: { type: "string", maxLength: 50, example: "Weekend plans" },
            memberIds: { type: "array", items: { type: "string", format: "uuid" } },
          },
        }),
        responses: {
          201: json("Created", ref("Room")),
          400: err("Invalid name or members"),
          401: unauthorized,
        },
      },
    },
    "/api/rooms/{roomId}/members/add": {
      post: {
        tags: ["Rooms"],
        summary: "Add members to a group (admin only)",
        description: "Emits `room:updated` to all members, including the new ones.",
        security: secured,
        parameters: [pathId("roomId", "Group id")],
        requestBody: body({
          type: "object",
          required: ["memberIds"],
          properties: { memberIds: { type: "array", items: { type: "string", format: "uuid" } } },
        }),
        responses: {
          200: json("Updated group", ref("Room")),
          400: err("Not admin / invalid members"),
          401: unauthorized,
        },
      },
    },
    "/api/rooms/{roomId}/members/remove": {
      post: {
        tags: ["Rooms"],
        summary: "Remove a member from a group (admin only)",
        description: "Emits `room:updated` to the rest and `room:removed` to the removed user.",
        security: secured,
        parameters: [pathId("roomId", "Group id")],
        requestBody: body({
          type: "object",
          required: ["userId"],
          properties: { userId: { type: "string", format: "uuid" } },
        }),
        responses: {
          200: json("Updated group", ref("Room")),
          400: err("Not admin / not a member"),
          401: unauthorized,
        },
      },
    },
    "/api/rooms/{roomId}/leave": {
      post: {
        tags: ["Rooms"],
        summary: "Leave a group (my messages stay)",
        security: secured,
        parameters: [pathId("roomId", "Group id")],
        responses: {
          200: json("Left", {
            type: "object",
            properties: {
              roomId: { type: "string", format: "uuid" },
              room: ref("Room"),
            },
          }),
          400: err("Not a member / not a group"),
          401: unauthorized,
        },
      },
    },
    "/api/rooms/{roomId}/rename": {
      put: {
        tags: ["Rooms"],
        summary: "Rename a group (admin only)",
        security: secured,
        parameters: [pathId("roomId", "Group id")],
        requestBody: body({
          type: "object",
          required: ["name"],
          properties: { name: { type: "string", maxLength: 50 } },
        }),
        responses: {
          200: json("Renamed group", ref("Room")),
          400: err("Not admin / invalid name"),
          401: unauthorized,
        },
      },
    },

    // ===== Room messages =====
    "/api/rooms/{roomId}/messages/send": {
      post: {
        tags: ["Room messages"],
        summary: "Send a message (REST alternative to the socket event)",
        security: secured,
        parameters: [pathId("roomId", "Room id")],
        requestBody: body({
          type: "object",
          properties: {
            text: { type: "string", maxLength: 1000, example: "Hello!" },
            attachment: {
              allOf: [ref("Attachment")],
              description: "Optional: the object returned by POST /api/uploads/attachment",
            },
          },
        }),
        responses: {
          201: json("Sent", ref("Message")),
          400: err("Empty message / not a member / invalid attachment"),
          401: unauthorized,
        },
      },
    },
    "/api/rooms/{roomId}/messages/history": {
      get: {
        tags: ["Room messages"],
        summary: "Load messages, newest page first",
        security: secured,
        parameters: [
          pathId("roomId", "Room id"),
          {
            name: "before",
            in: "query",
            required: false,
            description: "Id of the oldest message you already have. Omit for the first page.",
            schema: { type: "string", format: "uuid" },
          },
          {
            name: "limit",
            in: "query",
            required: false,
            description: "Page size (default 30, max 100)",
            schema: { type: "integer", default: 30, maximum: 100 },
          },
        ],
        responses: {
          200: json("A page of messages", ref("MessagePage")),
          400: err("Not a member"),
          401: unauthorized,
        },
      },
    },
    "/api/rooms/{roomId}/read": {
      post: {
        tags: ["Room messages"],
        summary: "Mark a room as read (I opened this chat)",
        security: secured,
        parameters: [pathId("roomId", "Room id")],
        responses: {
          200: json("Read", {
            type: "object",
            properties: {
              roomId: { type: "string", format: "uuid" },
              lastReadAt: { type: "string", format: "date-time", nullable: true, description: "null in the global room" },
            },
          }),
          400: err("Not a member"),
          401: unauthorized,
        },
      },
    },
    "/api/rooms/delivered": {
      post: {
        tags: ["Room messages"],
        summary: "Mark everything delivered (my app came online)",
        security: secured,
        responses: {
          200: json("Delivered", {
            type: "object",
            properties: {
              count: { type: "integer" },
              deliveredAt: { type: "string", format: "date-time" },
            },
          }),
          401: unauthorized,
        },
      },
    },

    // ===== Messages =====
    "/api/messages/{messageId}/edit": {
      put: {
        tags: ["Messages"],
        summary: "Edit my message",
        security: secured,
        parameters: [pathId("messageId", "Message id")],
        requestBody: body({
          type: "object",
          required: ["text"],
          properties: { text: { type: "string", maxLength: 1000 } },
        }),
        responses: {
          200: json("Edited", ref("Message")),
          400: err("Not my message / deleted / empty text"),
          401: unauthorized,
        },
      },
    },
    "/api/messages/{messageId}/delete": {
      delete: {
        tags: ["Messages"],
        summary: "Delete a message for me or for everyone",
        security: secured,
        parameters: [
          pathId("messageId", "Message id"),
          {
            name: "for",
            in: "query",
            required: true,
            description: "`me` hides it only for me; `everyone` deletes it (own messages only)",
            schema: { type: "string", enum: ["me", "everyone"] },
          },
        ],
        responses: {
          200: {
            description: "`for=everyone` returns the deleted Message; `for=me` returns `{ messageId }`",
            content: {
              "application/json": {
                schema: {
                  oneOf: [
                    ref("Message"),
                    { type: "object", properties: { messageId: { type: "string", format: "uuid" } } },
                  ],
                },
              },
            },
          },
          400: err("Missing ?for / not allowed"),
          401: unauthorized,
        },
      },
    },

    // ===== Uploads =====
    "/api/uploads/attachment": {
      post: {
        tags: ["Uploads"],
        summary: "Upload a file to Cloudinary (max 25 MB)",
        description:
          "Step 1 of sending a file: upload here, then send the returned object as `attachment` " +
          "in a message (socket or POST /api/rooms/{roomId}/messages/send).",
        security: secured,
        requestBody: {
          required: true,
          content: {
            "multipart/form-data": {
              schema: {
                type: "object",
                required: ["file"],
                properties: { file: { type: "string", format: "binary" } },
              },
            },
          },
        },
        responses: {
          201: json("Uploaded", ref("Attachment")),
          400: err("No file / file type not allowed / too large"),
          401: unauthorized,
        },
      },
    },
  },
};
