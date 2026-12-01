import {
  createApi,
  fetchBaseQuery,
  type BaseQueryFn,
  type FetchArgs,
  type FetchBaseQueryError,
} from "@reduxjs/toolkit/query/react";
import type { Attachment, DeleteScope, Message, MessagePage, Room, User } from "@/types/chat";
import { API_BASE_URL } from "@/config/env";
import { expireSession, getSession, type Session } from "@/lib/auth";

// What the backend sends after login/register
type AuthResponse = { token: string; user: { id: string; username: string } };

// Turn the server's answer into the Session shape the rest of the app uses
const toSession = (res: AuthResponse): Session => ({
  token: res.token,
  userId: res.user.id,
  username: res.user.username,
});

const rawBaseQuery = fetchBaseQuery({
  baseUrl: API_BASE_URL, // one base URL for every API call
  // Runs before every request: attach "Authorization: Bearer <token>"
  prepareHeaders: (headers) => {
    const token = getSession()?.token;
    if (token) headers.set("Authorization", `Bearer ${token}`);
    return headers;
  },
});

// If the server says our token is missing/expired (401), log out, except on the
// sign-in / register calls themselves, where 401 just means "wrong password".
const baseQuery: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = async (
  args,
  api,
  extra,
) => {
  const result = await rawBaseQuery(args, api, extra);
  const url = typeof args === "string" ? args : args.url;
  if (result.error?.status === 401 && !url.startsWith("auth/")) expireSession();
  return result;
};

