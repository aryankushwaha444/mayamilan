// client/src/components/TwoFactorManageModal.jsx
//
// Web "Manage 2FA" modal — the parity addition the web Settings card was missing (mobile's green
// "Manage" -> dark status/regenerate/disable/close dialog). Prop-driven so it depends ONLY on the
// certified twoFactorService + injected { user, refreshUser, toast }; it never reads web's AuthContext
// or AlertContext directly (the parent Settings page wires those), so this file is safe to ship before
// I've seen Settings.jsx/AuthContext. Dark palette is inline (no dependency on an unseen stylesheet),
// mirroring mobile + web's existing dark setup modal.
//
// SCOPING (server-read, not a guess): 428 step-up exists ONLY in setup2FA and 410 ONLY in
// /setup+/verify-setup (controller). This modal does not do setup (web's setup modal owns that), so
// it has NO reauth phase and NO 410 handling. Disable/regenerate DO hit handleFailedAttempt on a
// wrong code -> the NETWORK GUARD below (clear the typed code on a transport error) prevents a
// rotated TOTP from being resubmitted into a real 401 strike (3 strikes = 30-min lockout).
//
// COPY ALL on web uses navigator.clipboard (standard, no native module -> the expo-clipboard saga
// cannot recur here); falls back to a hidden textarea + execCommand, then to "select manually"
// (rows are user-selectable). Backup codes are shown ONCE and never persisted.
//
// local-vs-oauth password: decided from user.oauthProvider for DISPLAY (prompt only when local);
// the controller independently requires the password for local and skips it for oauth, so a wrong
// client flag cannot bypass the check.
import React, { useCallback, useEffect, useState } from "react";
import {
  getTwoFaStatus,
  disableTwoFa,
  regenerateBackupCodes,
  TwoFaApiError,
} from "../services/twoFactorService";

// dark palette (mirrors mobile TwoFactorSetupModal + web's existing dark dialog)
const C = {
  backdrop: "rgba(2,6,23,0.55)",
  sheet: "#1e293b",
  hair: "rgba(148,163,184,0.18)",
  text: "#f8fafc",
  muted: "#94a3b8",
  faint: "#64748b",
  primary: "#4f6ef7",
  ok: "#34d399",
  ghostBorder: "rgba(148,163,184,0.35)",
  ghostText: "#cbd5e1",
  dangerBg: "rgba(239,68,68,0.12)",
  dangerBorder: "rgba(239,68,68,0.40)",
  dangerText: "#fca5a5",
  errBg: "rgba(239,68,68,0.12)",
  errBorder: "rgba(239,68,68,0.35)",
  errText: "#fca5a5",
  lockBg: "rgba(245,158,11,0.12)",
  lockBorder: "rgba(245,158,11,0.35)",
  lockText: "#fcd34d",
  listBg: "rgba(148,163,184,0.10)",
  codeText: "#e2e8f0",
  inputBg: "#0f172a",
  inputBorder: "rgba(148,163,184,0.30)",
};

const btnBase = {
  width: "100%",
  borderRadius: 12,
  padding: "14px 16px",
  minHeight: 50,
  fontWeight: 800,
  fontSize: 15,
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  border: "none",
};

