// src/auth/reactivation.ts
//
// Reactivation contract engine. The reactivation OFFER shape + the POST transport
// are derived 1:1 from client/src/pages/Login.jsx (handleSubmit catch + handle-
// Reactivate). The /api prefix follows the convention proven by /api/users/me,
// /api/posts, /api/account.
//
// SECURITY MODEL (reconciled with AuthContext.normalizeAuthError's enumeration
// defense): this module is the SINGLE SOURCE OF TRUTH for the allowlisted
// reactivation subset. extractReactivationOffer() is called (a) by normalizeAuthError
// to attach ONLY the offer through the defense layer (raw .response / server message
// stay stripped), and (b) by classifyLoginError for any direct-api error that never
// passed through AuthContext. Everything else (ipBlocked/botDetected/signature/
// blocked/deleted/useGoogle/requires2FA) is intentionally NOT restored on the
// AuthContext path -> fail-closed generic = the attacker-prevention posture. The
// reactivationToken is server-issued, single-purpose, re-validated server-side; the
// caller holds it in React state ONLY (never persisted, never in nav params, never
// logged) and it is never sliced (opaque, would corrupt).

import { api } from "../api/client";
import { toDisplayString } from "../utils/safeRender";

export type LoginErrorKind =
  | "signature"
  | "ipBlocked"
  | "requires2FA"
  | "botDetected"
  | "reactivate"
  | "permanentlyDeleted"
  | "blocked"
  | "useGoogle"
  | "generic";

export interface ReactivateData {
  daysRemaining: number;
  attemptsRemaining?: number; // undefined when the server omits it (web parity)
  scheduledDeletionAt?: string; // carried for fidelity; web does NOT render it
  reactivationToken: string; // may be "" -> Activate guards with web's "Link expired"
}

export interface ClassifiedLoginError {
  kind: LoginErrorKind;
  message?: string;
  reactivate?: ReactivateData; // present iff kind === "reactivate"
}

// The ONE allowlist. Returns a sanitized offer iff the server explicitly authorized
// reactivation (canReactivate === true). Numbers clamped finite>=0; token kept raw
// (opaque, server-validated); scheduledDeletionAt capped. No message, no other keys.
export function extractReactivationOffer(data: any): ReactivateData | null {
  if (!data || typeof data !== "object") return null;
  if (data.canReactivate !== true) return null;
  const daysRaw = Number(data.daysRemaining);
  const attRaw = data.attemptsRemaining;
  const attNum =
    attRaw === null || attRaw === undefined ? undefined : Number(attRaw);
  return {
    daysRemaining: Number.isFinite(daysRaw)
      ? Math.max(0, Math.floor(daysRaw))
      : 15,
    attemptsRemaining:
      attNum !== undefined && Number.isFinite(attNum)
        ? Math.max(0, Math.floor(attNum))
        : undefined,
    scheduledDeletionAt:
      typeof data.scheduledDeletionAt === "string"
        ? data.scheduledDeletionAt.slice(0, 64)
        : undefined,
    reactivationToken:
      typeof data.reactivationToken === "string" ? data.reactivationToken : "",
  };
}

// Fields that mark an object as a login RESULT body (so we can read a returned
// object as well as a thrown axios error -> robust to throw-vs-return).
const SENTINELS = [
  "deactivated",
  "canReactivate",
  "blocked",
  "useGoogle",
  "requires2FA",
  "botDetected",
  "ipBlocked",
  "signatureExpired",
  "signatureInvalid",
  "deleted",
  "reactivationToken",
  "success",
  "message",
];

