import webPush from "web-push";
import Expo from "expo-server-sdk";                 // npm i expo-server-sdk ; EXPO_ACCESS_TOKEN env
import PushSubscription from "../models/PushSubscription.js";
import MobilePushToken from "../models/MobilePushToken.js";
import Match from "../models/Match.js";
import { getIO } from "../sockets/socket.js";

const expo = new Expo({ accessToken: process.env.EXPO_ACCESS_TOKEN });

// ═══════════════════════════════════════════
// VAPID INITIALIZATION
// ═══════════════════════════════════════════

// ✅ FIX: Check BOTH keys and wrap in try/catch to prevent startup crashes
if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
  try {
    webPush.setVapidDetails(
      `mailto:${process.env.VAPID_EMAIL || "admin@example.com"}`,
      process.env.VAPID_PUBLIC_KEY,
      process.env.VAPID_PRIVATE_KEY
    );
  } catch (err) {
    console.error("❌ Failed to initialize Web Push VAPID:", err.message);
  }
}

// ═══════════════════════════════════════════
// PUSH NOTIFICATION HELPERS
// ═══════════════════════════════════════════

/**
 * Send a push notification to ALL devices of a single user.
 * Automatically cleans up invalid (404/410) subscriptions.
 */
export const sendPush = async (
  userId,
  { title, body, url = "/notifications", tag }
) => {
  if (!process.env.VAPID_PUBLIC_KEY || !userId) return;

  const subs = await PushSubscription.find({ user: userId }).lean();
  if (!subs.length) return;

  // ✅ FIX: Enforce strict payload size limit (Web Push max is ~4KB, keep it under 1KB for safety)
  let payloadString = JSON.stringify({ title, body, url, tag });
  if (payloadString.length > 1000) {
    console.warn(
      `⚠️ Push payload too large (${payloadString.length} bytes). Truncating body.`
    );
    payloadString = JSON.stringify({
      title,
      body: body.substring(0, 100) + "...",
      url,
      tag,
    });
  }

  await Promise.allSettled(
    subs.map(async (sub) => {
      try {
        await webPush.sendNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          payloadString
        );
      } catch (err) {
        // ✅ FIX: Handle specific Web Push error codes properly
        if (err.statusCode === 404 || err.statusCode === 410) {
          // Subscription is no longer valid (user cleared browser data or unsubscribed)
          await PushSubscription.deleteOne({ endpoint: sub.endpoint }).catch(
            () => {}
          );
        } else if (err.statusCode === 429) {
          console.warn(
            `⚠️ Push rate limited by service for endpoint: ${sub.endpoint}`
          );
        } else if (err.statusCode === 400 || err.statusCode === 401) {
          console.warn(
            `❌ Push auth/format error (${err.statusCode}) for endpoint: ${sub.endpoint}`
          );
        } else {
          // Network errors or 5xx from push service
          console.warn(
            `⚠️ Push failed for endpoint ${sub.endpoint}: ${err.message}`
          );
        }
      }
    })
  );
};

/**
 * Send to MANY users with concurrency control (prevents server crash/IP bans)
 */
export const sendPushToMany = async (userIds, payload, batchSize = 50) => {
  if (!userIds || userIds.length === 0) return;

  const unique = [...new Set(userIds.map(String))];

  // ✅ FIX: Process in batches to prevent event loop blocking and network exhaustion
  for (let i = 0; i < unique.length; i += batchSize) {
    const batch = unique.slice(i, i + batchSize);
    await Promise.allSettled(batch.map((id) => sendPush(id, payload)));
  }
};

/**
 * Skip push if user is currently ONLINE (connected via WebSocket). Now fires BOTH web
 * (sendPush) and mobile (sendMobilePush) behind the SAME presence gate, so every caller
 * that already passes a good {title,body,url} (like, match) gains an offline mobile banner
 * with zero per-site duplication. The mobile half is typeof-guarded: if last turn's
 * sendMobilePush merge didn't land, this degrades to web-only instead of throwing.
 * url is web-only (the SW tap-routes on it); mobile tap-routes via the socket replay /
 * onNotificationTapped, so we forward only {title,body,data} to the device.
 */