// NOTE: the backend now reads "who am I" from the token. Some endpoints still take
// `user` as an argument, but only so RTK Query keeps a separate cache per user;
// it is NOT sent to the server.
export const chatApi = createApi({
  reducerPath: "chatApi",
  baseQuery,
  tagTypes: ["Rooms", "Messages"],
  endpoints: (build) => ({
    // ---------- Auth ----------

    // POST /auth/register  → { token, user: { id, username } }
    register: build.mutation<Session, { username: string; email: string; password: string }>({
      query: (body) => ({ url: "auth/register", method: "POST", body }),
      transformResponse: toSession,
    }),

    // POST /auth/login  (identifier = username or email)  → { token, user: { id, username } }
    login: build.mutation<Session, { identifier: string; password: string }>({
      query: (body) => ({ url: "auth/login", method: "POST", body }),
      transformResponse: toSession,
    }),

    // ---------- Users ----------

    // GET /users/:username  → { id, username, lastSeen }, 404 if the user doesn't exist
    getUser: build.query<User, string>({
      query: (username) => `users/${encodeURIComponent(username)}`,
    }),

    // ---------- Rooms ----------

    // GET /rooms/my-rooms  → [globalRoom, ...rooms I'm a member of]
    // (arg = my username, used only as the cache key)
    getMyRooms: build.query<Room[], string>({
      query: () => "rooms/my-rooms",
      providesTags: ["Rooms"],
    }),

    // POST /rooms/direct/open  body: { userId }  → existing or newly created DM room
    // (user = my id, only used to find my sidebar cache)
    openDirectRoom: build.mutation<Room, { user: string; userId: string }>({
      query: ({ userId }) => ({ url: "rooms/direct/open", method: "POST", body: { userId } }),
      // Put the room straight into the sidebar cache, so it shows instantly.
      async onQueryStarted({ user }, { dispatch, queryFulfilled }) {
        try {
          const { data: room } = await queryFulfilled;
          dispatch(
            chatApi.util.updateQueryData("getMyRooms", user, (draft) => {
              if (!draft.some((r) => r.id === room.id)) draft.push(room);
            }),
          );
        } catch {
          /* error is handled by the caller via .unwrap() */
        }
      },
    }),

    // ---------- Groups ----------
    // The sidebar is updated from the response (in Chat.tsx) AND from socket
    // events (room:new / room:updated / room:removed), so all tabs stay in sync.

    // POST /rooms/group/create  body: { name, memberIds }  → the new group room (I'm its admin)
    createGroup: build.mutation<Room, { name: string; memberIds: string[] }>({
      query: (body) => ({ url: "rooms/group/create", method: "POST", body }),
    }),

    // POST /rooms/:roomId/members/add  (admin)
    addGroupMembers: build.mutation<Room, { roomId: string; memberIds: string[] }>({
      query: ({ roomId, memberIds }) => ({
        url: `rooms/${roomId}/members/add`,
        method: "POST",
        body: { memberIds },
      }),
    }),

    // POST /rooms/:roomId/members/remove  (admin)
    removeGroupMember: build.mutation<Room, { roomId: string; userId: string }>({
      query: ({ roomId, userId }) => ({
        url: `rooms/${roomId}/members/remove`,
        method: "POST",
        body: { userId },
      }),
    }),

    // POST /rooms/:roomId/leave  → { roomId, room }  (my messages stay in the group)
    leaveGroup: build.mutation<{ roomId: string; room: Room }, string>({
      query: (roomId) => ({ url: `rooms/${roomId}/leave`, method: "POST" }),
    }),

    // PUT /rooms/:roomId/rename  (admin)
    renameGroup: build.mutation<Room, { roomId: string; name: string }>({
      query: ({ roomId, name }) => ({ url: `rooms/${roomId}/rename`, method: "PUT", body: { name } }),
    }),

    // GET /rooms/:roomId/messages/history  → { messages, hasMore }  (user = cache key only)
    // We keep just the messages array in the cache (newest page, oldest → newest).
    getRoomMessages: build.query<Message[], { roomId: string; user: string }>({
      query: ({ roomId }) => ({ url: `rooms/${roomId}/messages/history`, params: { limit: 100 } }),
      transformResponse: (page: MessagePage) => page.messages,
      providesTags: (_res, _err, { roomId }) => [{ type: "Messages", id: roomId }],
    }),

    // POST /rooms/:roomId/messages/send
    // (REST alternative; the UI sends over the socket so others get it in real time)
    sendRoomMessage: build.mutation<
      Message,
      { roomId: string; text?: string; attachment?: Attachment }
    >({
      query: ({ roomId, text, attachment }) => ({
        url: `rooms/${roomId}/messages/send`,
        method: "POST",
        body: { text: text ?? "", attachment },
      }),
      invalidatesTags: (_res, _err, { roomId }) => [{ type: "Messages", id: roomId }, "Rooms"],
    }),

    // ---------- Messages ----------
    // (REST alternatives: the UI uses the socket events so everyone sees it live)

    // PUT /messages/:messageId/edit  (only the author)
    editMessage: build.mutation<Message, { messageId: string; text: string }>({
      query: ({ messageId, text }) => ({
        url: `messages/${messageId}/edit`,
        method: "PUT",
        body: { text },
      }),
      invalidatesTags: (res) => (res ? [{ type: "Messages", id: res.roomId }] : []),
    }),

    // DELETE /messages/:messageId/delete?for=me|everyone
    // "me" = hide for me (any message), "everyone" = sender only, leaves a placeholder
    deleteMessage: build.mutation<
      { messageId: string } | Message,
      { messageId: string; roomId: string; scope: DeleteScope }
    >({
      query: ({ messageId, scope }) => ({
        url: `messages/${messageId}/delete`,
        method: "DELETE",
        params: { for: scope },
      }),
      invalidatesTags: (_res, _err, { roomId }) => [{ type: "Messages", id: roomId }],
    }),

    // ---------- Uploads ----------

    // POST /uploads/attachment  form-data: file  → Attachment (Cloudinary info)
    // Sending a file is 2 steps: upload it here, then send the returned
    // object with socket "message:send" so everyone gets it in real time.
    uploadAttachment: build.mutation<Attachment, File>({
      query: (file) => {
        const form = new FormData();
        form.append("file", file); // must be "file", same as multer's .single("file")
        // No Content-Type header: the browser sets multipart/form-data + boundary itself
        return { url: "uploads/attachment", method: "POST", body: form };
      },
    }),
  }),
});

export const {
  useRegisterMutation,
  useLoginMutation,
  useGetUserQuery,
  useLazyGetUserQuery,
  useGetMyRoomsQuery,
  useOpenDirectRoomMutation,
  useGetRoomMessagesQuery,
  useSendRoomMessageMutation,
  useEditMessageMutation,
  useDeleteMessageMutation,
  useUploadAttachmentMutation,
  useCreateGroupMutation,
  useAddGroupMembersMutation,
  useRemoveGroupMemberMutation,
  useLeaveGroupMutation,
  useRenameGroupMutation,
} = chatApi;
