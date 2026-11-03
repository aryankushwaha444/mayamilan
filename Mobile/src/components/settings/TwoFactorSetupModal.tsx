// src/components/settings/TwoFactorSetupModal.tsx
//
// Mobile 2FA modal — web-matched. Behavior is the exact server contract
// (twoFactor.routes.js + twoFactor.controller.js): 428 step-up (password|turnstile), 429
// start-limiter (setupLimiter, no retryAfter) vs 429 failed-attempt lockout (checkLockout, has
// retryAfter) distinguished in the UI, 410 expired -> auto-restart with a FRESH key (stale key
// cleared first so a failed restart can't strand it), 400 already-enabled -> status, backup codes
// shown ONCE then refreshProfile() sync, disable/regen require a password for LOCAL accounts only
// (controller enforces regardless), 6-digit cap on verify-setup only. No optimistic state:
// enabled/backupCounts/reauthMethod come ONLY from /status and /me. Dark palette is LOCAL to this
// file (global theme tokens untouched) so the rest of mobile stays light, exactly like web.
//
// WEB-PARITY (this revision, codes screen): matches the web "Save Your Backup Codes" dialog 1:1 —
// 🔑 heading, web's exact two-line subtitle, a bordered frosted NUMBERED single-column list (index
// left, monospace code right, hairline dividers), an outline "Copy All" button ABOVE a periwinkle
// "I've Saved Them" primary, and NO resting long-press hint (that line appears ONLY as a fallback
// when copy-all is unavailable). Apostrophe fix: the primary label is a JS string with a STRAIGHT
// apostrophe ("I've Saved Them"); an HTML entity (&apos;) inside a quoted JS string is NOT decoded
// (only JSX text nodes decode entities), which is why the previous build literally showed
// "I&apos;ve Saved Them". Text-child entities elsewhere (e.g. "it&apos;s") are left as-is because
// they DO decode correctly and satisfy react/no-unescaped-entities.
//
// COPY ALL without breaking the working flow / forcing a blind rebuild: uses an INDIRECT require
// (joined non-literal specifier) so Metro cannot statically resolve it -> the bundle builds whether
// or not expo-clipboard is installed; at runtime it copies if present, else falls back to the
// long-press hint (codes are `selectable`). To enable real copy-all: `npx expo install
// expo-clipboard` (instant in Expo Go; one run:ios rebuild in a dev client). This never red-screens
// the setup/status flow, which lives in this same file.
//
// QR: the SERVER-MINTED qrCode renders for data: OR https: (http skipped — iOS ATS). This is NOT the
// user-media allowlist: resolveSafeMediaUrl still guards profile/post photos (unsplash/casino host
// class); a server-generated TOTP QR is not user-supplied, so rendering it like web weakens nothing.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Modal,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Image,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { TurnstileBox } from "../ui";
import { useAuth } from "../../context/AuthContext";
import {
  getTwoFaStatus,
  startTwoFaSetup,
  verifyTwoFaSetup,
  disableTwoFa,
  regenerateBackupCodes,
  TwoFaApiError,
  type TwoFaStatus,
  type ReauthMethod,
} from "../../api/twoFactor";

type Phase =
  | "init"
  | "setup"
  | "reauth"
  | "status"
  | "codes"
  | "disablePrompt"
  | "regenPrompt";

