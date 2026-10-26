// src/constants/mediaHosts.ts
//
// Trusted media origins/hosts for the mobile app.
// SECURITY:
//  - no wildcard "*"
//  - no unsplash.com
//  - no arbitrary user-supplied hosts
//  - only Cloudinary + this app's own known origins + optional explicit env hosts
//
// Two distinct lists:
//  - MEDIA_HOSTS      : which HOSTS an ABSOLUTE url may use (trust gate)
//  - RELATIVE_ORIGINS : which ORIGINS a RELATIVE path ("/uploads/x") is resolved
//                       against. Static post images are served by the WEB origin,
//                       NOT the API origin, so the API origin is excluded here.

const DEV = typeof __DEV__ !== "undefined" && __DEV__;

export const OBJECTID_RE = /^[0-9a-fA-F]{24}$/;

const trimEnv = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

const isLoopbackHost = (host: string): boolean =>
  host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0";

const isValidHostname = (host: string): boolean => {
  const h = host.toLowerCase();

  if (h === "localhost") return true;

  return (
    /^[a-z0-9.-]+$/i.test(h) &&
    h.includes(".") &&
    !h.startsWith(".") &&
    !h.endsWith(".") &&
    !h.includes("..")
  );
};

const parseOrigin = (input?: string | null): string | null => {
  if (!input) return null;

  try {
    const u = new URL(input);

    const okProto =
      u.protocol === "https:" ||
      (DEV &&
        u.protocol === "http:" &&
        isLoopbackHost(u.hostname.toLowerCase()));

    if (!okProto) return null;

    return u.origin;
  } catch {
    return null;
  }
};

const hostFromOrigin = (origin: string | null): string | null => {
  if (!origin) return null;

  try {
    const h = new URL(origin).hostname.toLowerCase();
    return isValidHostname(h) ? h : null;
  } catch {
    return null;
  }
};

const siteOrigin = parseOrigin(trimEnv(process.env.EXPO_PUBLIC_SITE_URL));

const mediaOrigin = parseOrigin(
  trimEnv(process.env.EXPO_PUBLIC_MEDIA_BASE_URL)
);

const apiOrigin = parseOrigin(trimEnv(process.env.EXPO_PUBLIC_API_URL));

// Hardcoded fallbacks so a missing env var never silently breaks the gate.
const FALLBACK_SITE = parseOrigin("https://mayamilan.vercel.app");
const FALLBACK_API = parseOrigin("https://mayamilan.onrender.com");

const resolvedSite = siteOrigin || FALLBACK_SITE;
const resolvedMedia = mediaOrigin || resolvedSite || FALLBACK_SITE;
const resolvedApi = apiOrigin || FALLBACK_API;

// RELATIVE paths resolve against the web/media origin ONLY.
// The API origin is intentionally NOT in this list: it serves JSON, not post images.
export const RELATIVE_ORIGINS = Array.from(
  new Set([resolvedSite, resolvedMedia].filter((x): x is string => Boolean(x)))
);

// Trusted HOSTS for ABSOLUTE urls: Cloudinary + every origin we know about.
const extraHosts = trimEnv(process.env.EXPO_PUBLIC_ALLOWED_MEDIA_HOSTS)
  .split(",")
  .map((s) => s.trim().toLowerCase())
  .filter(isValidHostname);

const baseHosts = [
  "cloudinary.com",

  ...[resolvedSite, resolvedMedia, resolvedApi]
    .map(hostFromOrigin)
    .filter((x): x is string => Boolean(x)),

  ...extraHosts,
];

if (DEV) {
  baseHosts.push("localhost", "127.0.0.1", "0.0.0.0");
}

const uniqueHosts = Array.from(new Set(baseHosts.filter(isValidHostname)));

export const MEDIA_HOSTS = uniqueHosts.map((host) => {
  const escaped = host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|\\.)${escaped}$`, "i");
});
