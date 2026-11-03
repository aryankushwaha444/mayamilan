// client/src/services/twoFactorService.js
//
// Web 2FA service — a 1:1 translation of the CERTIFIED server contract
// (server/routes/twoFactor.routes.js + server/controllers/twoFactor.controller.js), the SAME
// endpoints mobile's src/api/twoFactor.ts calls. Nothing here is guessed about the server: every
// path suffix, body key (totpCode / password / turnstileToken), status (200/400/401/403/410/428/429)
// and response field (secret/qrCode/expiresAt/backupCodes/enabled/backupCodesRemaining/
// backupCodesTotal/lowBackupCodes/backupCodesExhausted/reauthRequired/reauthMethod/retryAfter/expired)
// is copied from those files.
//
// PATH CONVENTION (the cross-platform trap this thread keeps hitting): web's `api` baseURL ALREADY
// includes "/api" — proven by OAuthSuccess.jsx calling api.post("/auth/refresh") and api.get("/auth/me")
// (no "/api" in the call). Mobile's client.ts baseURL is the ORIGIN only, so mobile calls carry
// "/api/...". THEREFORE the web base here is "/2fa" (NOT "/api/2fa"). Translation rule:
//   web TWO_FA_BASE = mobile TWO_FA_BASE with the leading "/api" removed.
// If mobile's working TWO_FA_BASE is "/api/2fa" (the default that the rendered key+QR + the 429
// proved matched the route), web's is "/2fa". CONFIRM the mount once:
//   cd server && rg -n "twoFactor|two-factor|2fa" server.js index.js app.js src/*.js
//   # read app.use("<mount>", twoFactorRoutes); if <mount> is e.g. "/api/two-factor", set base "/two-factor".
// A wrong base 404s LOUDLY on every call (the modal surfaces "Server responded 404"), never silent.
import api from "../utils/api.js";

export const TWO_FA_BASE = "/2fa"; // = mobile TWO_FA_BASE minus leading "/api" (see header)

const P = {
  status: `${TWO_FA_BASE}/status`,
  setup: `${TWO_FA_BASE}/setup`,
  secret: `${TWO_FA_BASE}/secret`,
  verify: `${TWO_FA_BASE}/verify-setup`,
  disable: `${TWO_FA_BASE}/disable`,
  regenerate: `${TWO_FA_BASE}/regenerate-backup`,
};

/** Structured error so the modal switches on STATUS, not on server message strings.
 *  Fields mirror mobile's TwoFaApiError exactly (same controller shapes). */
export class TwoFaApiError extends Error {
  constructor(message, extra = {}) {
    super(message);
    this.name = "TwoFaApiError";
    Object.assign(this, extra); // status, reauthMethod, retryAfterMinutes, expired
  }
}

const unwrap = (d) =>
  d && d.data !== undefined && typeof d.data === "object" ? d.data : d;

function toApiError(err) {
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

// GET /status — no rate limiter on this route (routes file), so failures are 401/network/500 only.
export async function getTwoFaStatus() {
  try {
    const res = await api.get(P.status);
    const d = unwrap(res?.data);
    return {
      enabled: Boolean(d.enabled),
      enabledAt: d.enabledAt ?? null,
      backupCodesRemaining: Number(d.backupCodesRemaining) || 0,
      backupCodesTotal: Number(d.backupCodesTotal) || 0,
      lowBackupCodes: Boolean(d.lowBackupCodes),
      backupCodesExhausted: Boolean(d.backupCodesExhausted),
      reauthRequired: Boolean(d.reauthRequired),
      reauthMethod: d.reauthMethod ?? null,
    };
  } catch (e) {
    throw toApiError(e);
  }
}

// Included for completeness/parity with mobile; the Manage modal does NOT call these (web's existing
// setup modal owns setup/verify). Harmless to export.
export async function startTwoFaSetup(stepUp = {}) {
  const body = {};
  if (stepUp.password) body.password = stepUp.password;
  if (stepUp.turnstileToken) body.turnstileToken = stepUp.turnstileToken;
  try {
    const res = await api.post(P.setup, body);
    const d = unwrap(res?.data);
    const secret = typeof d.secret === "string" ? d.secret : "";
    if (!secret) throw new TwoFaApiError("Server did not return a 2FA secret.");
    return {
      secret,
      qrCode: typeof d.qrCode === "string" ? d.qrCode : undefined,
      expiresAt: typeof d.expiresAt === "string" ? d.expiresAt : undefined,
    };
  } catch (e) {
    throw e instanceof TwoFaApiError ? e : toApiError(e);
  }
}

export async function fetchTwoFaSecret() {
  try {
    const res = await api.get(P.secret);
    const d = unwrap(res?.data);
    if (typeof d.secret !== "string" || !d.secret)
      throw new TwoFaApiError("No pending 2FA secret.", { expired: true });
    return d.secret;
  } catch (e) {
    throw e instanceof TwoFaApiError ? e : toApiError(e);
  }
}

export async function verifyTwoFaSetup(code) {
  const c = String(code || "").replace(/\D/g, "");
  if (!/^\d{6}$/.test(c))
    throw new TwoFaApiError("Enter the 6-digit code from your app.");
  try {
    const res = await api.post(P.verify, { totpCode: c });
    const d = unwrap(res?.data);
    const codes = Array.isArray(d.backupCodes) ? d.backupCodes.map(String) : [];
    return {
      backupCodes: codes,
      backupCodesRemaining:
        typeof d.backupCodesRemaining === "number"
          ? d.backupCodesRemaining
          : undefined,
    };
  } catch (e) {
    throw e instanceof TwoFaApiError ? e : toApiError(e);
  }
}

// POST /disable + /regenerate-backup share the controller's body+rules: totpCode non-empty (a 6-digit
// totp OR a longer backup code -> do NOT force 6 digits), password REQUIRED only when local
// (oauthProvider falsy|"local"); the controller skips the password check for oauth. NO 428, NO 410 here.
export async function disableTwoFa({ totpCode, password }) {
  const code = String(totpCode || "").trim();
  if (!code) throw new TwoFaApiError("2FA code or backup code is required.");
  const body = { totpCode: code };
  if (password) body.password = password;
  try {
    await api.post(P.disable, body);
  } catch (e) {
    throw e instanceof TwoFaApiError ? e : toApiError(e);
  }
}

export async function regenerateBackupCodes({ totpCode, password }) {
  const code = String(totpCode || "").trim();
  if (!code) throw new TwoFaApiError("2FA code or backup code is required.");
  const body = { totpCode: code };
  if (password) body.password = password;
  try {
    const res = await api.post(P.regenerate, body);
    const d = unwrap(res?.data);
    const codes = Array.isArray(d.backupCodes) ? d.backupCodes.map(String) : [];
    return {
      backupCodes: codes,
      backupCodesRemaining:
        typeof d.backupCodesRemaining === "number"
          ? d.backupCodesRemaining
          : undefined,
    };
  } catch (e) {
    throw e instanceof TwoFaApiError ? e : toApiError(e);
  }
}
