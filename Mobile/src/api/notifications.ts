// src/api/notifications.ts — push token is a STRING passed in by the (lazy) hook; this file never
// imports expo-notifications. Adds normalizeNotification (server wire -> safe AppNotification) and
// derives hasMore from the server's pagination (the old cast to {hasMore} was always undefined). [C5]
import { api } from "./client";
import { isObjectId } from "../utils/media";
import type {
  AppNotification,
  NotificationType,
  ServerNotification,
} from "../types/notification";

const CTRL_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g;
const str = (v: unknown, max: number): string =>
  typeof v === "string" ? v.replace(CTRL_RE, "").trim().slice(0, max) : "";
const TYPES: NotificationType[] = [
  "like",
  "match",
  "message",
  "comment",
  "reaction",
  "profile_view",
  "follow",
  "system",
  "marketing",
  "premium",
];
const asType = (v: unknown): NotificationType =>
  TYPES.includes(v as NotificationType) ? (v as NotificationType) : "system";

// Coerce an untrusted server item into a flat, string-safe view. Validates every id with isObjectId,
// caps every string, maps message->body / isRead->read, and NEVER reads a deepLink for routing. [C4]
export function normalizeNotification(raw: any): AppNotification {
  const n = (raw || {}) as Partial<ServerNotification>;
  const sender = n.sender && typeof n.sender === "object" ? n.sender : null;
  const meta = n.metadata && typeof n.metadata === "object" ? n.metadata : {};
  const actorId =
    (typeof sender?._id === "string" && isObjectId(sender._id) && sender._id) ||
    (typeof meta.actorId === "string" &&
      isObjectId(meta.actorId) &&
      meta.actorId) ||
    undefined;
  const photos = Array.isArray(sender?.photos) ? sender!.photos : [];
  const primary = photos.find((p) => p?.isPrimary) || photos[0];
  return {
    _id:
      typeof n._id === "string" && n._id
        ? n._id
        : `tmp-${Math.random().toString(36).slice(2, 10)}`,
    type: asType(n.type),
    title: str(n.title, 100),
    body: str(n.message, 500),
    read: !!n.isRead,
    createdAt:
      typeof n.createdAt === "string" ? n.createdAt : new Date().toISOString(),
    actorId,
    actorName: sender?.name ? str(sender.name, 120) : undefined,
    entityId:
      typeof meta.entityId === "string" && isObjectId(meta.entityId)
        ? meta.entityId
        : undefined,
    conversationId:
      typeof meta.conversationId === "string" && isObjectId(meta.conversationId)
        ? meta.conversationId
        : undefined,
    avatarUrl:
      primary && typeof primary.url === "string" ? primary.url : undefined,
  };
}

export async function listNotifications(page = 1, limit = 20) {
  const { data } = await api.get("/api/notifications", {
    params: { page, limit },
  });
  const d: any = (data as any)?.data ?? data; // tolerate {..} or {data:{..}} envelope
  const rawList = Array.isArray(d?.notifications) ? d.notifications : [];
  return {
    notifications: rawList.map(normalizeNotification),
    hasMore: !!d?.pagination?.hasNextPage, // [C5] was always undefined before
    unreadCount: Number(d?.unreadCount) || 0,
  };
}

export async function markRead(id: string) {
  if (!isObjectId(id)) throw new Error("bad id");
  const { data } = await api.patch(`/api/notifications/${id}/read`);
  return data;
}
export async function markAllRead() {
  const { data } = await api.patch("/api/notifications/read-all");
  return data;
}
export async function deleteNotification(id: string) {
  if (!isObjectId(id)) throw new Error("bad id");
  const { data } = await api.delete(`/api/notifications/${id}`);
  return data;
}
export async function deleteAllNotifications() {
  const { data } = await api.delete("/api/notifications");
  return data;
}
export async function registerPushToken(
  token: string,
  platform: "ios" | "android",
) {
  if (typeof token !== "string" || !token) throw new Error("bad token");
  const { data } = await api.post("/api/notifications/push-token", {
    token,
    platform,
  });
  return data;
}
export async function unregisterPushToken(token: string) {
  const { data } = await api.delete("/api/notifications/push-token", {
    data: { token },
  });
  return data;
}

// GET the live unread count (server controller getUnreadCount -> { success, count }). Path MUST match
// server/routes/notification.routes.js (V2); a wrong path is a LOUD 404, never a silent wrong badge.
// Defensive envelope (data?.data ?? data) so {count} or {data:{count}} both work.
export async function getUnreadCount(): Promise<{ count: number }> {
  const { data } = await api.get("/api/notifications/unread");
  const d: any = (data as any)?.data ?? data;
  return { count: Number(d?.count) || 0 };
}
