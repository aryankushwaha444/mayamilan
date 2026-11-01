// src/utils/media.ts
//
// THE attacker-prevention gate for every remote media URL + the ObjectId rule.
//
// isSafeMediaUrl():
//  - only accepts already-absolute safe URLs
//
// resolveSafeMediaUrl():
//  - accepts string OR { url } OR { secure_url } OR { path }
//  - resolves relative URLs like "/images/logo.png" against trusted origins
//  - returns an absolute URL only if the final host is trusted
//
// normalizeMediaUrl():
//  - PASS-THROUGH. It previously inserted Cloudinary `fl_strip_icc`, which the
//    RemoteImage HEAD probe proved returns HTTP 400 for stored profile/post
//    assets. The historical blank-image bug was the expo-image crossfade,
//    fixed by transition={0} in RemoteImage — not an ICC problem.
//
// SECURITY:
//  - never allows wildcard hosts
//  - never allows unsplash.com (KB-proven BRZ7.GAMES casino PWA vector)
//  - never allows arbitrary user-controlled hosts
//  - http is allowed only for localhost in development

import {
  MEDIA_HOSTS,
  RELATIVE_ORIGINS,
  OBJECTID_RE,
} from "../constants/mediaHosts";
import { URL_MAX } from "../constants/limits";

const DEV = typeof __DEV__ !== "undefined" && __DEV__;

const isLoopbackHost = (host: string): boolean =>
  host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0";

const isAllowedHost = (host: string): boolean => {
  const h = host.toLowerCase();
  return MEDIA_HOSTS.some((re) => re.test(h));
};

const isAllowedAbsoluteUrl = (url: string): boolean => {
  if (!url || url.length > URL_MAX) return false;

  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (parsed.protocol === "https:") {
    return isAllowedHost(parsed.hostname);
  }

  if (DEV && parsed.protocol === "http:") {
    return isLoopbackHost(parsed.hostname.toLowerCase());
  }

  return false;
};

const extractUrlString = (raw: unknown): string | null => {
  if (typeof raw === "string") {
    const s = raw.trim();
    return s.length ? s : null;
  }

  if (!raw || typeof raw !== "object") return null;

  const o = raw as any;

  const candidates = [
    o.url,
    o.secure_url,
    o.secureUrl,
    o.path,
    o.src,
    o.href,
    o.value,
  ];

  for (const c of candidates) {
    if (typeof c === "string") {
      const s = c.trim();
      if (s.length) return s;
    }
  }

  return null;
};

const hasScheme = (s: string): boolean => /^[a-z][a-z0-9+.-]*:\/\//i.test(s);

const looksLikeRelativePath = (s: string): boolean =>
  s.startsWith("/") || (/^[^:/?#]+\/[^?#]*$/.test(s) && !s.includes("://"));

export function resolveSafeMediaUrl(raw: unknown): string | null {
  const s = extractUrlString(raw);
  if (!s) return null;

  // Absolute URL.
  if (hasScheme(s)) {
    return isAllowedAbsoluteUrl(s) ? s : null;
  }

  // Protocol-relative URL: //host/path
  if (s.startsWith("//")) {
    const abs = `https:${s}`;
    return isAllowedAbsoluteUrl(abs) ? abs : null;
  }

  // Relative URL: /images/logo.png or images/logo.png
  // Resolve ONLY against origins that actually serve static assets.
  if (looksLikeRelativePath(s)) {
    const path = s.startsWith("/") ? s : `/${s}`;

    for (const origin of RELATIVE_ORIGINS) {
      const base = origin.replace(/\/+$/, "");
      const candidate = `${base}${path}`;

      if (isAllowedAbsoluteUrl(candidate)) {
        return candidate;
      }
    }
  }

  return null;
}

export function isSafeMediaUrl(u: unknown): u is string {
  if (typeof u !== "string") return false;
  return isAllowedAbsoluteUrl(u);
}

export function isObjectId(v: unknown): v is string {
  return typeof v === "string" && OBJECTID_RE.test(v);
}

// Pass-through delivery normalizer.
// Kept as an exported function so every call site (PostCard, ProfileCard,
// ProfileScreen, UserProfileScreen) compiles unchanged, but it no longer
// rewrites Cloudinary URLs: inserting `fl_strip_icc` produced HTTP 400 for
// stored assets (verified via the RemoteImage HEAD probe).
export function normalizeMediaUrl(url: string | null): string | null {
  if (!url) return null;
  return url;
}


// ── Mobile delivery: PIN f_webp (never f_auto) ─────────────────────────────
// f_auto negotiates via the Accept header. Browsers advertise webp/avif and get
// re-encoded (clean) bytes; React Native sends Accept: image/* and, when the
// c_limit transform is a no-op (asset already < requested size), Cloudinary
// returns the ORIGINAL bytes — whose embedded ICC profile iOS ImageIO silently
// fails to decode (blank box, no onError). Pinning f_webp forces a server-side
// re-encode for EVERY asset, independent of Accept. Web keeps f_auto (fine).

const alreadyTransformed = (url: string): boolean =>
  /\/upload\/(?:v\d+\/)?(?:[^/]*,)?[whcfg]_/.test(url);

function cloudinaryRewrite(url: string, transforms: string): string {
  if (!url.includes("res.cloudinary.com")) return url;
  if (alreadyTransformed(url)) return url;
  return url.replace("/upload/", `/upload/${transforms}/`);
}

// mobile postImg equivalent (web uses f_auto; mobile pins f_webp)
export function postDeliveryUrl(url: string | null): string | null {
  if (!url) return null;
  return cloudinaryRewrite(url, "w_1000,h_1000,c_limit,q_auto,f_webp");
}

export function avatarDeliveryUrl(url: string | null): string | null {
  if (!url) return null;
  return cloudinaryRewrite(url, "w_100,h_100,c_fill,q_auto,f_webp,g_face");
}

export function cardDeliveryUrl(url: string | null): string | null {
  if (!url) return null;
  return cloudinaryRewrite(url, "w_600,h_600,c_fill,q_auto,f_webp,g_face");
}

// Variant chain for RemoteImage: pinned webp first, then web-style f_auto,
// then the original. First decodable variant wins.
export function deliveryVariants(url: string): string[] {
  const out: string[] = [];

  const webp = postDeliveryUrl(url);
  if (webp && webp !== url) out.push(webp);

  const auto = cloudinaryRewrite(url, "w_1000,h_1000,c_limit,q_auto,f_auto");
  if (auto && auto !== url && auto !== webp) out.push(auto);

  out.push(url);

  return Array.from(new Set(out.filter(Boolean))).slice(0, 3);
}