const isRenderableQr = (s?: string) =>
  typeof s === "string" &&
  (s.startsWith("data:image/") || /^https:\/\//i.test(s));

// local dark palette (mirrors the web modal; global theme tokens are NOT modified)
const C = {
  sheet: "#1e293b",
  text: "#f8fafc",
  muted: "#94a3b8",
  faint: "#64748b",
  keyBg: "#ffffff",
  keyText: "#db2777",
  inputBg: "#ffffff",
  inputText: "#0f172a",
  inputPh: "#cbd5e1",
  darkInputBg: "#0f172a",
  darkInputBorder: "rgba(148,163,184,0.30)",
  primary: "#4f6ef7", // periwinkle, matches web's "I've Saved Them" / Verify & Enable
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
  hint: "#fbbf24",
  ok: "#34d399",
  qrFrame: "#ffffff",
  hair: "rgba(148,163,184,0.18)",
  listBg: "rgba(148,163,184,0.10)", // lighter frosted panel, matches web's codes box
  codeText: "#e2e8f0",
};

export default function TwoFactorSetupModal({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const { user, refreshProfile } = useAuth();
  const enabledFromCtx = Boolean((user as any)?.twoFactorEnabled);
  const oauthProvider = String(
    (user as any)?.oauthProvider || "",
  ).toLowerCase();
  const isLocal = !oauthProvider || oauthProvider === "local";

  const [phase, setPhase] = useState<Phase>("init");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [lockoutMin, setLockoutMin] = useState<number | null>(null);
  const [startLimited, setStartLimited] = useState(false);

  const [status, setStatus] = useState<TwoFaStatus | null>(null);
  const [secret, setSecret] = useState("");
  const [qrCode, setQrCode] = useState<string | undefined>(undefined);

  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [reauthMethod, setReauthMethod] = useState<ReauthMethod | null>(null);

  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  const noteLockout = useCallback((e: TwoFaApiError) => {
    setLockoutMin(e.retryAfterMinutes ?? null);
    setErr(e.message || "Too many attempts. Try again later.");
  }, []);

  const handleSetupError = useCallback(
    (e: unknown) => {
      if (e instanceof TwoFaApiError) {
        if (e.status === 428 && e.reauthMethod) {
          setReauthMethod(e.reauthMethod);
          setPhase("reauth");
          setErr(e.message || "Verification required.");
          return;
        }
        if (e.status === 400 && /already enabled/i.test(e.message)) {
          setPhase("status");
          void getTwoFaStatus()
            .then(setStatus)
            .catch(() => {});
          return;
        }
        if (e.status === 429) {
          noteLockout(e);
          if (e.retryAfterMinutes == null) setStartLimited(true);
          return;
        }
        setErr(e.message || "Could not start 2FA setup.");
        return;
      }
      setErr((e as Error)?.message || "Could not start 2FA setup.");
    },
    [noteLockout],
  );

  const runSetup = useCallback(
    async (stepUp: { password?: string; turnstileToken?: string } = {}) => {
      const r = await startTwoFaSetup(stepUp);
      setSecret(r.secret);
      setQrCode(r.qrCode);
      setReauthMethod(null);
      setPassword("");
      setTurnstileToken("");
      setErr("");
      setLockoutMin(null);
      setStartLimited(false);
      setPhase("setup");
    },
    [],
  );

  const retrySetup = useCallback(async () => {
    setBusy(true);
    setErr("");
    setLockoutMin(null);
    setStartLimited(false);
    try {
      await runSetup({});
    } catch (e) {
      handleSetupError(e);
    } finally {
      setBusy(false);
    }
  }, [runSetup, handleSetupError]);

   const copyAll = useCallback(async () => {
    if (!backupCodes.length) return;
    const text = backupCodes.join("\n");
    try {
      // Lazy, LITERAL require (runs at this tap, not at app init). If expo-clipboard is installed AND
      // its native module is registered (Expo Go, or a dev client rebuilt via `npx expo run:ios`),
      // this returns the module and we copy all codes at once. If the native side is missing (dev
      // client not yet rebuilt), the module factory throws requireNativeModule('ExpoClipboard') HERE,
      // inside this try/catch -> caught -> graceful long-press fallback. If the package isn't
      // installed at all, the require throws "cannot find module" -> also caught. No red screen in any
      // case, and no eager import to crash init.
      const mod = require("expo-clipboard");
      const setString =
        (mod && mod.setStringAsync) || (mod && mod.default && mod.default.setStringAsync);
      if (typeof setString !== "function") throw new Error("clipboard unavailable");
      await setString(text);
      setCopyFailed(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
      setCopyFailed(true); // not available in this build -> long-press each code (they are `selectable`)
    }
  }, [backupCodes]);

  useEffect(() => {
    if (!visible) return;
    setErr("");
    setLockoutMin(null);
    setStartLimited(false);
    setCode("");
    setPassword("");
    setTurnstileToken("");
    setReauthMethod(null);
    setBackupCodes([]);
    setSecret("");
    setQrCode(undefined);
    setCopied(false);
    setCopyFailed(false);
    setBusy(true);
    (async () => {
      try {
        if (enabledFromCtx) {
          setPhase("status");
          setStatus(await getTwoFaStatus());
        } else {
          setPhase("setup");
          await runSetup({});
        }
      } catch (e) {
        handleSetupError(e);
      } finally {
        setBusy(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const submitReauth = useCallback(async () => {
    setBusy(true);
    setErr("");
    try {
      await runSetup(
        reauthMethod === "password" ? { password } : { turnstileToken },
      );
    } catch (e) {
      handleSetupError(e);
    } finally {
      setBusy(false);
    }
  }, [reauthMethod, password, turnstileToken, runSetup, handleSetupError]);

  const submitVerify = useCallback(async () => {
    setBusy(true);
    setErr("");
    try {
      const { backupCodes: codes } = await verifyTwoFaSetup(code);
      setBackupCodes(codes);
      setCopied(false);
      setCopyFailed(false);
      await refreshProfile();
      const s = await getTwoFaStatus().catch(() => null);
      if (s) setStatus(s);
      setPhase("codes");
    } catch (e) {
      if (e instanceof TwoFaApiError && e.expired) {
        setSecret("");
        setQrCode(undefined);
        setErr("Setup expired — generating a new key.");
        try {
          await runSetup({});
        } catch (e2) {
          handleSetupError(e2);
        }
      } else if (e instanceof TwoFaApiError && e.status === 429) {
        noteLockout(e);
      } else if (e instanceof TwoFaApiError && e.status === 401) {
        setErr(e.message || "Invalid code. Please try again.");
      } else {
        // No HTTP status => the request never reached the server (transport / network /
        // server restarting mid-test / Render cold-start reset). This is NOT a wrong code:
        // it does not consume the pending secret and does NOT tick the 3-strike lockout.
        // Keep the key (valid 15 min) but CLEAR the typed code so a rotated TOTP isn't
        // resubmitted and turned into a real 401 (which WOULD burn a lockout attempt).
        setCode("");
        setErr(
          "Couldn't reach the server. Your setup key is still valid — open your " +
            "authenticator, type the CURRENT 6-digit code, and tap Verify again.",
        );
      }
    } finally {
      setBusy(false);
    }
  }, [code, refreshProfile, runSetup, handleSetupError, noteLockout]);

  const submitDisable = useCallback(async () => {
    setBusy(true);
    setErr("");
    try {
      await disableTwoFa({
        totpCode: code,
        password: isLocal ? password : undefined,
      });
      setCode("");
      setPassword("");
      await refreshProfile();
      const s = await getTwoFaStatus().catch(() => null);
      setStatus(s);
      setPhase("status");
    } catch (e) {
      if (e instanceof TwoFaApiError && e.status === 429) noteLockout(e);
      else setErr((e as Error)?.message || "Could not disable 2FA.");
    } finally {
      setBusy(false);
    }
  }, [code, password, isLocal, refreshProfile, noteLockout]);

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
      setCopied(false);
      setCopyFailed(false);
      await refreshProfile();
      const s = await getTwoFaStatus().catch(() => null);
      if (s) setStatus(s);
      setPhase("codes");
    } catch (e) {
      if (e instanceof TwoFaApiError && e.status === 429) noteLockout(e);
      else
        setErr((e as Error)?.message || "Could not regenerate backup codes.");
    } finally {
      setBusy(false);
    }
  }, [code, password, isLocal, refreshProfile, noteLockout]);

  const done = useCallback(() => {
    setBackupCodes([]);
    setCopied(false);
    setCopyFailed(false);
    onClose();
  }, [onClose]);

  const requestClose = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);

  const lockoutBanner = useMemo(
    () =>
      lockoutMin != null ? (
        <View style={st.lockBox}>
          <Ionicons name="time-outline" size={16} color={C.lockText} />
          <Text style={st.lockText}>
            Locked. Try again in {lockoutMin} minute
            {lockoutMin === 1 ? "" : "s"}.
          </Text>
        </View>
      ) : null,
    [lockoutMin],
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={requestClose}
    >
      <View style={st.backdrop}>
        <TouchableOpacity
          style={st.tapCatcher}
          activeOpacity={1}
          onPress={requestClose}
        />
        <View style={st.sheet}>
          {!!err && (
            <View style={st.errBox}>
              <Ionicons name="alert-circle" size={16} color={C.errText} />
              <Text style={st.errText}>{err}</Text>
            </View>
          )}
          {lockoutBanner}

          {busy && phase === "init" && (
            <View style={st.center}>
              <ActivityIndicator size="large" color={C.primary} />
              <Text style={st.muted}>Loading 2FA status…</Text>
            </View>
          )}

          {/* ===================== SETUP (matches the web screenshot) ===================== */}
          {phase === "setup" && (
            <View style={st.body}>
              <Text style={st.heading}>Scan with Authenticator App</Text>

              {busy && !secret ? (
                <View style={st.center}>
                  <ActivityIndicator size="large" color={C.primary} />
                  <Text style={st.muted}>Loading key…</Text>
                </View>
              ) : !secret ? (
                <View style={st.body}>
                  <Text style={st.muted}>We couldn't load your setup key.</Text>
                  {startLimited && (
                    <Text style={st.hintText}>
                      Starting setup is limited to 5 attempts/hour. Restart your
                      dev server to clear it immediately, or wait ~1 hour, then
                      tap Try again.
                    </Text>
                  )}
                  <View style={st.rowBtns}>
                    <TouchableOpacity
                      style={[st.btnGhost, { flex: 1 }]}
                      onPress={onClose}
                      disabled={busy}
                    >
                      <Text style={st.btnGhostText}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[st.btnPrimary, { flex: 1.6 }]}
                      onPress={retrySetup}
                      disabled={busy}
                    >
                      {busy ? (
                        <ActivityIndicator size="small" color="#fff" />
                      ) : (
                        <Text style={st.btnPrimaryText}>Try again</Text>
                      )}
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <>
                  {isRenderableQr(qrCode) && (
                    <View style={st.qrFrame}>
                      <Image
                        source={{ uri: qrCode }}
                        style={st.qr}
                        resizeMode="contain"
                      />
                    </View>
                  )}
                  <Text style={st.caption}>Or enter this key manually</Text>
                  <Text style={st.keyBox} selectable>
                    {secret}
                  </Text>
                  <Text style={st.fieldLabel}>Enter 6-digit code</Text>
                  <TextInput
                    style={st.codeInput}
                    value={code}
                    onChangeText={(t) =>
                      setCode(t.replace(/\D/g, "").slice(0, 6))
                    }
                    keyboardType="number-pad"
                    maxLength={6}
                    placeholder="000000"
                    placeholderTextColor={C.inputPh}
                    autoFocus
                  />
                  <View style={st.rowBtns}>
                    <TouchableOpacity
                      style={[st.btnGhost, { flex: 1 }]}
                      onPress={onClose}
                      disabled={busy}
                    >
                      <Text style={st.btnGhostText}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[st.btnPrimary, { flex: 1.6 }]}
                      onPress={submitVerify}
                      disabled={busy || code.length !== 6}
                    >
                      {busy ? (
                        <ActivityIndicator size="small" color="#fff" />
                      ) : (
                        <Text style={st.btnPrimaryText}>
                          Verify &amp; Enable
                        </Text>
                      )}
                    </TouchableOpacity>
                  </View>
                </>
              )}
            </View>
          )}

          {/* ===================== REAUTH (428 step-up) ===================== */}
          {phase === "reauth" && (
            <View style={st.body}>
              <Text style={st.heading}>Verify it&apos;s you</Text>
              <Text style={st.muted}>
                {reauthMethod === "password"
                  ? "Enter your current password to enable 2FA."
                  : "Complete the security check to enable 2FA."}
              </Text>
              {reauthMethod === "password" ? (
                <TextInput
                  style={st.darkInput}
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  autoCapitalize="none"
                  placeholder="Current password"
                  placeholderTextColor={C.faint}
                />
              ) : (
                <View style={st.turnstileWrap}>
                  <TurnstileBox onToken={setTurnstileToken} />
                </View>
              )}
              <View style={st.rowBtns}>
                <TouchableOpacity
                  style={[st.btnGhost, { flex: 1 }]}
                  onPress={onClose}
                  disabled={busy}
                >
                  <Text style={st.btnGhostText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[st.btnPrimary, { flex: 1.6 }]}
                  onPress={submitReauth}
                  disabled={
                    busy ||
                    (reauthMethod === "password" ? !password : !turnstileToken)
                  }
                >
                  {busy ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text style={st.btnPrimaryText}>Continue</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* ===================== STATUS (enabled account) ===================== */}
          {phase === "status" && (
            <View style={st.body}>
              <Text style={st.heading}>Two-Factor Authentication</Text>
              <View style={st.statusRow}>
                <Ionicons name="checkmark-circle" size={20} color={C.ok} />
                <Text style={st.okText}>2FA is enabled.</Text>
              </View>
              {status && (
                <Text style={st.muted}>
                  Backup codes remaining:{" "}
                  <Text style={st.strong}>
                    {status.backupCodesRemaining}/{status.backupCodesTotal}
                  </Text>
                  {status.lowBackupCodes && !status.backupCodesExhausted
                    ? " (low — regenerate soon)"
                    : ""}
                  {status.backupCodesExhausted
                    ? " (none left — regenerate)"
                    : ""}
                </Text>
              )}
              {/* block buttons: NO flex -> alignSelf stretch + minHeight (collapse-safe) */}
              <TouchableOpacity
                style={st.btnPrimary}
                onPress={() => {
                  setErr("");
                  setCode("");
                  setPassword("");
                  setPhase("regenPrompt");
                }}
              >
                <Text style={st.btnPrimaryText}>Regenerate backup codes</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={st.btnDanger}
                onPress={() => {
                  setErr("");
                  setCode("");
                  setPassword("");
                  setPhase("disablePrompt");
                }}
              >
                <Text style={st.btnDangerText}>Disable 2FA</Text>
              </TouchableOpacity>
              <TouchableOpacity style={st.btnGhost} onPress={onClose}>
                <Text style={st.btnGhostText}>Close</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* ============ BACKUP CODES (web parity: list + Copy All + I've Saved Them) ============ */}
          {phase === "codes" && (
            <View style={st.body}>
              <Text style={st.heading}>
                {backupCodes.length ? "🔑 Save Your Backup Codes" : "Done"}
              </Text>
              <Text style={st.muted}>
                {backupCodes.length
                  ? "Each code works once if you lose your phone. They are shown only once!"
                  : "2FA is active. No backup codes were returned; regenerate them from the status screen."}
              </Text>

              {backupCodes.length > 0 && (
                <View style={st.codesBox}>
                  {backupCodes.map((c, i) => (
                    <View
                      key={i}
                      style={[
                        st.codeRow,
                        i < backupCodes.length - 1 && st.codeRowDiv,
                      ]}
                    >
                      <Text style={st.codeIndex}>{i + 1}.</Text>
                      <Text style={st.codeValue} selectable numberOfLines={1}>
                        {c}
                      </Text>
                    </View>
                  ))}
                </View>
              )}

              {backupCodes.length > 0 && (
                <>
                  {/* outline Copy All, web style: clipboard icon + label, centered as a group */}
                  <TouchableOpacity
                    style={[st.btnGhost, { flexDirection: "row" }]}
                    onPress={copyAll}
                    activeOpacity={0.8}
                  >
                    <Ionicons
                      name={copied ? "checkmark-circle" : "copy-outline"}
                      size={18}
                      color={copied ? C.ok : C.ghostText}
                    />
                    <Text
                      style={[
                        st.btnGhostText,
                        { marginLeft: 8, color: copied ? C.ok : C.ghostText },
                      ]}
                    >
                      {copied ? "Copied!" : "Copy All"}
                    </Text>
                  </TouchableOpacity>
                  {/* fallback ONLY when copy-all is unavailable (resting state matches web: no hint) */}
                  {copyFailed && (
                    <Text style={st.codesHint}>
                      Copy-all isn&apos;t available in this build — long-press a
                      code to copy it.
                    </Text>
                  )}
                </>
              )}

              {/* straight apostrophe in the JS string (NOT &apos;, which would render literally) */}
              <TouchableOpacity style={st.btnPrimary} onPress={done}>
                <Text style={st.btnPrimaryText}>
                  {backupCodes.length ? "I've Saved Them" : "Done"}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* ============== DISABLE / REGEN (code [+ password if local]) ============== */}
          {(phase === "disablePrompt" || phase === "regenPrompt") && (
            <View style={st.body}>
              <Text style={st.heading}>
                {phase === "disablePrompt"
                  ? "Disable 2FA"
                  : "Regenerate backup codes"}
              </Text>
              <Text style={st.muted}>
                Enter a current 6-digit code (or an unused backup code)
                {isLocal ? " and your password" : ""} to confirm.
              </Text>
              <TextInput
                style={st.darkInput}
                value={code}
                onChangeText={setCode}
                autoCapitalize="none"
                placeholder="2FA or backup code"
                placeholderTextColor={C.faint}
                autoFocus
              />
              {isLocal && (
                <TextInput
                  style={st.darkInput}
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  autoCapitalize="none"
                  placeholder="Current password"
                  placeholderTextColor={C.faint}
                />
              )}
              <View style={st.rowBtns}>
                <TouchableOpacity
                  style={[st.btnGhost, { flex: 1 }]}
                  onPress={() => setPhase("status")}
                  disabled={busy}
                >
                  <Text style={st.btnGhostText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    phase === "disablePrompt" ? st.btnDanger : st.btnPrimary,
                    { flex: 1.6 },
                  ]}
                  onPress={
                    phase === "disablePrompt" ? submitDisable : submitRegen
                  }
                  disabled={busy || !code.trim() || (isLocal && !password)}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text
                      style={
                        phase === "disablePrompt"
                          ? st.btnDangerText
                          : st.btnPrimaryText
                      }
                    >
                      {phase === "disablePrompt" ? "Disable" : "Regenerate"}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(2,6,23,0.55)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  // explicit absolute fill (this RN's types expose absoluteFill, not absoluteFillObject)
  tapCatcher: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  sheet: {
    width: "100%",
    maxWidth: 440,
    backgroundColor: C.sheet,
    borderRadius: 22,
    padding: 22,
    maxHeight: "90%",
    borderWidth: 1,
    borderColor: C.hair,
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowOffset: { width: 0, height: 12 },
    shadowRadius: 24,
    elevation: 12,
  },
  body: { gap: 12 },
  center: { alignItems: "center", gap: 12, paddingVertical: 28 },
  heading: {
    color: C.text,
    fontSize: 18,
    fontWeight: "800",
    textAlign: "center",
  },
  muted: {
    color: C.muted,
    fontSize: 13.5,
    lineHeight: 19,
    textAlign: "center",
  },
  strong: { color: C.text, fontWeight: "800" },
  hintText: {
    color: C.hint,
    fontSize: 12.5,
    lineHeight: 18,
    textAlign: "center",
  },
  caption: {
    color: C.faint,
    fontSize: 12.5,
    textAlign: "center",
    marginTop: 2,
  },
  qrFrame: {
    alignSelf: "center",
    backgroundColor: C.qrFrame,
    padding: 10,
    borderRadius: 12,
  },
  qr: { width: 184, height: 184 },
  keyBox: {
    backgroundColor: C.keyBg,
    color: C.keyText,
    fontFamily: "monospace",
    fontSize: 16,
    fontWeight: "700",
    letterSpacing: 2,
    textAlign: "center",
    paddingVertical: 14,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  fieldLabel: {
    color: C.text,
    fontSize: 14,
    fontWeight: "800",
    textAlign: "center",
    marginTop: 4,
  },
  codeInput: {
    backgroundColor: C.inputBg,
    color: C.inputText,
    fontSize: 26,
    fontWeight: "700",
    letterSpacing: 10,
    textAlign: "center",
    paddingVertical: 14,
    borderRadius: 12,
  },
  darkInput: {
    backgroundColor: C.darkInputBg,
    color: C.text,
    borderWidth: 1,
    borderColor: C.darkInputBorder,
    borderRadius: 12,
    padding: 14,
    fontSize: 15,
  },
  turnstileWrap: {
    backgroundColor: "#ffffff",
    borderRadius: 12,
    padding: 12,
    alignItems: "center",
  },

  // ---- backup-codes list (web-parity frosted panel, numbered single column) ----
  codesBox: {
    borderWidth: 1,
    borderColor: C.hair,
    borderRadius: 14,
    backgroundColor: C.listBg,
    overflow: "hidden",
  },
  codeRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 14,
    paddingHorizontal: 16,
    gap: 10,
  },
  codeRowDiv: { borderBottomWidth: 1, borderBottomColor: C.hair },
  codeIndex: {
    width: 26,
    color: C.faint,
    fontSize: 13,
    fontWeight: "700",
    textAlign: "left",
  },
  codeValue: {
    flex: 1,
    fontFamily: "monospace",
    fontSize: 14.5,
    letterSpacing: 1,
    color: C.codeText,
    textAlign: "right",
  },
  codesHint: {
    color: C.faint,
    fontSize: 12,
    textAlign: "center",
    marginTop: -2,
  },

  // ---- buttons: BLOCK default = stretch + minHeight (never flex -> no collapse) ----
  rowBtns: { flexDirection: "row", gap: 10, marginTop: 4 },
  btnPrimary: {
    alignSelf: "stretch",
    backgroundColor: C.primary,
    borderRadius: 12,
    paddingVertical: 14,
    minHeight: 50,
    alignItems: "center",
    justifyContent: "center",
  },
  btnPrimaryText: {
    color: "#fff",
    fontWeight: "800",
    fontSize: 15,
    textAlign: "center",
  },
  btnGhost: {
    alignSelf: "stretch",
    borderRadius: 12,
    paddingVertical: 14,
    minHeight: 50,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: C.ghostBorder,
    backgroundColor: "transparent",
  },
  btnGhostText: {
    color: C.ghostText,
    fontWeight: "700",
    fontSize: 15,
    textAlign: "center",
  },
  btnDanger: {
    alignSelf: "stretch",
    borderRadius: 12,
    paddingVertical: 14,
    minHeight: 50,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: C.dangerBorder,
    backgroundColor: C.dangerBg,
  },
  btnDangerText: {
    color: C.dangerText,
    fontWeight: "800",
    fontSize: 15,
    textAlign: "center",
  },

  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  okText: { color: C.ok, fontWeight: "800", fontSize: 15 },
  errBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: C.errBg,
    borderWidth: 1,
    borderColor: C.errBorder,
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  errText: { flex: 1, color: C.errText, fontWeight: "700", fontSize: 13 },
  lockBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: C.lockBg,
    borderWidth: 1,
    borderColor: C.lockBorder,
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  lockText: { flex: 1, color: C.lockText, fontWeight: "700", fontSize: 13 },
});
