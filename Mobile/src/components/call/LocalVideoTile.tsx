// src/components/call/LocalVideoTile.tsx
// Presentational self-preview (the mock's selfPip). Renders the LOCAL camera stream mirrored;
// when the user turns their camera off (or no stream yet) it shows a dark tile + label — NO
// image, so a "camera off" state never implies a remote URL. streamURL is a local media handle
// (stream.toURL()), not a network fetch; the encryption boundary is the signaling layer (useCall).
//
// PURITY + LINT FIX (v3): stream.toURL() is non-idempotent and allocates a native media handle, so
// it MUST NOT run in render (purity rule) AND must not be pushed through a synchronous setState in a
// useEffect body — react-hooks/set-state-in-effect flags ANY sync setState there, external-derived
// or not (my earlier "the rule exempts the external set" reading was wrong; the prior output only
// showed the first violating line per effect). The docs-prescribed pattern for a non-React external
// resource is useSyncExternalStore: allocate in subscribe (after render), read via a stable
// getSnapshot, free in the unsubscribe cleanup. No useEffect, no setState-in-effect -> rule clears;
// render stays pure because the prop-derived gate (showVideo) is a plain calculation.
import React, { useCallback, useRef, useSyncExternalStore } from "react";
import { View, Text, StyleSheet } from "react-native";
import { RTCView, MediaStream } from "react-native-webrtc"; // value import: need the static release
import { Ionicons } from "@expo/vector-icons";
import { colors } from "../../theme";

interface Props {
  stream: MediaStream | null;
  muted: boolean;
  videoOff: boolean;
}

// Free a native media handle. Optional-chained so a build lacking either API is a safe no-op.
function releaseHandle(handle: string | undefined) {
  if (!handle) return;
  try {
    (MediaStream as any)?.releaseURL?.(handle);
  } catch {}
  try {
    (globalThis as any).URL?.revokeObjectURL?.(handle);
  } catch {}
}

// One-shot external resource wrapped as a store: allocate on subscribe, read via a stable snapshot,
// free on unsubscribe. getSnapshot returns the cached handle (idempotent), so there is no render loop.
function useStreamURL(stream: MediaStream | null): string | undefined {
  const cache = useRef<string | undefined>(undefined);

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!stream) {
        cache.current = undefined;
        onStoreChange();
        return () => {};
      }
      let handle: string | undefined;
      try {
        handle = stream.toURL();
      } catch {
        handle = undefined; // native not ready -> placeholder, no crash
      }
      cache.current = handle;
      onStoreChange(); // the endorsed "setState in a callback", via the built-in hook
      return () => {
        releaseHandle(handle);
        cache.current = undefined;
      };
    },
    [stream],
  );

  const getSnapshot = useCallback(() => cache.current, []);

  return useSyncExternalStore(subscribe, getSnapshot, () => undefined);
}

export default function LocalVideoTile({ stream, muted, videoOff }: Props) {
  // Pure, calculated during render from props (NOT state, NOT an effect reset).
  const showVideo = !videoOff && !!stream;
  const url = useStreamURL(stream);

  return (
    <View style={st.pip}>
      {showVideo && url ? (
        <RTCView streamURL={url} mirror objectFit="cover" style={st.video} />
      ) : (
        <View style={st.offWrap}>
          <Ionicons
            name={videoOff ? "videocam-off" : "person"}
            size={22}
            color={colors.subtext}
          />
        </View>
      )}
      <View style={st.badgeRow}>
        <View style={st.badge}>
          <Text style={st.badgeText}>You</Text>
        </View>
        {muted && (
          <View
            style={[st.badge, st.badgeMuted]}
            accessibilityLabel="You are muted"
          >
            <Ionicons name="mic-off" size={10} color="#fff" />
          </View>
        )}
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  pip: {
    width: 100,
    height: 140,
    borderRadius: 16,
    overflow: "hidden",
    borderWidth: 2,
    borderColor: "#ffffff",
    zIndex: 20,
    backgroundColor: "#1e293b",
  },
  video: { width: "100%", height: "100%" },
  offWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#1e293b",
  },
  badgeRow: {
    position: "absolute",
    bottom: 4,
    left: 4,
    flexDirection: "row",
    gap: 4,
    alignItems: "center",
  },
  badge: {
    backgroundColor: "rgba(0,0,0,0.6)",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  badgeMuted: { backgroundColor: "#ef4444", paddingHorizontal: 4 },
  badgeText: { color: "#ffffff", fontSize: 10, fontWeight: "700" },
});
