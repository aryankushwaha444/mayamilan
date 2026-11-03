import mongoose from "mongoose";
import Notification from "../models/Notification.js";

// [S1] Per-socket, per-event sliding-window limiter. An authenticated attacker can otherwise flood
// these handlers (esp. clear_all = deleteMany over up to 100 docs each) straight into the DB, bypassing
// any HTTP rate limiter because sockets don't pass through express-rate-limit. 20/window is far above
// any human tap rate, so legit use never trips; the bucket lives on the socket and is GC'd with it.
const RL_WINDOW_MS = 1000;
const RL_MAX_PER_WINDOW = 20;
const allow = (socket, key) => {
  if (!socket.__notifRl) socket.__notifRl = Object.create(null);
  const now = Date.now();
  let arr = socket.__notifRl[key];
  if (!arr) arr = socket.__notifRl[key] = [];
  while (arr.length && now - arr[0] > RL_WINDOW_MS) arr.shift();
  if (arr.length >= RL_MAX_PER_WINDOW) return false; // drop silently (no per-drop log = no self-DoS)
  arr.push(now);
  return true;
};

const registerNotificationSocket = (io, socket) => {
  // INVARIANT (load-bearing for EVERY scoped query below): socket.user MUST be set upstream from a
  // VERIFIED handshake token (server/sockets/socket.js), NEVER from socket.handshake.query/body. If
  // that ever regresses, `recipient: currentUserId` scoping collapses to IDOR. See invariants.
  const currentUserId = socket.user._id;
  const currentUserIdStr = currentUserId.toString();
  const userRoom = `user:${currentUserIdStr}`;

  socket.on("mark_notification_read", async (notificationId) => {
    if (!allow(socket, "mark_read")) return; // [S1]
    try {
      if (!mongoose.Types.ObjectId.isValid(notificationId)) return;
      const notification = await Notification.findOneAndUpdate(
        { _id: notificationId, recipient: currentUserId, isRead: false },
        { $set: { isRead: true, readAt: new Date() } },
        { returnDocument: "after" },
      );
      if (notification) {
        io.to(userRoom).emit("notifications_changed", {
          action: "mark_read",
          notificationId: notification._id.toString(),
        });
      }
    } catch (error) {
      console.error("Mark notification read error:", error);
    }
  });

  socket.on("mark_all_notifications_read", async () => {
    if (!allow(socket, "mark_all")) return; // [S1]
    try {
      const result = await Notification.updateMany(
        { recipient: currentUserId, isRead: false },
        { $set: { isRead: true, readAt: new Date() } },
      );
      if (result.modifiedCount > 0) {
        io.to(userRoom).emit("notifications_changed", {
          action: "mark_all_read",
          count: result.modifiedCount,
        });
      }
    } catch (error) {
      console.error("Mark all notifications read error:", error);
    }
  });

  socket.on("delete_notification", async (notificationId) => {
    if (!allow(socket, "delete")) return; // [S1]
    try {
      if (!mongoose.Types.ObjectId.isValid(notificationId)) return;
      const result = await Notification.deleteOne({
        _id: notificationId,
        recipient: currentUserId, // scoped: a user can only delete their OWN notification (no IDOR)
      });
      if (result.deletedCount > 0) {
        io.to(userRoom).emit("notifications_changed", {
          action: "delete",
          notificationId,
        });
      }
    } catch (error) {
      console.error("Delete notification error:", error);
    }
  });

  socket.on("clear_all_notifications", async () => {
    if (!allow(socket, "clear_all")) return; // [S1]
    try {
      const result = await Notification.deleteMany({
        recipient: currentUserId,
      }); // scoped
      if (result.deletedCount > 0) {
        io.to(userRoom).emit("notifications_changed", {
          action: "clear_all", // NOTE: web must match THIS string, not "clear" (see C1)
          count: result.deletedCount,
        });
      }
    } catch (error) {
      console.error("Clear all notifications error:", error);
    }
  });
};

export default registerNotificationSocket;