export default function TwoFactorManageModal({ open, onClose, user, refreshUser, toast }) {
  const oauthProvider = String(user?.oauthProvider || "").toLowerCase();
  const isLocal = !oauthProvider || oauthProvider === "local";

  const [phase, setPhase] = useState("status"); // status | regenPrompt | disablePrompt | codes
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [lockoutMin, setLockoutMin] = useState(null);
  const [status, setStatus] = useState(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [backupCodes, setBackupCodes] = useState([]);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  const loadStatus = useCallback(async () => {
    setErr("");
    try {
      setStatus(await getTwoFaStatus());
    } catch (e) {
      setErr(e instanceof TwoFaApiError ? e.message : "Could not load 2FA status.");
    }
  }, []);

  // shared error routing for disable/regenerate (mirror of mobile submitVerify, minus setup-only 410/428)
  const routeLifecycleError = useCallback((e) => {
    if (e instanceof TwoFaApiError) {
      if (e.status === 429) {
        setLockoutMin(e.retryAfterMinutes ?? null);
        setErr(e.message || "Too many 2FA attempts. Try again later.");
        return;
      }
      if (e.status === 401) {
        setErr(e.message || "Invalid 2FA code."); // real rejection: keep the typed code
        return;
      }
      if (e.status == null || e.status === 502 || e.status === 503 || e.status === 504) {
        // transport / timeout / gateway: the app never processed the code -> NO strike ticked,
        // code is still valid, but it has ROTATED -> CLEAR it so a re-tap can't become a real 401.
        setCode("");
        setErr(
          "Couldn't reach the server. Your code is still valid — open your authenticator, " +
            "type the CURRENT code, and tap again.",
        );
        return;
      }
      setErr(`Server responded ${e.status}: ${e.message || "unexpected error"}`); // 400/404/500...
      return;
    }
    setErr(e?.message || "2FA request failed.");
  }, []);

  useEffect(() => {
    if (!open) return;
    setErr("");
    setLockoutMin(null);
    setCode("");
    setPassword("");
    setBackupCodes([]);
    setCopied(false);
    setCopyFailed(false);
    setPhase("status");
    void loadStatus();
  }, [open, loadStatus]);

  const submitRegen = useCallback(async () => {
    setBusy(true);
    setErr("");
    try {
      const { backupCodes: codes } = await regenerateBackupCodes({
        totpCode: code,
        password: isLocal ? password : undefined,
      });
      setCode("");
      setPassword("");
      setBackupCodes(codes);
      await refreshUser?.(); // re-sync /me (the OAuthSuccess pattern) so the card + status refresh
      const s = await getTwoFaStatus().catch(() => null);
      if (s) setStatus(s);
      setPhase("codes");
      toast?.success?.("New backup codes generated.", "2FA", 4000);
    } catch (e) {
      routeLifecycleError(e);
    } finally {
      setBusy(false);
    }
  }, [code, password, isLocal, refreshUser, toast, routeLifecycleError]);

  const submitDisable = useCallback(async () => {
    setBusy(true);
    setErr("");
    try {
      await disableTwoFa({ totpCode: code, password: isLocal ? password : undefined });
      setCode("");
      setPassword("");
      await refreshUser?.(); // twoFactorEnabled -> false in context
      toast?.success?.("2FA has been disabled.", "2FA", 4000);
      onClose(); // web-correct: close so the card flips to "Enable 2FA" (no stale "enabled" label)
    } catch (e) {
      routeLifecycleError(e);
    } finally {
      setBusy(false);
    }
  }, [code, password, isLocal, refreshUser, toast, onClose, routeLifecycleError]);

  const copyAll = useCallback(async () => {
    if (!backupCodes.length) return;
    const text = backupCodes.join("\n");
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error("no clipboard api");
      }
      setCopyFailed(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        setCopyFailed(false);
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      } catch {
        setCopied(false);
        setCopyFailed(true); // rows are user-selectable -> manual select+copy still works
      }
    }
  }, [backupCodes]);

  if (!open) return null;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1080,
        background: C.backdrop,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Manage two-factor authentication"
    >
      <div
        style={{
          width: "100%",
          maxWidth: 440,
          background: C.sheet,
          borderRadius: 22,
          padding: 22,
          maxHeight: "90vh",
          overflowY: "auto",
          border: `1px solid ${C.hair}`,
          boxShadow: "0 12px 24px rgba(0,0,0,0.28)",
          color: C.text,
        }}
      >
        {err && (
          <div
            style={{
              display: "flex",
              gap: 8,
              alignItems: "center",
              background: C.errBg,
              border: `1px solid ${C.errBorder}`,
              borderRadius: 12,
              padding: 10,
              marginBottom: 12,
              color: C.errText,
              fontWeight: 700,
              fontSize: 13,
            }}
            role="alert"
          >
            <span aria-hidden="true">⚠</span>
            <span style={{ flex: 1 }}>{err}</span>
          </div>
        )}
        {lockoutMin != null && (
          <div
            style={{
              display: "flex",
              gap: 8,
              alignItems: "center",
              background: C.lockBg,
              border: `1px solid ${C.lockBorder}`,
              borderRadius: 12,
              padding: 10,
              marginBottom: 12,
              color: C.lockText,
              fontWeight: 700,
              fontSize: 13,
            }}
          >
            <span aria-hidden="true">⏱</span>
            <span style={{ flex: 1 }}>
              Locked. Try again in {lockoutMin} minute{lockoutMin === 1 ? "" : "s"}.
            </span>
          </div>
        )}

        {phase === "status" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <h4 style={{ margin: 0, textAlign: "center", fontSize: 18, fontWeight: 800 }}>
              Two-Factor Authentication
            </h4>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
              <span style={{ color: C.ok, fontSize: 18 }} aria-hidden="true">✔</span>
              <span style={{ color: C.ok, fontWeight: 800 }}>2FA is enabled.</span>
            </div>
            {status ? (
              <p style={{ margin: 0, textAlign: "center", color: C.muted, fontSize: 13.5, lineHeight: "19px" }}>
                Backup codes remaining:{" "}
                <strong style={{ color: C.text }}>
                  {status.backupCodesRemaining}/{status.backupCodesTotal}
                </strong>
                {status.lowBackupCodes && !status.backupCodesExhausted ? " (low — regenerate soon)" : ""}
                {status.backupCodesExhausted ? " (none left — regenerate)" : ""}
              </p>
            ) : (
              <button
                type="button"
                onClick={() => void loadStatus()}
                style={{ ...btnBase, ...{ background: "transparent", border: `1px solid ${C.ghostBorder}`, color: C.ghostText } }}
              >
                Retry loading status
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setErr("");
                setCode("");
                setPassword("");
                setPhase("regenPrompt");
              }}
              style={{ ...btnBase, background: C.primary, color: "#fff" }}
            >
              Regenerate backup codes
            </button>
            <button
              type="button"
              onClick={() => {
                setErr("");
                setCode("");
                setPassword("");
                setPhase("disablePrompt");
              }}
              style={{ ...btnBase, background: C.dangerBg, border: `1px solid ${C.dangerBorder}`, color: C.dangerText }}
            >
              Disable 2FA
            </button>
            <button
              type="button"
              onClick={onClose}
              style={{ ...btnBase, background: "transparent", border: `1px solid ${C.ghostBorder}`, color: C.ghostText }}
            >
              Close
            </button>
          </div>
        )}

        {(phase === "regenPrompt" || phase === "disablePrompt") && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <h4 style={{ margin: 0, textAlign: "center", fontSize: 18, fontWeight: 800 }}>
              {phase === "disablePrompt" ? "Disable 2FA" : "Regenerate backup codes"}
            </h4>
            <p style={{ margin: 0, textAlign: "center", color: C.muted, fontSize: 13.5, lineHeight: "19px" }}>
              Enter a current 6-digit code (or an unused backup code)
              {isLocal ? " and your password" : ""} to confirm.
            </p>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="2FA or backup code"
              autoComplete="one-time-code"
              style={{
                width: "100%",
                boxSizing: "border-box",
                background: C.inputBg,
                border: `1px solid ${C.inputBorder}`,
                borderRadius: 12,
                padding: 14,
                fontSize: 15,
                color: C.text,
                outline: "none",
              }}
            />
            {isLocal && (
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Current password"
                autoComplete="current-password"
                style={{
                  width: "100%",
                  boxSizing: "border-box",
                  background: C.inputBg,
                  border: `1px solid ${C.inputBorder}`,
                  borderRadius: 12,
                  padding: 14,
                  fontSize: 15,
                  color: C.text,
                  outline: "none",
                }}
              />
            )}
            <div style={{ display: "flex", gap: 10 }}>
              <button
                type="button"
                onClick={() => setPhase("status")}
                disabled={busy}
                style={{ ...btnBase, flex: 1, background: "transparent", border: `1px solid ${C.ghostBorder}`, color: C.ghostText, opacity: busy ? 0.6 : 1 }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={phase === "disablePrompt" ? submitDisable : submitRegen}
                disabled={busy || !code.trim() || (isLocal && !password)}
                style={{
                  ...btnBase,
                  flex: 1.6,
                  background: phase === "disablePrompt" ? C.dangerBg : C.primary,
                  border: phase === "disablePrompt" ? `1px solid ${C.dangerBorder}` : "none",
                  color: phase === "disablePrompt" ? C.dangerText : "#fff",
                  opacity: busy || !code.trim() || (isLocal && !password) ? 0.6 : 1,
                }}
              >
                {busy ? "Working…" : phase === "disablePrompt" ? "Disable" : "Regenerate"}
              </button>
            </div>
          </div>
        )}

        {phase === "codes" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <h4 style={{ margin: 0, textAlign: "center", fontSize: 18, fontWeight: 800 }}>
              🔑 Save Your Backup Codes
            </h4>
            <p style={{ margin: 0, textAlign: "center", color: C.muted, fontSize: 13.5, lineHeight: "19px" }}>
              Each code works once if you lose your phone. They are shown only once!
            </p>
            <div
              style={{
                border: `1px solid ${C.hair}`,
                borderRadius: 14,
                background: C.listBg,
                overflow: "hidden",
              }}
            >
              {backupCodes.map((c, i) => (
                <div
                  key={i}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: "14px 16px",
                    borderBottom: i < backupCodes.length - 1 ? `1px solid ${C.hair}` : "none",
                  }}
                >
                  <span style={{ width: 26, color: C.faint, fontSize: 13, fontWeight: 700 }}>{i + 1}.</span>
                  <span
                    style={{
                      flex: 1,
                      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                      fontSize: 14.5,
                      letterSpacing: 1,
                      color: C.codeText,
                      textAlign: "right",
                      userSelect: "text",
                      WebkitUserSelect: "text",
                    }}
                  >
                    {c}
                  </span>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={copyAll}
              style={{ ...btnBase, background: "transparent", border: `1px solid ${C.ghostBorder}`, color: copied ? C.ok : C.ghostText }}
            >
              <span aria-hidden="true">{copied ? "✔" : "⧉"}</span>
              {copied ? "Copied!" : "Copy All"}
            </button>
            {copyFailed && (
              <p style={{ margin: 0, textAlign: "center", color: C.faint, fontSize: 12 }}>
                Select the codes above and copy manually.
              </p>
            )}
            <button
              type="button"
              onClick={() => {
                setBackupCodes([]);
                onClose();
              }}
              style={{ ...btnBase, background: C.primary, color: "#fff" }}
            >
              I've Saved Them
            </button>
          </div>
        )}
      </div>
    </div>
  );
}