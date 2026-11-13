import mongoose from "mongoose";
import Notification from "../models/Notification.js";
import MobilePushToken from "../models/MobilePushToken.js";
import { getIO } from "../sockets/socket.js";
import { logAudit } from "../utils/auditLogger.js";

// Expo push tokens look like ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]. Validate by shape so this
// route needs NO expo-server-sdk import (the sender in utils/push.js owns that dependency).
const EXPO_TOKEN_RE = /^ExponentPushToken\[[\w-]{8,}\]$/;
const PUSH_PLATFORMS = new Set(["ios", "android"]);

const NOTIFICATIONS_PER_PAGE = 20;
const MAX_LIMIT = 100;
const MAX_RETAINED_NOTIFICATIONS = 100;
const MAX_PAGE = 50; // [S2] retention is 100, so pages past ~5 are empty anyway; clamping bounds skip cost

const VALID_TYPES = [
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

const safeLogAudit = async (req, action, metadata) => {
  try {
    await logAudit(req, action, metadata);
  } catch {
    /* silent */
  }
};

const emitNotificationUpdate = (userId, payload = {}) => {
  const io = getIO();
  if (io)
    io.to(`user:${userId.toString()}`).emit("notifications_changed", payload);
};

// ── [S3] WHITELIST PROJECTION (replaces the old `{...notification}` doc-spread) ──
// The schema's `metadata` is Map<Mixed> (arbitrary by design). Spreading the doc shipped recipient,
// expiresAt, __v and the WHOLE metadata map to every client; if any writer ever stows an internal key
// it leaks. So we build an explicit object and allowlist+validate metadata ids SERVER-SIDE, so the
// client receives already-safe routing ids and nothing else. deepLink is intentionally NOT emitted
// (routing must be by validated type+ids, never a server/attacker URL -> open-redirect prevented).
const META_ID_KEYS = ["entityId", "conversationId", "actorId"];
const META_STR_KEYS = ["targetType"];
const OID_RE = /^[a-f\d]{24}$/i;

const projectSender = (s) =>
  s && typeof s === "object"
    ? {
        _id: String(s._id ?? ""),
        name: typeof s.name === "string" ? s.name.slice(0, 120) : "",
        photos: Array.isArray(s.photos)
          ? s.photos
              .map((p) => ({
                url: typeof p?.url === "string" ? p.url : "",
                isPrimary: !!p?.isPrimary,
              }))
              .filter((x) => x.url) // drop publicId/width/height (internal) and empty urls
          : [],
      }
    : null;

const projectMetadata = (m) => {
  const src =
    m instanceof Map
      ? Object.fromEntries(m)
      : m && typeof m === "object"
        ? m
        : {};
  const out = {};
  for (const k of META_ID_KEYS) {
    const v = src[k];
    if (typeof v === "string" && OID_RE.test(v)) out[k] = v; // only well-formed ObjectIds survive
  }
  for (const k of META_STR_KEYS) {
    const v = src[k];
    if (typeof v === "string") out[k] = v.slice(0, 60);
  }
  return out;
};

const projectNotification = (n) => {
  if (!n) return null;
  return {
    _id: String(n._id ?? ""),
    type:
      typeof n.type === "string" && VALID_TYPES.includes(n.type)
        ? n.type
        : "system",
    title: typeof n.title === "string" ? n.title.slice(0, 100) : "",
    message: typeof n.message === "string" ? n.message.slice(0, 500) : "",
    isRead: !!n.isRead,
    readAt: n.readAt ?? null,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt ?? null,
    sender: projectSender(n.sender),
    metadata: projectMetadata(n.metadata),
    // recipient / expiresAt / __v / arbitrary metadata are DELIBERATELY omitted [S3]
  };
};

// GET ALL NOTIFICATIONS
export const getNotifications = async (req, res, next) => {
  try {
    const currentUserId = req.user._id;
    let page = parseInt(req.query.page, 10);
    if (!Number.isFinite(page) || page < 1) page = 1;
    page = Math.min(page, MAX_PAGE); // [S2] bound deep pagination
    let limit = parseInt(req.query.limit, 10);
    if (!Number.isFinite(limit) || limit < 1) limit = NOTIFICATIONS_PER_PAGE;
    limit = Math.min(limit, MAX_LIMIT);
    const skip = (page - 1) * limit; // now bounded by MAX_PAGE*MAX_LIMIT
    const typeFilter = req.query.type;

    if (typeFilter && !VALID_TYPES.includes(typeFilter)) {
      return res.status(400).json({
        success: false,
        message: `Invalid type. Must be one of: ${VALID_TYPES.join(", ")}`,
      });
    }

    const query = { recipient: currentUserId }; // scoped: no IDOR
    if (typeFilter) query.type = typeFilter;

    const [notifications, total, unreadCount] = await Promise.all([
      Notification.find(query)
        .populate("sender", "name photos")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Notification.countDocuments(query),
      Notification.countDocuments({ recipient: currentUserId, isRead: false }),
    ]);

    const formattedNotifications = notifications.map(projectNotification); // [S3]

    if (typeof Notification.cleanupOldNotifications === "function") {
      Notification.cleanupOldNotifications(
        currentUserId,
        MAX_RETAINED_NOTIFICATIONS,
      ).catch(() => {});
    }

    res.status(200).json({
      success: true,
      notifications: formattedNotifications,
      unreadCount,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasNextPage: page * limit < total,
      },
    });
  } catch (error) {
    next(error);
  }
};

