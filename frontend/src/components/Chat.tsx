"use client";

import { useEffect, useRef, useState } from "react";
import type {
  Attachment,
  DeleteScope,
  Message,
  Room,
  RoomDeliveredEvent,
  RoomReadEvent,
  User,
  UserDeliveredEvent,
} from "@/types/chat";
import { socket, emitAsync } from "@/lib/socket";
import { formatDay, isSameDay } from "@/lib/format";
import { getErrorMessage } from "@/lib/errors";
import { groupSubtitle, hasUnread, messageStatus, roomTitle } from "@/lib/rooms";
import { clearSession, expireSession, getSession, saveSession, SESSION_EXPIRED_EVENT, type Session } from "@/lib/auth";
import { useAppDispatch } from "@/store/hooks";
import {
  chatApi,
  useGetMyRoomsQuery,
  useGetRoomMessagesQuery,
  useLazyGetUserQuery,
  useOpenDirectRoomMutation,
  useUploadAttachmentMutation,
  useCreateGroupMutation,
  useAddGroupMembersMutation,
  useRemoveGroupMemberMutation,
  useLeaveGroupMutation,
  useRenameGroupMutation,
} from "@/store/api/chatApi";
import {
  cacheAddMessage,
  cacheApplyDelivered,
  cacheApplyRead,
  cacheApplyUserDelivered,
  cacheHideMessage,
  cacheRemoveRoom,
  cacheReplaceMessage,
  cacheResync,
  cacheUpsertRoom,
} from "@/store/api/chatCache";
import { Avatar, GlobalAvatar, GroupAvatar } from "./Avatar";
import GroupInfoPanel from "./GroupInfoPanel";
import MessageItem from "./MessageItem";
import Composer from "./Composer";
import Sidebar from "./Sidebar";
import AuthScreen from "./AuthScreen";

const NO_MESSAGES: Message[] = [];

/** Usernames are stored lowercase on the backend. */
const normalize = (name: string) => name.trim().toLowerCase();

// ---------- component ----------

