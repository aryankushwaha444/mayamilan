// client/src/utils/mediaSecurity.js
//
// Web-side attacker-prevention gate for media URLs, IDs, and visible text.
//
// SECURITY:
// - no wildcard "*"
// - no unsplash.com
// - no arbitrary user-controlled hosts
// - only Cloudinary + this app's own known origins + same-origin relative paths
// - ObjectId validation for route/API ids
// - control-character stripping for visible/meta text

import { cardImg, avatarImg } from "./cloudinary";
import { DEFAULT_AVATAR } from "./avatarFallback";

const DEV = Boolean(import.meta?.env?.DEV);

const URL_MAX = 4096;
const OBJECTID_RE = /^[0-9a-fA-F]{24}$/;

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g;

const ALLOWED_HOSTS = new Set([
  "res.cloudinary.com",
  "mayamilan.vercel.app",
  "mayamilan.onrender.com",
]);

const ALLOWED_SUFFIXES = [".cloudinary.com"];

if (DEV) {
  ALLOWED_HOSTS.add("localhost");
  ALLOWED_HOSTS.add("127.0.0.1");
  ALLOWED_HOSTS.add("0.0.0.0");
}

const isValidHostname = (host) => {
  const h = String(host || "").toLowerCase();

  if (h === "localhost") return true;

  return (
    /^[a-z0-9.-]+$/i.test(h) &&
    h.includes(".") &&
    !h.startsWith(".") &&
    !h.endsWith(".") &&
    !h.includes("..")
  );
};

const isAllowedHost = (host) => {
  const h = String(host || "").toLowerCase();

  if (ALLOWED_HOSTS.has(h)) return true;

  return ALLOWED_SUFFIXES.some((suffix) => h.endsWith(suffix));
};

export function isSafeMediaUrl(url) {
  if (typeof url !== "string") return false;

  const s = url.trim();

  if (!s || s.length > URL_MAX) return false;

  // Same-origin relative paths are allowed.
  // Protocol-relative "//host" is NOT allowed.
  if (s.startsWith("/") && !s.startsWith("//")) return true;

  // Never allow data:/blob:/javascript:/file: for stored remote media.
  if (/^(data|blob|javascript|file):/i.test(s)) return false;

  try {
    const u = new URL(s);

    if (u.protocol === "https:") {
      return isAllowedHost(u.hostname);
    }

    if (DEV && u.protocol === "http:") {
      const h = u.hostname.toLowerCase();
      return h === "localhost" || h === "127.0.0.1" || h === "0.0.0.0";
    }

    return false;
  } catch {
    return false;
  }
}

export function safeMediaUrl(url) {
  return isSafeMediaUrl(url) ? String(url).trim() : null;
}

export function safeCardImg(url) {
  const safe = safeMediaUrl(url);

  if (!safe) return DEFAULT_AVATAR;

  // Relative same-origin assets should not be pushed through Cloudinary helpers.
  if (safe.startsWith("/")) return safe;

  try {
    return cardImg(safe);
  } catch {
    return safe;
  }
}

export function safeAvatarImg(url) {
  const safe = safeMediaUrl(url);

  if (!safe) return DEFAULT_AVATAR;

  if (safe.startsWith("/")) return safe;

  try {
    return avatarImg(safe);
  } catch {
    return safe;
  }
}

export function isValidObjectId(id) {
  return typeof id === "string" && OBJECTID_RE.test(id);
}

export function safeObjectId(id) {
  return isValidObjectId(id) ? id : null;
}

export function sanitizeText(value, max = 200) {
  if (typeof value !== "string") return "";

  return value
    .replace(CONTROL_CHARS_RE, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export function sanitizeMultilineText(value, max = 1000) {
  if (typeof value !== "string") return "";

  return value.replace(CONTROL_CHARS_RE, "").trim().slice(0, max);
}

export function safeRouteId(id) {
  const s = safeObjectId(id);
  return s ? encodeURIComponent(s) : null;
}

export { DEFAULT_AVATAR };