// MARK ALL AS READ
export const markAllAsRead = async (req, res, next) => {
  try {
    const result = await Notification.updateMany(
      { recipient: req.user._id, isRead: false },
      { $set: { isRead: true, readAt: new Date() } },
    );
    emitNotificationUpdate(req.user._id, {
      action: "mark_all_read",
      count: result.modifiedCount,
    });
    await safeLogAudit(req, "notifications_marked_read", {
      count: result.modifiedCount,
    });
    res
      .status(200)
      .json({
        success: true,
        message: "All notifications marked as read",
        count: result.modifiedCount,
      });
  } catch (error) {
    next(error);
  }
};

// MARK SINGLE AS READ — [S4] idempotent: 404 only if not owned/exists; 200 no-op if already read
export const markAsRead = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid notification ID" });
    }
    const existing = await Notification.findOne({
      _id: id,
      recipient: req.user._id,
    }).lean(); // scoped
    if (!existing) {
      return res
        .status(404)
        .json({ success: false, message: "Notification not found" });
    }
    if (existing.isRead) {
      // already read -> success no-op, NO emit, so a double-tap can't 404-loop the client [S4]
      return res
        .status(200)
        .json({
          success: true,
          message: "Already read",
          notification: projectNotification(existing),
        });
    }
    const updated = await Notification.findOneAndUpdate(
      { _id: id, recipient: req.user._id },
      { $set: { isRead: true, readAt: existing.readAt ?? new Date() } },
      { new: true },
    ).lean();
    emitNotificationUpdate(req.user._id, {
      action: "mark_read",
      notificationId: id,
    });
    res
      .status(200)
      .json({
        success: true,
        message: "Notification marked as read",
        notification: projectNotification(updated),
      });
  } catch (error) {
    next(error);
  }
};

// DELETE SINGLE
export const deleteNotification = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid notification ID" });
    }
    const notification = await Notification.findOneAndDelete({
      _id: id,
      recipient: req.user._id,
    }); // scoped
    if (!notification)
      return res
        .status(404)
        .json({ success: false, message: "Notification not found" });
    emitNotificationUpdate(req.user._id, {
      action: "delete",
      notificationId: id,
    });
    await safeLogAudit(req, "notification_deleted", {
      notificationId: id,
      type: notification.type,
    });
    res.status(200).json({ success: true, message: "Notification deleted" });
  } catch (error) {
    next(error);
  }
};

// DELETE ALL
export const deleteAllNotifications = async (req, res, next) => {
  try {
    const result = await Notification.deleteMany({ recipient: req.user._id }); // scoped
    emitNotificationUpdate(req.user._id, {
      action: "clear_all",
      count: result.deletedCount,
    });
    await safeLogAudit(req, "all_notifications_deleted", {
      count: result.deletedCount,
    });
    res
      .status(200)
      .json({
        success: true,
        message: "All notifications deleted",
        count: result.deletedCount,
      });
  } catch (error) {
    next(error);
  }
};

// GET UNREAD COUNT
export const getUnreadCount = async (req, res, next) => {
  try {
    const unreadCount = await Notification.countDocuments({
      recipient: req.user._id,
      isRead: false,
    });
    res.status(200).json({ success: true, count: unreadCount });
  } catch (error) {
    next(error);
  }
};

// ── MOBILE PUSH-TOKEN LIFECYCLE (H1) ──
// Bind to the AUTHENTICATED user (req.user._id), never a body userId, and validate format+platform
// before any write. Upsert re-points a token to the current user on login switch (so a device that
// logs out of A into B stops delivering A's pushes). The token is a device credential: never logged.
export const registerPushToken = async (req, res, next) => {
  try {
    const { token, platform } = req.body || {};
    if (typeof token !== "string" || !EXPO_TOKEN_RE.test(token))
      return res.status(400).json({ success: false, message: "Invalid push token" });
    if (!PUSH_PLATFORMS.has(platform))
      return res.status(400).json({ success: false, message: "Invalid platform" });
    await MobilePushToken.updateOne(
      { token },
      {
        $set: {
          user: req.user._id,
          platform,
          isActive: true,
          lastFailureAt: null,
          failureReason: null,
        },
        $setOnInsert: { token },
      },
      { upsert: true },
    );
    res.status(200).json({ success: true });
  } catch (error) {
    next(error);
  }
};

// Scope by req.user._id so one user cannot deactivate another's token by guessing it.
export const unregisterPushToken = async (req, res, next) => {
  try {
    const { token } = req.body || {};
    if (typeof token === "string" && token)
      await MobilePushToken.updateOne(
        { token, user: req.user._id },
        { $set: { isActive: false } },
      );
    res.status(200).json({ success: true });
  } catch (error) {
    next(error);
  }
};
