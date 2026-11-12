// src/components/call/InCallOverlay.tsx
//
// Safe in-call controls overlay.
// SECURITY / RN RULE:
// Every rendered string is wrapped inside <Text>.

import React from "react";
import { View, Text, TouchableOpacity, StyleSheet, Image } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { colors } from "../../theme";
import { callStatusLabel, type CallUiStatus } from "../../utils/callSecurity";

interface Props {
  status: CallUiStatus | string;
  seconds: number;
  isMuted: boolean;
  isSpeaker: boolean;
  videoOff: boolean;
  isVideo: boolean;
  name: string;
  avatarSource: any;
  onMute: () => void;
  onToggleVideo: () => void;
  onSpeaker: () => void;
  onEnd: () => void;
}

const formatSeconds = (total: number): string => {
  const safe = Number.isFinite(total) && total > 0 ? Math.floor(total) : 0;
  const m = Math.floor(safe / 60);
  const s = safe % 60;

  return `${m < 10 ? "0" : ""}${m}:${s < 10 ? "0" : ""}${s}`;
};

export default function InCallOverlay({
  status,
  seconds,
  isMuted,
  isSpeaker,
  videoOff,
  isVideo,
  name,
  avatarSource,
  onMute,
  onToggleVideo,
  onSpeaker,
  onEnd,
}: Props) {
  const label = callStatusLabel(status as CallUiStatus, {
    isVideo,
    seconds: status === "connected" ? 0 : seconds,
  });

  const showTimer = status === "connected";

  return (
    <View style={st.wrap}>
      <View style={st.header}>
        <Image source={avatarSource} style={st.avatar} />

        <Text style={st.name} numberOfLines={1}>
          {name}
        </Text>

        <Text style={st.label} numberOfLines={2}>
          {label}
        </Text>

        {showTimer ? (
          <Text style={st.timer}>{formatSeconds(seconds)}</Text>
        ) : null}
      </View>

      <View style={st.controls}>
        {isVideo ? (
          <TouchableOpacity
            style={[st.ctrl, videoOff && st.ctrlActive]}
            onPress={onToggleVideo}
            accessibilityLabel="Toggle camera"
          >
            <Ionicons
              name={videoOff ? "videocam-off" : "videocam"}
              size={24}
              color="#fff"
            />
            <Text style={st.ctrlText}>
              {videoOff ? "Camera off" : "Camera"}
            </Text>
          </TouchableOpacity>
        ) : null}

        <TouchableOpacity
          style={[st.ctrl, isMuted && st.ctrlActive]}
          onPress={onMute}
          accessibilityLabel="Toggle mute"
        >
          <Ionicons name={isMuted ? "mic-off" : "mic"} size={24} color="#fff" />
          <Text style={st.ctrlText}>{isMuted ? "Unmute" : "Mute"}</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[st.ctrl, isSpeaker && st.ctrlActive]}
          onPress={onSpeaker}
          accessibilityLabel="Toggle speaker"
        >
          <Ionicons
            name={isSpeaker ? "volume-high" : "volume-medium"}
            size={24}
            color="#fff"
          />
          <Text style={st.ctrlText}>{isSpeaker ? "Speaker" : "Earpiece"}</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[st.ctrl, st.endBtn]}
          onPress={onEnd}
          accessibilityLabel="End call"
        >
          <Ionicons
            name="call"
            size={24}
            color="#fff"
            style={{ transform: [{ rotate: "135deg" }] }}
          />
          <Text style={st.ctrlText}>End</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  wrap: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 18,
    paddingBottom: 34,
    paddingHorizontal: 18,
    backgroundColor: "transparent",
  },
  header: {
    alignItems: "center",
    marginBottom: 18,
  },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: "#1e293b",
    marginBottom: 10,
    // ring + soft shadow so the circular avatar stays distinct on a bright/transparent backdrop
    borderWidth: 2,
    borderColor: "rgba(255,255,255,0.35)",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.45,
    shadowRadius: 6,
    elevation: 4,
  },
  name: {
    fontSize: 20,
    fontWeight: "800",
    color: "#fff",
    maxWidth: "90%",
    textShadowColor: "rgba(0,0,0,0.65)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 5,
  },
  label: {
    marginTop: 4,
    fontSize: 13,
    color: "#e2e8f0",
    textAlign: "center",
    maxWidth: "90%",
    textShadowColor: "rgba(0,0,0,0.65)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 5,
  },
  timer: {
    marginTop: 6,
    fontSize: 14,
    fontWeight: "700",
    color: "#c4b5fd",
    textShadowColor: "rgba(0,0,0,0.7)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 5,
  },
  controls: {
    flexDirection: "row",
    justifyContent: "space-around",
    alignItems: "center",
  },
  ctrl: {
    minWidth: 64,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 8,
    borderRadius: 16,
    // a touch more opaque than 0.08 so the pill edge is visible on a bright frame, still see-through
    backgroundColor: "rgba(15, 23, 42, 0.32)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
  },
  ctrlActive: {
    backgroundColor: "rgba(124, 58, 237, 0.55)",
  },
  ctrlText: {
    marginTop: 4,
    fontSize: 11,
    fontWeight: "700",
    color: "#f1f5f9",
    textShadowColor: "rgba(0,0,0,0.65)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  endBtn: {
    backgroundColor: "#ef4444",
  },
});
