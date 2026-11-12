// src/screens/call/CallScreen.tsx
//
// Real call UI — LAST RENDER GATE (defense-in-depth).
//
// THREAT MODEL / WHAT THIS FILE DOES AND DOES NOT DO:
//  - The AUTHORITATIVE security boundaries are upstream and already hardened: callSecurity
//    (sanitizePeer -> ObjectId id + control-stripped/capped name + media-allowlisted photo;
//    gateSdp/assertEncryptedSdp -> DTLS-SRTP fail-closed; sanitizeIceCandidate -> structural ICE),
//    webrtcSecurity (sanitizeIceServers -> rogue stun:/turn: SSRF/exfil guard), isSafeMediaUrl
//    (https + host allowlist), and the server (io.use JWT + rate limits + audit). This screen is
//    NOT the perimeter; it re-validates at the final step so a regression upstream cannot silently
//    reach the view.
//  - route.params is UNTRUSTED (deep link / any caller). It is used ONLY for initial *display*
//    paint (name/photo fallback) and is re-gated here. It is NEVER trusted for call STATE: phase,
//    status, mediaType, peer, streams, isMuted/isSpeaker/videoOff/seconds all come from context.
//    (The previous `!!route.params?.isVideo` coercion VIOLATED that invariant and let a deep link
//    force video chrome on an audio/no call; it is removed — isVideo is derived from context only.)
//  - Every string that reaches <Text> is control-/bidi-stripped and capped AT RENDER, including
//    the trusted `peer.*` path, because callSecurity's CONTROL_CHARS_RE does NOT strip bidi
//    formatting chars (U+200E-200F / U+202A-202E / U+2066-2069) — a name can otherwise be visually
//    spoofed (RTL override / zero-width) at the display layer. NOTE: the same gap exists upstream
//    in callSecurity; the recommended follow-up is to widen CONTROL_CHARS_RE there too. This file
//    closes it at the render boundary as defense-in-depth, not as the only fix.
//  - No effects, no refs, no setState here: every value is a PURE derivation of props/context/route
//    (calculate-during-rendering), and the only closures (onEnd, onPress handlers) are pure. So the
//    React purity / useRef / "you might not need an effect" rules hold trivially and are preserved.
//  - GENERATION: this is the OLD-gen screen (pairs with the OLD InCallOverlay `status`/`seconds`
//    contract, the OLD LocalVideoTile self-pin, the bottom scrim, the floating flip button). Do NOT
//    mix it with the new-gen port set — the prop surface is kept byte-compatible on purpose.

import React from "react";
import { View, Text, Image, StyleSheet, TouchableOpacity } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation, useRoute } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { isSafeMediaUrl } from "../../utils/media";
import { useCallContext } from "../../context/CallContext";

import LocalVideoTile from "../../components/call/LocalVideoTile";
import RemoteVideoTile from "../../components/call/RemoteVideoTile";
import InCallOverlay from "../../components/call/InCallOverlay";

const DEFAULT_AVATAR = require("../../../assets/default-avatar.png");

const MAX_NAME = 60;
const MAX_ERROR = 200;

