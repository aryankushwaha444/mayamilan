// src/components/call/RemoteVideoTile.tsx
// Presentational remote background (the mock's fullVideo). Three states, mirroring the mock:
//  video + real stream  -> <RTCView> (local media handle, DTLS-SRTP-encrypted at signaling layer)
//  video + no stream yet -> the PRE-GATED avatar stand-in (avatarSource is the screen's
//                            safeAvatarSource output: isSafeMediaUrl OR bundled -> this tile
//                            constructs NO uri of its own, so zero attacker-URL surface)
//  audio call            -> gradient (matches the mock's audio branch)
// NOTE (placeholder-artifact correction): the mock keyed the background off local `videoOff`,
// which wrongly blanked the REMOTE feed when YOU turned off YOUR camera. videoOff now belongs to
// LocalVideoTile only; the remote view stays driven by stream/isVideo (you still see them when
// your own camera is off). This is the correct WebRTC behavior, not a silent change.
//
// PURITY + LINT FIX (v3): same useSyncExternalStore structure as LocalVideoTile — toURL() allocated
// in subscribe (after render), read via a stable getSnapshot, freed in unsubscribe. No useEffect, no
// setState-in-effect. showVideo is a pure render-time calc and deliberately keys on isVideo && stream
// (NEVER videoOff), so turning off YOUR camera cannot blank the REMOTE feed. Unused `View` stays gone.
import React, { useCallback, useRef, useSyncExternalStore } from "react";
import { Image, StyleSheet } from "react-native";
import { RTCView, MediaStream } from "react-native-webrtc"; // value import: need the static release
import { LinearGradient } from "expo-linear-gradient";

interface Props {
  stream: MediaStream | null;
  isVideo: boolean;
  name: string;
  avatarSource: { uri: string } | number;
}

function releaseHandle(handle: string | undefined) {
  if (!handle) return;
  try {
    (MediaStream as any)?.releaseURL?.(handle);
  } catch {}
  try {
    (globalThis as any).URL?.revokeObjectURL?.(handle);
  } catch {}
}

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
        handle = undefined;
      }
      cache.current = handle;
      onStoreChange();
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

export default function RemoteVideoTile({
  stream,
  isVideo,
  name,
  avatarSource,
}: Props) {
  // Pure, calculated during render. Keys on isVideo && stream only — never videoOff.
  const showVideo = isVideo && !!stream;
  const url = useStreamURL(stream);

  // Branch order identical to the original (real stream -> RTCView; video but no stream yet ->
  // pre-gated avatar; audio -> gradient). showVideo && url gates out any stale/revoked handle the
  // same render the stream goes away, so the avatar/gradient paints with no revoked-frame flash.
 if (showVideo && url)
    return <RTCView streamURL={url} objectFit="contain" style={st.full} />;
  if (isVideo)
    return (
      <Image
        source={avatarSource as any}
        style={st.full}
        resizeMode="cover"
        accessibilityLabel={`${name}'s photo`}
      />
    );
  return (
    <LinearGradient
      colors={["#0f172a", "#1e1b4b", "#0f172a"]}
      style={st.full}
    />
  );
}

const st = StyleSheet.create({
  full: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "#000", // black bars around the contained frame, matching the web
  },
});