export const sendPushIfOffline = async (userId, payload) => {
  try {
    const io = getIO();
    if (io) {
      const sockets = await io.in(`user:${userId.toString()}`).fetchSockets();
      if (sockets.length > 0) return; // online -> socket delivered, skip both pushes
    }
  } catch {
    // socket server not initialized -> still attempt the push
  }
  await sendPush(userId, payload); // web (VAPID)
  if (typeof sendMobilePush === "function") {
    try {
      await sendMobilePush(userId, {
        title: payload?.title,
        body: payload?.body,
        data: payload?.data, // ids-only if the caller supplied any; never the url/token
      });
    } catch (e) {
      console.warn("sendPushIfOffline mobile failed (ignored):", e?.message);
    }
  }
};

export const getMatchIds = async (userId) => {
  // ✅ FIX: Only fetch ACTIVE matches (ignore unmatched/soft-deleted)
  const matches = await Match.find({
    users: userId,
    isActive: { $ne: false },
  })
    .select("users")
    .lean();

  const me = userId.toString();
  return matches
    .flatMap((m) => m.users.map((u) => u.toString()))
    .filter((id) => id !== me);
};

// ═══════════════════════════════════════════
// OFFLINE-NOTIFICATION PUSH (Tier-1) — one helper for EVERY Notification.create site.
// A Notification row is created by the controller and emitted live to user:${recipient}
// (notification.controller emitNotificationUpdate / the socket fan-out). When the recipient
// has NO live socket, that emit reaches nobody — the exact "no notification sound when closed"
// bug. This fires the wake-up push in that case. SECURITY (H-controls, see notes below):
//  H3  mobile data = validated ObjectId ids only; never the notification text, never a token.
//  H4  per-(recipient:type) 60s cooldown: an attacker who can spawn notifications (like-spam,
//      fake profile_views) otherwise floods the victim's lock screen + burns APNs/Expo quota.
//      The [S1] limiter in notification.socket does NOT cover this (it gates user read/delete,
//      not inbound creation pushes), so the cooldown lives here, at the send site.
//  H7  for type==="message" the body is a FIXED "Tap to open" — notif.message may embed a
//      chat snippet and a push is visible on the lock screen, so we never forward it. Other
//      types are user-facing summaries (safe to show) but still bidi-stripped.
//  bidi/control strip on title+body: the web SW pins dir:"ltr" so it tolerates surviving bidi,
//      but MOBILE notifications follow the text's bidi (no dir pin) -> strip or a malicious
//      actor name visually spoofs the banner.
//  crash-safe: sendPush is in-scope (defined above); sendMobilePush is referenced via typeof so
//      this works whether or not last turn's mobile merge landed. Never throws into the caller.
// ═══════════════════════════════════════════
const NOTIF_PUSH_COOLDOWN_MS = 60000;
const notifPushCooldown = new Map(); // "recipient:type" -> lastPushTs
const NOTIF_TEXT_RE =
  /[\u0000-\u001F\u007F-\u009F\u200B-\u200D\u200E-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const cleanPushText = (v, max) =>
  typeof v === "string"
    ? v.replace(NOTIF_TEXT_RE, "").replace(/\s+/g, " ").trim().slice(0, max)
    : "";
const OID24 = /^[a-f\d]{24}$/i;

setInterval(() => {
  const cutoff = Date.now() - 5 * 60 * 1000;
  for (const [k, v] of notifPushCooldown.entries()) if (v < cutoff) notifPushCooldown.delete(k);
}, 60 * 1000).unref?.();

/**
 * Fire an offline wake-up push for a just-created Notification doc. Call it right after each
 * Notification.create/insertMany, passing the persisted doc (or its projection). No-op if the
 * recipient is online (the socket emit already reached them) or if a push was sent for this
 * recipient+type within the cooldown window.
 * @param notif {{ recipient:any, type?:string, title?:string, message?:string, metadata?:any }}
 */
export const notifyOfflineRecipient = async (notif) => {
  try {
    if (!notif) return;
    const recipientId = notif.recipient ? String(notif.recipient) : null;
    if (!recipientId || !OID24.test(recipientId)) return;
    const type = typeof notif.type === "string" ? notif.type : "system";

    // presence: online -> socket delivered, skip push (same room check as sendPushIfOffline).
    try {
      const io = getIO();
      if (io) {
        const socks = await io.in(`user:${recipientId}`).fetchSockets();
        if (socks && socks.length > 0) return;
      }
    } catch {}

    const ck = `${recipientId}:${type}`;
    const last = notifPushCooldown.get(ck) || 0;
    if (Date.now() - last < NOTIF_PUSH_COOLDOWN_MS) return;
    notifPushCooldown.set(ck, Date.now());

    const meta =
      notif.metadata instanceof Map
        ? Object.fromEntries(notif.metadata)
        : notif.metadata && typeof notif.metadata === "object"
          ? notif.metadata
          : {};
    const conversationId =
      typeof meta.conversationId === "string" && OID24.test(meta.conversationId)
        ? meta.conversationId
        : null;
    const entityId =
      typeof meta.entityId === "string" && OID24.test(meta.entityId) ? meta.entityId : null;
    const actorId =
      typeof meta.actorId === "string" && OID24.test(meta.actorId) ? meta.actorId : null;

    const title = cleanPushText(notif.title, 80) || "Maya~Milan";
    // H7: never forward notif.message for a chat-message notification (lock-screen snippet leak).
    const body =
      type === "message"
        ? "Tap to open"
        : cleanPushText(notif.message, 180) || "New activity";
    // H5: web url stays relative same-origin; message -> the conversation, else the list.
    const url = conversationId ? `/messages/${conversationId}` : "/notifications";
    const tag = `notif:${type}:${recipientId}`;

    // web (sendPush is in-scope above)
    try {
      await sendPush(recipientId, { title, body, url, tag });
    } catch (e) {
      console.warn("notif web push failed (ignored):", e?.message);
    }
    // mobile (guarded: works only if last turn's merge landed; else web-only, degraded-correct)
    if (typeof sendMobilePush === "function") {
      try {
        const data = { type };
        if (entityId) data.entityId = entityId;
        if (conversationId) data.conversationId = conversationId;
        if (actorId) data.actorId = actorId; // H3: ids only, never text/token
        await sendMobilePush(recipientId, { title, body, data });
      } catch (e) {
        console.warn("notif mobile push failed (ignored):", e?.message);
      }
    }
  } catch (e) {
    // never kill the creation path over a push
    console.warn("notifyOfflineRecipient error (ignored):", e?.message);
  }
};

// ═══════════════════════════════════════════
// MOBILE (Expo/APNs) PUSH — the half that was missing
// ═══════════════════════════════════════════

/** Send ONE mobile push payload to every ACTIVE device token of a user.
 *  SECURITY: data carries IDS ONLY (never SDP/TURN/ICE/credentials); the token is a device
 *  secret and is NEVER logged; dead tokens (DeviceNotRegistered/BadDeviceToken) are deactivated. */
export const sendMobilePush = async (userId, { title, body, data }) => {
  const rows = await MobilePushToken.find({ user: userId, isActive: true }).lean();
  if (!rows.length) return false;

  const messages = rows
    .filter((r) => Expo.isExpoPushToken(r.token)) // defensive: skip any non-Expo row
    .map((r) => ({ to: r.token, title, body, sound: "default", data: data || {} }));
  if (!messages.length) return false;

  for (const chunk of expo.chunkPushNotifications(messages)) {
    try {
      const tickets = await expo.sendPushNotificationsAsync(chunk);
      tickets.forEach((tk, i) => {
        const to = chunk[i].to;
        if (tk?.status === "ok") {
          MobilePushToken.updateOne({ token: to }, { $set: { lastSuccessAt: new Date() } }).catch(() => {});
        } else if (tk?.status === "error") {
          const dead = tk.details?.error === "DeviceNotRegistered" || tk.details?.reason === "BadDeviceToken";
          MobilePushToken.updateOne(
            { token: to },
            { $set: { isActive: !dead, lastFailureAt: new Date(), failureReason: tk.message || tk.details?.reason || null } },
          ).catch(() => {});
        }
      });
    } catch (e) {
      console.warn("mobile push chunk failed", e?.message); // never logs the token
    }
  }
  return true;
};

/** Presence-aware mobile push: skip if the user has a live socket (same room check as sendPushIfOffline).
 *  Returns true if a push was actually sent (caller uses this to decide whether to keep a call PENDING). */
export const sendMobilePushIfOffline = async (userId, payload) => {
  try {
    const io = getIO();
    if (io) {
      const sockets = await io.in(`user:${userId.toString()}`).fetchSockets();
      if (sockets.length > 0) return false; // online -> socket delivers, no push
    }
  } catch {}
  return sendMobilePush(userId, payload);
};
