// The SERVER is the source of truth (server/models/Notification.js enum + the controller's
// projectNotification output). The old union (call/verification) and field names (body/read/flat
// actorId/deepLink) did NOT match the wire, so the screen rendered undefined and mis-routed. [C4]

// Exact server enum (10 values). A DB doc cannot store anything else, so call/verification were lies.
export type NotificationType =
  | "like"
  | "match"
  | "message"
  | "comment"
  | "reaction"
  | "profile_view"
  | "follow"
  | "system"
  | "marketing"
  | "premium";

// What the server ACTUALLY sends per item (controllers/notification.controller.js projectNotification).
export interface ServerNotification {
  _id: string;
  type: NotificationType;
  title: string;
  message: string; // NOT "body"
  isRead: boolean; // NOT "read"
  readAt: string | null;
  createdAt: string;
  updatedAt: string | null;
  sender: {
    _id: string;
    name: string;
    photos: Array<{ url: string; isPrimary?: boolean }>;
  } | null; // null for system/marketing/premium
  metadata: {
    entityId?: string;
    conversationId?: string;
    actorId?: string;
    targetType?: string;
  };
  // recipient/expiresAt/__v/arbitrary metadata are NOT sent (server-side whitelist, S3).
  // deepLink is intentionally NEVER sent/used for routing (open-redirect prevention).
}

// The normalized VIEW shape the screen renders (flat, string-safe, ids validated by the api normalizer).
export interface AppNotification {
  _id: string;
  type: NotificationType;
  title: string;
  body: string; // mapped from server.message
  read: boolean; // mapped from server.isRead
  createdAt: string;
  actorId?: string; // validated ObjectId (from sender._id or metadata.actorId)
  actorName?: string;
  entityId?: string; // validated ObjectId
  conversationId?: string; // validated ObjectId
  avatarUrl?: string; // primary sender photo url (gated downstream by the media util)
}
