import type { AppDispatch, RootState } from "../store";
import type {
  Message,
  Room,
  RoomDeliveredEvent,
  RoomReadEvent,
  UserDeliveredEvent,
} from "@/types/chat";
import { chatApi } from "./chatApi";
import { messagePreview } from "@/lib/attachments";

// Helpers that patch the RTK Query cache when socket events arrive,
// so the UI updates in real time without refetching.
// `me` = my user id (the cache key of my queries).

const { updateQueryData, invalidateTags, selectCachedArgsForQuery } = chatApi.util;

const previewOf = (msg: Message) => ({
  ...messagePreview(msg),
  senderId: msg.sender?.id ?? null,
  senderName: msg.sender?.username ?? null,
  at: msg.createdAt,
});

/** Add a new message to its room's history and update the sidebar preview. */
export function cacheAddMessage(dispatch: AppDispatch, me: string, msg: Message) {
  dispatch(
    updateQueryData("getRoomMessages", { roomId: msg.roomId, user: me }, (draft) => {
      if (!draft.some((m) => m.id === msg.id)) draft.push(msg);
    }),
  );

  let roomKnown = false;
  dispatch(
    updateQueryData("getMyRooms", me, (draft) => {
      const room = draft.find((r) => r.id === msg.roomId);
      if (!room) return;
      roomKnown = true;
      room.lastMessage = previewOf(msg);
      room.lastMessageAt = msg.createdAt;
    }),
  );
  // A room that isn't in my sidebar yet: refetch the list.
  if (!roomKnown) dispatch(invalidateTags(["Rooms"]));
}

/** Replace an edited / deleted-for-everyone message (+ sidebar preview if it's the newest). */
export function cacheReplaceMessage(dispatch: AppDispatch, me: string, msg: Message) {
  dispatch(
    updateQueryData("getRoomMessages", { roomId: msg.roomId, user: me }, (draft) => {
      const i = draft.findIndex((m) => m.id === msg.id);
      if (i !== -1) draft[i] = msg;
    }),
  );
  dispatch(
    updateQueryData("getMyRooms", me, (draft) => {
      const room = draft.find((r) => r.id === msg.roomId);
      if (room?.lastMessage && room.lastMessage.at === msg.createdAt) {
        room.lastMessage = previewOf(msg); // replace, so an old "kind" icon doesn't stay
      }
    }),
  );
}

/**
 * Remove a message I hid ("delete for me"). The server only sends the message id,
 * so look through every room history that's in the cache.
 */
export function cacheHideMessage(messageId: string) {
  return (dispatch: AppDispatch, getState: () => RootState) => {
    for (const args of selectCachedArgsForQuery(getState(), "getRoomMessages")) {
      dispatch(
        updateQueryData("getRoomMessages", args, (draft) => draft.filter((m) => m.id !== messageId)),
      );
    }
  };
}

/** Change one member's read / delivered time in one room. */
function patchMember(
  dispatch: AppDispatch,
  me: string,
  roomId: string,
  userId: string,
  change: { lastReadAt?: string; lastDeliveredAt?: string },
) {
  dispatch(
    updateQueryData("getMyRooms", me, (draft) => {
      const member = draft.find((r) => r.id === roomId)?.members.find((m) => m.id === userId);
      if (member) Object.assign(member, change);
    }),
  );
}

/** room:read → that member has seen everything up to lastReadAt (seen also means delivered). */
export function cacheApplyRead(dispatch: AppDispatch, me: string, ev: RoomReadEvent) {
  patchMember(dispatch, me, ev.roomId, ev.userId, {
    lastReadAt: ev.lastReadAt,
    lastDeliveredAt: ev.lastReadAt,
  });
}

/** room:delivered → that member's device has received this room's messages. */
export function cacheApplyDelivered(dispatch: AppDispatch, me: string, ev: RoomDeliveredEvent) {
  patchMember(dispatch, me, ev.roomId, ev.userId, { lastDeliveredAt: ev.deliveredAt });
}

/** user:delivered → that user came online: delivered in every room I share with them. */
export function cacheApplyUserDelivered(dispatch: AppDispatch, me: string, ev: UserDeliveredEvent) {
  dispatch(
    updateQueryData("getMyRooms", me, (draft) => {
      for (const room of draft) {
        const member = room.members.find((m) => m.id === ev.userId);
        if (member) member.lastDeliveredAt = ev.deliveredAt;
      }
    }),
  );
}

/** Refetch everything (e.g. after a reconnect, in case we missed events). */
export function cacheResync(dispatch: AppDispatch) {
  dispatch(invalidateTags(["Rooms", "Messages"]));
}

/** Add a room to the sidebar, or replace it if it's already there (rename, members changed). */
export function cacheUpsertRoom(dispatch: AppDispatch, me: string, room: Room) {
  dispatch(
    updateQueryData("getMyRooms", me, (draft) => {
      const i = draft.findIndex((r) => r.id === room.id);
      if (i === -1) draft.push(room);
      else draft[i] = { ...room, lastMessage: draft[i].lastMessage }; // keep the preview we already have
    }),
  );
}

/** Remove a room from the sidebar (I left, or an admin removed me). */
export function cacheRemoveRoom(dispatch: AppDispatch, me: string, roomId: string) {
  dispatch(updateQueryData("getMyRooms", me, (draft) => draft.filter((r) => r.id !== roomId)));
}