// Dual-source extraction: raw axios err.response.data, a returned result object,
// or a normalized error (which carries .status + .reactivation + a safe .message).
function extract(err: any): {
  status?: number;
  data: Record<string, any> | null;
} {
  const resp = err?.response;
  let status: any = resp?.status ?? err?.status;
  let data: any = resp?.data ?? err?.data;
  if (
    (data === undefined || data === null) &&
    err &&
    typeof err === "object" &&
    !resp &&
    SENTINELS.some((k) => k in err)
  ) {
    data = err; // returned result object OR a normalized Error (has .message)
  }
  if (
    (status === undefined || status === null) &&
    data &&
    typeof data === "object" &&
    typeof data.statusCode === "number"
  ) {
    status = data.statusCode;
  }
  let norm: Record<string, any> | null = null;
  if (data && typeof data === "object") norm = data;
  else if (typeof data === "string") norm = { message: data };
  return {
    status: typeof status === "number" ? status : undefined,
    data: norm,
  };
}

// Control-stripped, capped server/safe message. Reuses the audited toDisplayString
// so a non-string can never become a raw React child downstream.
export function loginErrorMessage(err: any): string {
  const { data } = extract(err);
  const d: any = data ?? {};
  const raw =
    d?.message || (Array.isArray(d?.errors) && d?.errors?.[0]?.message) || "";
  return toDisplayString(raw, 0, 200);
}

// Precedence = the security boundary. Hard-stops FIRST, reactivate ONLY on an
// explicit server offer, terminals AFTER. On the AuthContext path the raw flags are
// absent (stripped) so they collapse to generic = fail-closed; the reactivation
// offer survives via err.reactivation (attached by normalizeAuthError's allowlist).
export function classifyLoginError(err: any): ClassifiedLoginError {
  const { status, data } = extract(err);
  const d: any = data ?? {};
  const msg = loginErrorMessage(err);

  // 1 signature  2 ipBlocked  3 requires2FA  4 botDetected  -> hard stops FIRST
  if (d.signatureExpired || d.signatureInvalid)
    return {
      kind: "signature",
      message: msg || "Request expired or invalid. Please try again.",
    };
  if (d.ipBlocked)
    return { kind: "ipBlocked", message: msg || "Access denied." };
  if (d.requires2FA) return { kind: "requires2FA", message: msg };
  if (d.botDetected)
    return {
      kind: "botDetected",
      message: msg || "Security verification failed. Please try again.",
    };

  // 5 reactivate -> ONLY on an explicit server offer (normalized OR raw)
  const offer: ReactivateData | null =
    (err && typeof err === "object" && (err as any).reactivation) ||
    ((status === 403 || d.deactivated === true) && d.canReactivate === true
      ? extractReactivationOffer(d)
      : null);
  if (offer) return { kind: "reactivate", reactivate: offer };

  // 6 permanently deleted  7 blocked  8 useGoogle  -> terminals (raw path only)
  if (status === 410 || d.deleted === true)
    return {
      kind: "permanentlyDeleted",
      message:
        msg ||
        "Your account has been permanently deleted. Please create a new account.",
    };
  if (d.blocked === true)
    return { kind: "blocked", message: msg || "This account is blocked." };
  if (d.useGoogle === true)
    return {
      kind: "useGoogle",
      message: msg || "Please continue with Google.",
    };

  // 9 generic (also where every stripped flag lands on the AuthContext path)
  return { kind: "generic", message: msg || "Unable to login" };
}

// Low-level transport for POST /auth/reactivate (web handleReactivate). JSON body,
// PLAIN (no multipart header). Response shape VALIDATED before returning, so a
// malformed 200 can never yield a half-session (defense in depth). AuthContext.
// reactivate() calls this, then performs the real session side-effects.
export async function reactivateAccount(
  reactivationToken: string,
): Promise<{ accessToken: string; user: any }> {
  const { data } = await api.post("/api/auth/reactivate", {
    reactivationToken,
  });
  const payload: any = data?.data ?? data;
  const accessToken = payload?.accessToken;
  const user = payload?.user;
  if (
    typeof accessToken !== "string" ||
    !accessToken ||
    !user ||
    typeof user !== "object"
  ) {
    const e: any = new Error("Reactivation response missing session");
    e.response = {
      status: 500,
      data: { message: "Reactivation response missing session" },
    };
    throw e;
  }
  return { accessToken, user };
}
