// src/api/twoFactor.ts
//
// Mobile 2FA service. FINALIZED against server/routes/twoFactor.routes.js +
// server/controllers/twoFactor.controller.js (both read in full). Every path below,
// every body key (totpCode / password / turnstileToken), every status code (200/400/
// 401/403/410/428/429) and every response field (qrCode/secret/backupCodes/enabled/
// backupCodesRemaining/reauthMethod/...) is copied from those files, not inferred.
//
// THE ONE UNKNOWN: the router MOUNT prefix. The routes file uses relative paths
// (/setup,/verify-setup,...); the file that does app.use("<prefix>", twoFactorRoutes)
// is not in the pasted set. TWO_FA_BASE defaults to the convention-consistent
// "/api/2fa" (auth.routes.js -> /api/auth). CONFIRM with:
//   rg -n "twoFactor|two-factor|2fa" server.js index.js app.js src/*.js
// A wrong prefix makes every call 404 immediately (loud, one-line fixable), never a
// silent partial failure. Mobile calls include the leading "/api" because client.ts
// baseURL is the ORIGIN only (normalized last turn).
import { api } from "./client";

export const TWO_FA_BASE = "/api/2fa"; // <-- set to the real mount prefix if rg shows otherwise

const P = {
  status: `${TWO_FA_BASE}/status`,
  setup: `${TWO_FA_BASE}/setup`,
  secret: `${TWO_FA_BASE}/secret`,
  verify: `${TWO_FA_BASE}/verify-setup`,
  disable: `${TWO_FA_BASE}/disable`,
  regenerate: `${TWO_FA_BASE}/regenerate-backup`,
};

export type ReauthMethod = "password" | "turnstile";

export type TwoFaStatus = {
  enabled: boolean;
  enabledAt?: string | null;
  backupCodesRemaining: number;
  backupCodesTotal: number;
  lowBackupCodes: boolean;
  backupCodesExhausted: boolean;
  reauthRequired: boolean;
  reauthMethod: ReauthMethod | null;
};

export type SetupResult = {
  secret: string;
  qrCode?: string; // rendered only if it is a data:image URL (see modal)
  expiresAt?: string;
};

export type VerifyResult = {
  backupCodes: string[];
  backupCodesRemaining?: number;
};

/**
 * Structured error so the modal switches on STATUS + reauthMethod instead of
 * string-matching server messages. Fields are read from the controller's exact
 * response bodies (428 -> reauth_required/reauthMethod; 429 -> retryAfter; 410 -> expired).
 */
export class TwoFaApiError extends Error {
  status?: number;
  reauthMethod?: ReauthMethod | null;
  retryAfterMinutes?: number;
  expired?: boolean;
  constructor(message: string, extra: Partial<TwoFaApiError> = {}) {
    super(message);
    this.name = "TwoFaApiError";
    Object.assign(this, extra);
  }
}

function unwrap(data: any): any {
  return data?.data ?? data; // controller returns flat {success,...}; tolerate a {data:{...}} wrapper
}

function toApiError(err: any): TwoFaApiError {
  const status = err?.response?.status;
  const d = unwrap(err?.response?.data) || {};
  const msg =
    (typeof d.message === "string" && d.message) ||
    err?.message ||
    "2FA request failed.";
  return new TwoFaApiError(msg, {
    status,
    reauthMethod: d.reauthMethod ?? null,
    retryAfterMinutes:
      typeof d.retryAfter === "number" ? d.retryAfter : undefined,
    expired: d.expired === true || status === 410,
  });
}

export async function getTwoFaStatus(): Promise<TwoFaStatus> {
  try {
    const { data } = await api.get(P.status);
    const d = unwrap(data);
    return {
      enabled: Boolean(d.enabled),
      enabledAt: d.enabledAt ?? null,
      backupCodesRemaining: Number(d.backupCodesRemaining) || 0,
      backupCodesTotal: Number(d.backupCodesTotal) || 0,
      lowBackupCodes: Boolean(d.lowBackupCodes),
      backupCodesExhausted: Boolean(d.backupCodesExhausted),
      reauthRequired: Boolean(d.reauthRequired),
      reauthMethod: (d.reauthMethod as ReauthMethod) ?? null,
    };
  } catch (e) {
    throw toApiError(e);
  }
}