export default function Chat() {
  const dispatch = useAppDispatch();

  // Who I am. The id is what everything uses; the username is only shown.
  const [user, setUser] = useState<{ id: string; username: string } | null>(null);
  const myId = user?.id ?? null;
  const username = user?.username ?? null;
  const [checkedSession, setCheckedSession] = useState(false); // avoid flashing the sign-in screen

  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null); // null = global
  const activeRoomIdRef = useRef<string | null>(null); // read inside socket listeners
  const globalRoomIdRef = useRef<string | null>(null); // global messages get no delivered/seen
  const [mobileShowChat, setMobileShowChat] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false); // group info panel
  const [unread, setUnread] = useState<Record<string, number>>({}); // keyed by roomId

  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false); // true once connected AND joined

  const bottomRef = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);

  // Restore the saved session after mount (localStorage is browser-only).
  useEffect(() => {
    const saved = getSession();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (saved) setUser({ id: saved.userId, username: saved.username });
    setCheckedSession(true);
  }, []);

  // ---------- server data (RTK Query) ----------

  // (my id is only the cache key: the server knows who I am from the token)
  const { data: rooms = [], error: roomsError } = useGetMyRoomsQuery(myId ?? "", {
    skip: !myId,
  });
  const globalRoom = rooms.find((r) => r.type === "global");
  const activeRoomId = selectedRoomId ?? globalRoom?.id ?? null;
  const activeRoom = rooms.find((r) => r.id === activeRoomId);

  const {
    currentData: history,
    isFetching,
    error: historyError,
  } = useGetRoomMessagesQuery(
    { roomId: activeRoomId ?? "", user: myId ?? "" },
    { skip: !myId || !activeRoomId },
  );
  const messages = history ?? NO_MESSAGES;
  const loading = !history && (isFetching || !activeRoomId) && !roomsError;

  const [openDirectRoom] = useOpenDirectRoomMutation();
  const [getUser] = useLazyGetUserQuery();
  const [uploadAttachment] = useUploadAttachmentMutation();
  const [createGroup] = useCreateGroupMutation();
  const [addGroupMembers] = useAddGroupMembersMutation();
  const [removeGroupMember] = useRemoveGroupMemberMutation();
  const [leaveGroup] = useLeaveGroupMutation();
  const [renameGroup] = useRenameGroupMutation();

  const fetchError = roomsError ?? historyError;
  const shownError = error ?? (fetchError ? getErrorMessage(fetchError, "Failed to load") : null);

  useEffect(() => {
    activeRoomIdRef.current = activeRoomId;
    globalRoomIdRef.current = globalRoom?.id ?? null;
  }, [activeRoomId, globalRoom?.id]);

  // ---------- real-time connection ----------

  useEffect(() => {
    if (!myId) return;
    const me = myId;

    // The server checked my token and put this socket in my channel "user:<id>".
    // It also marks everything as delivered to me (→ others get user:delivered).
    function onConnect() {
      setConnected(true);
      cacheResync(dispatch); // re-sync in case we missed messages while offline
    }
    function onDisconnect() {
      setConnected(false);
    }
    // The server refused the connection (see io.use on the backend).
    function onConnectError(err: Error) {
      if (/token|logged in/i.test(err.message)) expireSession();
    }

    function onNew(msg: Message) {
      cacheAddMessage(dispatch, me, msg);
      const fromOther = msg.sender?.id !== me;
      // Tell the server my device got it (→ double tick for the sender). No ack needed.
      if (fromOther && msg.roomId !== globalRoomIdRef.current) {
        socket.emit("room:delivered", { roomId: msg.roomId });
      }
      if (fromOther && msg.roomId !== activeRoomIdRef.current) {
        setUnread((prev) => ({ ...prev, [msg.roomId]: (prev[msg.roomId] || 0) + 1 }));
      }
    }

    function onUpdated(msg: Message) {
      cacheReplaceMessage(dispatch, me, msg);
    }

    // I deleted a message "for me" (maybe in another tab): hide it here too
    function onHidden({ messageId }: { messageId: string }) {
      dispatch(cacheHideMessage(messageId));
    }

    // Ticks: someone read / received messages → update their times in the room
    function onRead(ev: RoomReadEvent) {
      cacheApplyRead(dispatch, me, ev);
    }
    function onDelivered(ev: RoomDeliveredEvent) {
      cacheApplyDelivered(dispatch, me, ev);
    }
    function onUserDelivered(ev: UserDeliveredEvent) {
      cacheApplyUserDelivered(dispatch, me, ev);
    }

    // Groups: I was added / something changed (name, members) / I'm no longer in it
    function onRoomUpsert(room: Room) {
      cacheUpsertRoom(dispatch, me, room);
    }
    function onRoomRemoved({ roomId }: { roomId: string }) {
      cacheRemoveRoom(dispatch, me, roomId);
      // Looking at that group right now (e.g. an admin removed me): back to global
      if (activeRoomIdRef.current === roomId) {
        activeRoomIdRef.current = null;
        setSelectedRoomId(null);
        setMobileShowChat(false);
        setInfoOpen(false);
      }
    }

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onConnectError);
    socket.on("message:new", onNew);
    socket.on("message:updated", onUpdated);
    socket.on("message:hidden", onHidden);
    socket.on("room:read", onRead);
    socket.on("room:delivered", onDelivered);
    socket.on("user:delivered", onUserDelivered);
    socket.on("room:new", onRoomUpsert);
    socket.on("room:updated", onRoomUpsert);
    socket.on("room:removed", onRoomRemoved);
    socket.connect();

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onConnectError);
      socket.off("message:new", onNew);
      socket.off("message:updated", onUpdated);
      socket.off("message:hidden", onHidden);
      socket.off("room:read", onRead);
      socket.off("room:delivered", onDelivered);
      socket.off("user:delivered", onUserDelivered);
      socket.off("room:new", onRoomUpsert);
      socket.off("room:updated", onRoomUpsert);
      socket.off("room:removed", onRoomRemoved);
      socket.disconnect();
      setConnected(false);
    };
  }, [myId, dispatch]);

  // Token rejected by the API or socket: drop back to the sign-in screen.
  useEffect(() => {
    const onExpired = () => {
      handleLogout();
      setError(null);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  });

  // Seen: while this chat is actually on screen, tell the server (→ blue ticks for the sender).
  // Runs again when new messages arrive and when I come back to the tab.
  useEffect(() => {
    if (!myId || !connected || !activeRoom || activeRoom.type === "global") return;
    const me = myId;
    const room = activeRoom;

    function markSeen() {
      if (document.visibilityState !== "visible") return; // tab in background
      // On desktop the chat is always on screen; on a phone only after opening a room
      const desktop = window.matchMedia("(min-width: 48rem)").matches; // Tailwind md
      if (!desktop && !mobileShowChat) return; // phone is showing the room list
      // Something newer than my lastReadAt? Tell the server I've read the room.
      // Everyone (incl. me) gets room:read back, which moves my lastReadAt → no repeat.
      if (hasUnread(messages, room, me)) socket.emit("room:read", { roomId: room.id });
    }

    markSeen();
    document.addEventListener("visibilitychange", markSeen);
    return () => document.removeEventListener("visibilitychange", markSeen);
  }, [myId, connected, activeRoom, messages, mobileShowChat]);

  // Scroll to bottom when messages are added; jump instantly when switching rooms.
  useEffect(() => {
    if (messages.length > lastCount.current) {
      bottomRef.current?.scrollIntoView({ behavior: lastCount.current === 0 ? "auto" : "smooth" });
    }
    lastCount.current = messages.length;
  }, [messages]);

  // ---------- actions ----------

  function selectRoom(roomId: string) {
    setMobileShowChat(true);
    setInfoOpen(false);
    setUnread((prev) => ({ ...prev, [roomId]: 0 }));
    if (roomId === activeRoomId) return;
    activeRoomIdRef.current = roomId;
    setSelectedRoomId(roomId);
    lastCount.current = 0;
  }

  /** Open (or create) a DM with this user id and switch to it. Throws on failure. */
  async function openDmWith(userId: string) {
    if (!myId) return;
    const room = await openDirectRoom({ user: myId, userId }).unwrap();
    selectRoom(room.id);
  }

  /** "New chat" box: look the username up (404 = doesn't exist), then open the DM. */
  async function startDm(other: string) {
    const found = await getUser(normalize(other), true).unwrap(); // true = reuse a cached answer
    await openDmWith(found.id);
  }

  /** Tap a name in a chat / member list → DM with them. */
  async function openDmFromUser(other: User) {
    if (other.id === myId) return;
    try {
      await openDmWith(other.id);
    } catch (err) {
      setError(getErrorMessage(err, "Could not open chat"));
    }
  }

  // ---------- groups ----------
  // Each one throws on failure so the dialog / panel can show the error.
  // The response updates this tab right away; socket events update other tabs and members.

  async function handleCreateGroup(name: string, members: User[]) {
    if (!myId) return;
    const room = await createGroup({ name, memberIds: members.map((m) => m.id) }).unwrap();
    cacheUpsertRoom(dispatch, myId, room);
    selectRoom(room.id);
  }

  async function handleAddMembers(users: User[]) {
    if (!myId || !activeRoomId) return;
    const memberIds = users.map((u) => u.id);
    const room = await addGroupMembers({ roomId: activeRoomId, memberIds }).unwrap();
    cacheUpsertRoom(dispatch, myId, room);
  }

  async function handleRemoveMember(userId: string) {
    if (!myId || !activeRoomId) return;
    const room = await removeGroupMember({ roomId: activeRoomId, userId }).unwrap();
    cacheUpsertRoom(dispatch, myId, room);
  }

  async function handleRenameGroup(name: string) {
    if (!myId || !activeRoomId) return;
    const room = await renameGroup({ roomId: activeRoomId, name }).unwrap();
    cacheUpsertRoom(dispatch, myId, room);
  }

  async function handleLeaveGroup() {
    if (!myId || !activeRoomId) return;
    const roomId = activeRoomId;
    await leaveGroup(roomId).unwrap();
    setInfoOpen(false);
    activeRoomIdRef.current = null;
    setSelectedRoomId(null); // back to the global chat
    setMobileShowChat(false);
    cacheRemoveRoom(dispatch, myId, roomId);
  }

  function handleAuthed(session: Session) {
    saveSession(session);
    setError(null);
    setUser({ id: session.userId, username: session.username });
  }

  function handleLogout() {
    clearSession();
    setUser(null);
    setUnread({});
    activeRoomIdRef.current = null;
    setSelectedRoomId(null);
    setMobileShowChat(false);
    dispatch(chatApi.util.resetApiState()); // drop the previous user's cached data
  }

  /**
   * Send a message. With a file it's 2 steps:
   * 1. upload it to Cloudinary (POST /uploads/attachment) → Attachment info
   * 2. send { roomId, text, attachment } over the socket → everyone in the room gets it live
   */
  async function handleSend(value: string, file?: File) {
    if (!myId || !activeRoomId) return false;
    const roomId = activeRoomId; // keep the room even if the user switches while uploading
    try {
      let attachment: Attachment | undefined;
      if (file) attachment = await uploadAttachment(file).unwrap();
      const { message } = await emitAsync<{ message: Message }>("message:send", {
        roomId,
        text: value,
        attachment,
      });
      cacheAddMessage(dispatch, myId, message); // others (and my other tabs) get message:new
      setError(null);
      return true;
    } catch (err) {
      setError(getErrorMessage(err, file ? "Failed to send file" : "Failed to send"));
      return false;
    }
  }

  async function handleEdit(id: string, value: string) {
    if (!myId) return false;
    try {
      const { message } = await emitAsync<{ message: Message }>("message:edit", {
        messageId: id,
        text: value,
      });
      cacheReplaceMessage(dispatch, myId, message);
      return true;
    } catch (err) {
      setError(getErrorMessage(err, "Failed to update"));
      return false;
    }
  }

  async function handleDelete(id: string, scope: DeleteScope) {
    if (!myId) return;
    try {
      if (scope === "everyone") {
        // server keeps a placeholder: replace the bubble, everyone gets message:updated
        const { message } = await emitAsync<{ message: Message }>("message:delete", { messageId: id });
        cacheReplaceMessage(dispatch, myId, message);
      } else {
        // hidden only for me: drop it here (my other tabs get message:hidden)
        await emitAsync<{ messageId: string }>("message:hide", { messageId: id });
        dispatch(cacheHideMessage(id));
      }
    } catch (err) {
      setError(getErrorMessage(err, "Failed to delete"));
    }
  }

  // ---------- sign-in / register ----------

  if (!checkedSession) return <main className="flex-1 bg-ink" />;
  if (!myId || !username) return <AuthScreen onAuthed={handleAuthed} />;

  // ---------- main layout ----------

  const isGlobal = !activeRoom || activeRoom.type === "global";
  const isGroup = activeRoom?.type === "group";
  const title = activeRoom ? roomTitle(activeRoom, myId) : "Global chat";
  const roomAvatar = isGlobal ? <GlobalAvatar /> : isGroup ? <GroupAvatar name={title} /> : <Avatar name={title} />;
  const subtitle = isGlobal
    ? "Everyone · tap a name to message them privately"
    : isGroup && activeRoom
      ? groupSubtitle(activeRoom, myId)
      : "Private conversation";

  return (
    <main className="flex flex-1 bg-stone-100">
      <div className="flex h-dvh w-full overflow-hidden bg-white">
        <Sidebar
          myId={myId}
          username={username}
          rooms={rooms}
          activeRoomId={activeRoomId}
          unread={unread}
          connected={connected}
          onSelectRoom={selectRoom}
          onStartDm={startDm}
          onCreateGroup={handleCreateGroup}
          onLogout={handleLogout}
          className={`w-full md:w-80 md:shrink-0 lg:w-96 ${mobileShowChat ? "hidden md:flex" : "flex"}`}
        />

        <section className={`min-w-0 flex-1 flex-col ${mobileShowChat ? "flex" : "hidden md:flex"}`}>
          {/* Chat header */}
          <header className="flex items-center gap-3 border-b border-stone-200 bg-white px-4 py-3">
            <button
              onClick={() => setMobileShowChat(false)}
              className="-ml-1 rounded-full p-1.5 text-stone-700 hover:bg-stone-100 md:hidden"
              title="Back"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-5 w-5">
                <path d="m15 18-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            {/* In a group, the avatar + title open the group info panel */}
            <button
              type="button"
              onClick={() => isGroup && setInfoOpen(true)}
              disabled={!isGroup}
              className={`-my-1 flex min-w-0 flex-1 items-center gap-3 rounded-xl py-1 pr-2 text-left ${
                isGroup ? "transition hover:bg-stone-50" : "cursor-default"
              }`}
            >
              {roomAvatar}
              <div className="min-w-0 flex-1">
                <h2 className="truncate font-semibold text-stone-800">{title}</h2>
                <p className="truncate text-xs text-stone-500">{subtitle}</p>
              </div>
            </button>
            {isGroup && (
              <button
                onClick={() => setInfoOpen(true)}
                title="Group info"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-stone-700 transition hover:bg-stone-100 hover:text-stone-900"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-5 w-5">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 11v5M12 8h.01" strokeLinecap="round" />
                </svg>
              </button>
            )}
          </header>

          {!connected && (
            <div className="bg-amber-50 px-4 py-1.5 text-center text-xs font-medium text-amber-700">
              Connecting…
            </div>
          )}
          {shownError && (
            <div className="flex items-center justify-between bg-red-50 px-4 py-1.5 text-xs text-red-700">
              <span>{shownError}</span>
              <button onClick={() => setError(null)} className="font-semibold hover:underline">
                Dismiss
              </button>
            </div>
          )}

          {/* Messages */}
          <div className="chat-bg flex-1 overflow-y-auto px-3 py-4 sm:px-6">
            {loading && (
              <div className="flex justify-center pt-10">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-accent-200 border-t-accent-600" />
              </div>
            )}

            {!loading && messages.length === 0 && (
              <div className="mx-auto mt-16 max-w-xs p-6 text-center">
                <div className="mb-3 flex justify-center">{roomAvatar}</div>
                <p className="font-medium text-stone-700">
                  {isGlobal ? "No messages yet" : isGroup ? `Welcome to ${title}` : `Start chatting with ${title}`}
                </p>
                <p className="mt-1 text-sm text-stone-500">
                  {isGlobal
                    ? "Nothing here yet. Say something."
                    : isGroup
                      ? `${activeRoom?.members.length ?? 0} members · send the first message`
                      : "Messages here are only visible to you two."}
                </p>
                {isGroup && (
                  <button
                    onClick={() => setInfoOpen(true)}
                    className="mt-3 rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                  >
                    View members
                  </button>
                )}
              </div>
            )}

            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const newDay = !prev || !isSameDay(prev.createdAt, m.createdAt);
              const showSender = newDay || prev.sender?.id !== m.sender?.id;
              const mine = !!m.sender && m.sender.id === myId;
              return (
                <div key={m.id}>
                  {newDay && (
                    <div className="my-4 flex justify-center">
                      <span className="rounded-md bg-stone-200/70 px-2.5 py-0.5 text-[11px] font-medium text-stone-600">
                        {formatDay(m.createdAt)}
                      </span>
                    </div>
                  )}
                  <MessageItem
                    message={m}
                    mine={mine}
                    status={mine ? messageStatus(m, activeRoom) : undefined}
                    showSender={showSender}
                    showNames={isGlobal || isGroup}
                    onOpenDm={(sender) => void openDmFromUser(sender)}
                    onEdit={handleEdit}
                    onDelete={handleDelete}
                  />
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>

          <Composer
            key={activeRoomId ?? "none"}
            placeholder={isGlobal ? "Message everyone…" : `Message ${title}…`}
            disabled={!connected || !activeRoomId}
            onSend={handleSend}
            onError={setError}
          />
        </section>
      </div>

      {infoOpen && isGroup && activeRoom && (
        <GroupInfoPanel
          room={activeRoom}
          me={myId}
          onClose={() => setInfoOpen(false)}
          onAddMembers={handleAddMembers}
          onRemoveMember={handleRemoveMember}
          onRename={handleRenameGroup}
          onLeave={handleLeaveGroup}
          onMessage={(member) => void openDmFromUser(member)}
        />
      )}
    </main>
  );
}
