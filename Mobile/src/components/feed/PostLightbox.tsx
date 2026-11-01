// src/components/feed/PostLightbox.tsx
//
// Full-screen feed image viewer, modeled VERBATIM on the proven lightbox in
// src/screens/main/UserProfileScreen.tsx (single RemoteImage + fade Modal +
// prev/next/counter/close), NOT a paged ScrollView. Keeps the codebase to one
// lightbox idiom.
//
// SECURITY: receives ONLY already-gated, already-delivered {uri} strings from
// PostCard (resolveSafeMediaUrl -> postDeliveryUrl ran upstream). No new trust
// boundary is introduced here; an empty/invalid uri simply renders nothing.

import React, { useCallback, useEffect, useState } from "react";
import { View, Text, TouchableOpacity, Modal, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import RemoteImage from "../common/RemoteImage";

const DEFAULT_AVATAR = require("../../../assets/default-avatar.png");

interface Props {
  visible: boolean;
  photos: { uri: string }[];
  initialIndex: number;
  onClose: () => void;
}

export default function PostLightbox({
  visible,
  photos,
  initialIndex,
  onClose,
}: Props) {
  const insets = useSafeAreaInsets();

  const clamp = useCallback(
    (i: number) => Math.min(Math.max(i, 0), Math.max(photos.length - 1, 0)),
    [photos.length],
  );

  const [index, setIndex] = useState(clamp(initialIndex));

  // Re-seed when reopened or when the requested photo changes.
  useEffect(() => {
    if (visible) setIndex(clamp(initialIndex));
  }, [visible, initialIndex, clamp]);

  if (!visible || photos.length === 0) return null;

  const current = photos[index];

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={st.lightboxContainer}>
        <TouchableOpacity
          style={[st.lightboxClose, { top: insets.top + 16 }]}
          onPress={onClose}
          accessibilityLabel="Close photo"
        >
          <Ionicons name="close" size={32} color="#ffffff" />
        </TouchableOpacity>

        {current &&
        typeof current.uri === "string" &&
        current.uri.length > 0 ? (
          <RemoteImage
            source={{ uri: current.uri }}
            style={st.lightboxImage}
            resizeMode="contain"
            recyclingKey={`feed-lightbox-${index}`}
            fallbackSource={DEFAULT_AVATAR}
          />
        ) : null}

        {photos.length > 1 && (
          <View style={st.lightboxNav}>
            <TouchableOpacity
              style={st.lightboxNavButton}
              onPress={() => setIndex((i) => clamp(i - 1))}
              disabled={index === 0}
              accessibilityLabel="Previous photo"
            >
              <Ionicons
                name="chevron-back"
                size={32}
                color={index === 0 ? "#666" : "#ffffff"}
              />
            </TouchableOpacity>

            <Text style={st.lightboxCounter}>
              {index + 1} / {photos.length}
            </Text>

            <TouchableOpacity
              style={st.lightboxNavButton}
              onPress={() => setIndex((i) => clamp(i + 1))}
              disabled={index === photos.length - 1}
              accessibilityLabel="Next photo"
            >
              <Ionicons
                name="chevron-forward"
                size={32}
                color={index === photos.length - 1 ? "#666" : "#ffffff"}
              />
            </TouchableOpacity>
          </View>
        )}
      </View>
    </Modal>
  );
}

// Style names/values mirror UserProfileScreen's lightbox styles for consistency.
const st = StyleSheet.create({
  lightboxContainer: {
    flex: 1,
    backgroundColor: "rgba(20, 5, 15, 0.97)",
    alignItems: "center",
    justifyContent: "center",
  },
  lightboxClose: {
    position: "absolute",
    right: 16,
    zIndex: 10,
    padding: 8,
  },
  lightboxImage: { width: "100%", height: "100%" },
  lightboxNav: {
    position: "absolute",
    bottom: 40,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
  },
  lightboxNavButton: { padding: 8 },
  lightboxCounter: {
    color: "#ffffff",
    fontSize: 16,
    fontWeight: "700",
  },
});