/**
 * Step 1. Optionally carries the step-up factor the server demanded on a prior 428
 * (password for local users, turnstileToken for oauth+prod). When 2FA_REQUIRE_REAUTH
 * is off (default) neither is sent and no 428 occurs. Throws TwoFaApiError with
 * reauthMethod set on 428 so the modal can prompt and retry.
 */
export async function startTwoFaSetup(
  stepUp: { password?: string; turnstileToken?: string } = {},
): Promise<SetupResult> {
  const body: Record<string, unknown> = {};
  if (stepUp.password) body.password = stepUp.password;
  if (stepUp.turnstileToken) body.turnstileToken = stepUp.turnstileToken;
  try {
    const { data } = await api.post(P.setup, body); // jsonLimit 4kb -> pw/turnstile fit
    const d = unwrap(data);
    const secret = typeof d.secret === "string" ? d.secret : "";
    if (!secret) throw new TwoFaApiError("Server did not return a 2FA secret.");
    return {
      secret,
      qrCode: typeof d.qrCode === "string" ? d.qrCode : undefined,
      expiresAt: typeof d.expiresAt === "string" ? d.expiresAt : undefined,
    };
  } catch (e: any) {
    if (e instanceof TwoFaApiError) throw e;
    throw toApiError(e);
  }
}

/** Manual-key re-fetch (the pending secret survives until it expires server-side). */
export async function fetchTwoFaSecret(): Promise<string> {
  try {
    const { data } = await api.get(P.secret);
    const d = unwrap(data);
    if (typeof d.secret !== "string" || !d.secret)
      throw new TwoFaApiError("No pending 2FA secret.", { expired: true });
    return d.secret;
  } catch (e: any) {
    throw e instanceof TwoFaApiError ? e : toApiError(e);
  }
}

/** Step 2. Body key is totpCode, validated server-side as EXACTLY 6 digits. */
export async function verifyTwoFaSetup(code: string): Promise<VerifyResult> {
  const c = String(code || "").replace(/\D/g, "");
  if (!/^\d{6}$/.test(c))
    throw new TwoFaApiError("Enter the 6-digit code from your app.");
  try {
    const { data } = await api.post(P.verify, { totpCode: c }); // jsonLimit 500b
    const d = unwrap(data);
    const codes = Array.isArray(d.backupCodes) ? d.backupCodes.map(String) : [];
    return {
      backupCodes: codes,
      backupCodesRemaining:
        typeof d.backupCodesRemaining === "number"
          ? d.backupCodesRemaining
          : undefined,
    };
  } catch (e: any) {
    throw e instanceof TwoFaApiError ? e : toApiError(e);
  }
}

/**
 * Disable / regenerate share the controller's body+rules: totpCode is non-empty
 * (a 6-digit totp OR a longer backup code -> do NOT force 6 digits here), and
 * password is REQUIRED when the account is local (oauthProvider falsy|"local").
 */
export async function disableTwoFa(input: {
  totpCode: string;
  password?: string;
}): Promise<void> {
  const code = String(input.totpCode || "").trim();
  if (!code) throw new TwoFaApiError("2FA code or backup code is required.");
  const body: Record<string, unknown> = { totpCode: code };
  if (input.password) body.password = input.password;
  try {
    await api.post(P.disable, body); // jsonLimit 1kb
  } catch (e: any) {
    throw e instanceof TwoFaApiError ? e : toApiError(e);
  }
}

export async function regenerateBackupCodes(input: {
  totpCode: string;
  password?: string;
}): Promise<VerifyResult> {
  const code = String(input.totpCode || "").trim();
  if (!code) throw new TwoFaApiError("2FA code or backup code is required.");
  const body: Record<string, unknown> = { totpCode: code };
  if (input.password) body.password = input.password;
  try {
    const { data } = await api.post(P.regenerate, body);
    const d = unwrap(data);
    const codes = Array.isArray(d.backupCodes) ? d.backupCodes.map(String) : [];
    return {
      backupCodes: codes,
      backupCodesRemaining:
        typeof d.backupCodesRemaining === "number"
          ? d.backupCodesRemaining
          : undefined,
    };
  } catch (e: any) {
    throw e instanceof TwoFaApiError ? e : toApiError(e);
  }
}