// C0 + DEL/C1 + ZWSP/ZWNJ/ZWJ + LRM/RLM + bidi embeddings/overrides/pop + bidi isolates + BOM.
// Strictly stronger at the render boundary than callSecurity's CONTROL_CHARS_RE (which omits the
// bidi formatting ranges) — see the threat-model note above. Built from explicit escapes so the
// source stays ASCII/paste-safe (no invisible chars can corrupt the class itself).
const CTRL_BIDI_RE =
  /[\u0000-\u001F\u007F-\u009F\u200B-\u200D\u200E-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

// Pure: strip control/bidi, collapse whitespace, trim, cap. Non-string -> fallback. Never throws.
function safeName(raw: unknown, fallback = "Unknown"): string {
  if (typeof raw !== "string") return fallback;
  const t = raw
    .replace(CTRL_BIDI_RE, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME);
  return t.length ? t : fallback;
}

// Pure: same strip for the error line (already sanitized upstream via sanitizeErrorMessage; this is
// belt-and-suspenders so a future upstream regression can't smuggle bidi/control into the banner).
function safeText(raw: unknown, max = MAX_ERROR): string {
  if (typeof raw !== "string") return "";
  const t = raw.replace(CTRL_BIDI_RE, "").trim().slice(0, max);
  return t;
}

function safeAvatarSource(raw: unknown): { uri: string } | number {
  const url =
    typeof raw === "string"
      ? raw
      : raw && typeof (raw as any).url === "string"
        ? (raw as any).url
        : null;
  return url && isSafeMediaUrl(url) ? { uri: url as string } : DEFAULT_AVATAR;
}

export default function CallScreen() {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const route = useRoute<any>();

  // Live state is CONTEXT-only (never route.params). Destructure kept identical to the old-gen
  // InCallOverlay contract so this file stays coupled-compatible (status/seconds/toggleCamera...).
  const {
    phase,
    status,
    peer,
    mediaType,
    localStream,
    remoteStream,
    isMuted,
    isSpeaker,
    videoOff,
    seconds,
    error,
    acceptCall,
    rejectCall,
    endCall,
    toggleMute,
    toggleVideo,
    toggleSpeaker,
    toggleCamera,
  } = useCallContext();

  // UNTRUSTED initial-paint fallback only. We read .name/.photos defensively (no spread/merge into
  // state, no key iteration -> no prototype-pollution vector) and re-gate both below.
  const rawPartner = (route.params?.partner ?? {}) as any;

  // Re-validate BOTH the trusted (peer) and untrusted (route) name paths at render, so the bidi gap
  // upstream can't spoof the displayed name. peer.name is already control-stripped/capped upstream;
  // safeName additionally strips bidi and re-caps -> idempotent for an already-clean string.
  const displayName =
    safeName(peer?.name) !== "Unknown"
      ? safeName(peer?.name)
      : safeName(rawPartner?.name);

  // Re-gate the photo on BOTH paths through isSafeMediaUrl (peer.photo is already allowlisted
  // upstream; the route fallback is gated here). No uri is constructed by this component.
  const rawPhoto =
    peer?.photo ||
    (Array.isArray(rawPartner?.photos)
      ? rawPartner.photos[0]?.url || rawPartner.photos[0]
      : null);
  const avatarSource = safeAvatarSource(rawPhoto);

  // STATE, not display: isVideo is derived from CONTEXT mediaType ONLY. The old `|| !!route.params
  // ?.isVideo` coercion is REMOVED — it let a deep link force video chrome (PiP + flip button) on an
  // audio or no call, contradicting "mobile never trusts route.params for live call state". With no
  // real video call there is no video chrome.
  const isVideo = mediaType === "video";

  const active = phase !== "idle";
  const incoming = phase === "incoming";

  // Pure mapping to the OLD InCallOverlay string contract. Typed as string so the prop needs NO
  // `as any` cast (InCallOverlay.status is `CallUiStatus | string`); callStatusLabel falls to its
  // default for any non-member string, so an unexpected value can't crash the label.
  const overlayStatus: string = !active
    ? status === "idle"
      ? "ended"
      : status
    : status === "incoming"
      ? "ringing"
      : status === "outgoing"
        ? "connecting"
        : status === "canceled"
          ? "ended"
          : status;

  // Error line re-sanitized at render (defense-in-depth; upstream already caps/strips).
  const errorLine = safeText(error);

  // Pure closures created in render (allowed: a closure is a calculation, not a side effect).
  const onEnd = active
    ? () => void endCall("hangup")
    : () => navigation.goBack();

  return (
    <View style={st.container}>
      <RemoteVideoTile
        stream={incoming ? null : remoteStream}
        isVideo={incoming ? false : isVideo}
        name={displayName}
        avatarSource={avatarSource}
      />

      <View style={st.overlay} />

      {isVideo && active && (
        <View style={[st.pipDock, { bottom: insets.bottom + 300 }]}>
          <LocalVideoTile
            stream={localStream}
            muted={isMuted}
            videoOff={videoOff}
          />
          {!videoOff && (
            <TouchableOpacity
              style={st.flipBtn}
              onPress={() => void toggleCamera()}
              accessibilityLabel="Switch camera"
              activeOpacity={0.7}
            >
              <Ionicons name="swap-vertical" size={18} color="#fff" />
            </TouchableOpacity>
          )}
        </View>
      )}

      {incoming ? (
        <View style={[st.incomingWrap, { paddingBottom: insets.bottom + 30 }]}>
          <View style={st.incomingHeader}>
            <View style={st.avatarBorder}>
              <Image source={avatarSource} style={st.incomingAvatar} />
            </View>

            <Text style={st.name} numberOfLines={1}>
              {displayName}
            </Text>

            <Text style={st.state} numberOfLines={2}>
              Incoming {isVideo ? "video" : "voice"} call…
            </Text>

            {!!errorLine && (
              <Text style={st.error} numberOfLines={2}>
                {errorLine}
              </Text>
            )}
          </View>

          <View style={st.incomingControls}>
            <TouchableOpacity
              style={[st.roundBtn, st.rejectBtn]}
              onPress={rejectCall}
              accessibilityLabel="Reject call"
            >
              <Ionicons
                name="call"
                size={28}
                color="#fff"
                style={{ transform: [{ rotate: "135deg" }] }}
              />
            </TouchableOpacity>

            <TouchableOpacity
              style={[st.roundBtn, st.acceptBtn]}
              onPress={() => void acceptCall()}
              accessibilityLabel="Accept call"
            >
              <Ionicons name="call" size={28} color="#fff" />
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <InCallOverlay
          status={overlayStatus}
          seconds={seconds}
          isMuted={isMuted}
          isSpeaker={isSpeaker}
          videoOff={videoOff}
          isVideo={isVideo}
          name={displayName}
          avatarSource={avatarSource}
          onMute={toggleMute}
          onToggleVideo={toggleVideo}
          onSpeaker={toggleSpeaker}
          onEnd={onEnd}
        />
      )}

      {!!errorLine && active && !incoming && (
        <View style={st.errorBar}>
          <Text style={st.errorText} numberOfLines={2}>
            {errorLine}
          </Text>
        </View>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0f172a" },
  // Transparent: the marked dark band under the sheet is removed so the lower remote video reads
  // through too. The controls now float on the video via their own pills + text shadows (see
  // InCallOverlay). Style-only, no structural/prop change; the incoming branch uses its own
  // incomingWrap/avatarBorder and is unaffected.
  overlay: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: "42%",
    backgroundColor: "transparent",
  },
  incomingAvatar: {
    width: "100%",
    height: "100%",
    borderRadius: 42,
    backgroundColor: "#1e293b",
  },
  incomingWrap: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: "center",
    paddingHorizontal: 24,
    zIndex: 40,
  },
  incomingHeader: {
    alignItems: "center",
    marginBottom: 28,
  },
  avatarBorder: {
    width: 90,
    height: 90,
    borderRadius: 45,
    borderWidth: 3,
    borderColor: "rgba(255,255,255,0.4)",
    padding: 3,
    marginBottom: 14,
    overflow: "hidden",
    backgroundColor: "#1e293b",
  },
  name: {
    fontSize: 26,
    fontWeight: "800",
    color: "#ffffff",
    maxWidth: "90%",
  },
  state: {
    fontSize: 14,
    color: "#cbd5e1",
    marginTop: 6,
    fontWeight: "500",
    textAlign: "center",
  },
  incomingControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 44,
  },
  roundBtn: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: "center",
    justifyContent: "center",
  },
  rejectBtn: { backgroundColor: "#ef4444" },
  acceptBtn: { backgroundColor: "#22c55e" },
  errorBar: {
    position: "absolute",
    top: 120,
    left: 20,
    right: 20,
    backgroundColor: "rgba(239,68,68,0.92)",
    borderRadius: 14,
    padding: 12,
    zIndex: 50,
  },
  errorText: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "700",
    textAlign: "center",
  },
  error: {
    color: "#fca5a5",
    fontSize: 13,
    fontWeight: "700",
    textAlign: "center",
    marginTop: 8,
    maxWidth: "90%",
  },
  // Self-view docked bottom-right ABOVE the transparent control cluster (the marked place). The tile
  // carries no pin of its own (it's presentational); the parent positions it here — exactly what the
  // pin-removal expected and was missing, which is why it sat at top-left. `bottom` is tunable: raise
  // it if the tile overlaps the name/timer/buttons on a short screen, lower it to tuck nearer the
  // controls on a tall one.
  pipDock: {
    position: "absolute",
    right: 16,
    width: 100,
    height: 140,
    zIndex: 20,
  },
  // Flip button now lives INSIDE the dock (RN overflow is visible by default), centered just below the
  // 100×140 tile, replacing the old top:256 pin that assumed the tile was at top:110.
  flipBtn: {
    position: "absolute",
    top: 148,
    right: 32,
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.5)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.25)",
    zIndex: 21,
  },
});
