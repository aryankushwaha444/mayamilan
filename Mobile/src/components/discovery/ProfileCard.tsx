// src/components/discovery/ProfileCard.tsx
//
// Extracted from DiscoverScreen's inline swipe card.
// The candidate photo is the ONLY attacker-controlled remote string this screen renders,
// so it is gated here at the single choke point:
// https + host-allowlist + Cloudinary iOS normalization, or bundled avatar.
//
// SECURITY:
// - no raw URI
// - no unsplash (KB-proven BRZ7.GAMES casino vector)
// - no off-allowlist host
// - no blank attacker-sized image box
//
// BEHAVIOR FIX:
// - primary photo is the LEAD photo (index 0), matching web ProfileCard semantics,
//   so "set primary photo" is reflected in Discovery.
// - the rendered list is gated + deduped + primary-first; the incoming photoIndex is
//   clamped into that list, so a blocked/missing entry can never show a blank card.

import React, { useMemo } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import RemoteImage from "../common/RemoteImage";

import { colors, brand, radius, cardShadow } from "../../theme";
import { resolveSafeMediaUrl, normalizeMediaUrl } from "../../utils/media";
import type { CandidateUser } from "../../api/discovery";

// depth-2 (src/components/discovery/) => 3 hops to Mobile/assets
const DEFAULT_AVATAR = require("../../../assets/default-avatar.png");

interface Props {
  user: CandidateUser;
  photoIndex: number;
  onPhotoPrev: () => void;
  onPhotoNext: () => void;
  onViewProfile: () => void;
  onPass: () => void;
  onLike: () => void;
  likeIcon: string;
  likeColor: string;
  likeSize: number;
  isProcessingLike: boolean;
}

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g;

const cleanText = (v: unknown, max = 80): string =>
  typeof v === "string"
    ? v.replace(CONTROL_CHARS_RE, "").trim().slice(0, max)
    : "";

// resolveSafeMediaUrl already extracts .url / .secure_url / .path from a photo object,
// so we can pass the whole photo in. normalizeMediaUrl then makes Cloudinary iOS-safe.
function safeUri(photo: unknown): string | null {
  const gated = resolveSafeMediaUrl(photo);
  return gated ? normalizeMediaUrl(gated) : null;
}

// Primary-first, deduped, only renderable (gated) photos.
function orderedSafePhotos(user: any): { uri: string }[] {
  const photos = Array.isArray(user?.photos) ? user.photos : [];
  const primary = photos.find((p: any) => p?.isPrimary === true);
  const rest = photos.filter((p: any) => p !== primary);
  const ordered = primary ? [primary, ...rest] : rest;

  const out: { uri: string }[] = [];
  const seen = new Set<any>();
  for (const p of ordered) {
    if (!p || seen.has(p)) continue;
    seen.add(p);
    const uri = safeUri(p);
    if (uri) out.push({ uri });
  }
  return out;
}

export default function ProfileCard({
  user,
  photoIndex,
  onPhotoPrev,
  onPhotoNext,
  onViewProfile,
  onPass,
  onLike,
  likeIcon,
  likeColor,
  likeSize,
  isProcessingLike,
}: Props) {
  const safePhotos = useMemo(() => orderedSafePhotos(user), [user]);
  const photoCount = safePhotos.length;

  // Clamp the parent's raw index into the gated list so it can never point at a
  // blocked/missing photo and blank the card.
  const effIndex =
    photoCount === 0 ? 0 : Math.min(Math.max(photoIndex, 0), photoCount - 1);

  const src = safePhotos[effIndex] ?? DEFAULT_AVATAR;

  const name = cleanText((user as any).name, 60) || "Member";
  const city = cleanText((user as any).location?.city, 60) || "Nepal";
  const occupation = cleanText((user as any).occupation, 60) || "Professional";
  const caste = cleanText((user as any).caste, 40);
  const rashi = cleanText((user as any).rashi, 40);
  const gotra = cleanText((user as any).gotra, 40);
  const matchScore = Number((user as any).matchScore);
  const safeMatchScore =
    Number.isFinite(matchScore) && matchScore >= 0 && matchScore <= 100
      ? Math.floor(matchScore)
      : null;

  return (
    <View style={st.cardContainer}>
      <View style={st.card}>
        <View style={st.imageWrapper}>
          <RemoteImage
            source={src as any}
            style={st.cardImage}
            resizeMode="cover"
            recyclingKey={`${String((user as any)?._id || "candidate")}-${effIndex}`}
            fallbackSource={DEFAULT_AVATAR}
          />

          {photoCount > 1 && (
            <View style={st.photoIndicators}>
              {safePhotos.map((_, i) => (
                <View
                  key={i}
                  style={[st.photoDot, i === effIndex && st.photoDotActive]}
                />
              ))}
            </View>
          )}

          {photoCount > 1 && (
            <View
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
              }}
              pointerEvents="box-none"
            >
              <TouchableOpacity
                style={st.tapLeft}
                onPress={onPhotoPrev}
                accessibilityLabel="Previous photo"
              />
              <TouchableOpacity
                style={st.tapRight}
                onPress={onPhotoNext}
                accessibilityLabel="Next photo"
              />
            </View>
          )}

          {safeMatchScore !== null && (
            <View style={st.matchBadge}>
              <Ionicons name="sparkles" size={12} color={brand.from} />
              <Text style={st.matchBadgeText}>{safeMatchScore}% Match</Text>
            </View>
          )}

          <LinearGradient
            colors={["transparent", "rgba(15, 23, 42, 0.95)"]}
            style={st.imageGradient}
          />

          <View style={st.infoOverlay}>
            <View style={st.nameRow}>
              <Text style={st.candidateName} numberOfLines={1}>
                {name}
              </Text>
              {(user as any).isVerified && (
                <Ionicons
                  name="checkmark-circle"
                  size={18}
                  color="#10b981"
                  style={{ marginLeft: 6 }}
                />
              )}
            </View>

            <View style={st.locationRow}>
              <Ionicons name="location-sharp" size={14} color={colors.white} />
              <Text style={st.locationText} numberOfLines={1}>
                {city}
              </Text>
              <Text style={st.bullet}>•</Text>
              <Text style={st.occupationText} numberOfLines={1}>
                {occupation}
              </Text>
            </View>

            <View style={st.tagStrip}>
              {!!caste && (
                <View style={st.badge}>
                  <Text style={st.badgeText} numberOfLines={1}>
                    {caste}
                  </Text>
                </View>
              )}

              {!!rashi && (
                <View
                  style={[
                    st.badge,
                    { backgroundColor: "rgba(236,72,153,0.15)" },
                  ]}
                >
                  <Text
                    style={[st.badgeText, { color: "#f472b6" }]}
                    numberOfLines={1}
                  >
                    {rashi}
                  </Text>
                </View>
              )}

              {!!gotra && (
                <View
                  style={[
                    st.badge,
                    { backgroundColor: "rgba(245,158,11,0.15)" },
                  ]}
                >
                  <Text
                    style={[st.badgeText, { color: "#fbbf24" }]}
                    numberOfLines={1}
                  >
                    {gotra}
                  </Text>
                </View>
              )}
            </View>
          </View>
        </View>

        <TouchableOpacity
          style={st.biodataBar}
          onPress={onViewProfile}
          activeOpacity={0.8}
        >
          <Ionicons
            name="document-text-outline"
            size={15}
            color={colors.iconTint}
          />
          <Text style={st.biodataBarText}>View Full Matrimonial Biodata</Text>
          <Ionicons name="chevron-forward" size={14} color={colors.subtext} />
        </TouchableOpacity>

        <View style={st.actionsBar}>
          <TouchableOpacity
            style={[st.actionBtn, st.passBtn]}
            onPress={onPass}
            activeOpacity={0.8}
            accessibilityLabel="Pass"
          >
            <Ionicons name="close" size={26} color={colors.danger} />
          </TouchableOpacity>

          <TouchableOpacity
            style={[st.actionBtn, st.profileBtn]}
            onPress={onViewProfile}
            activeOpacity={0.8}
            accessibilityLabel="View profile"
          >
            <Ionicons name="person" size={24} color={colors.link} />
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              st.actionBtn,
              {
                width: 56,
                height: 56,
                backgroundColor: colors.card,
                borderWidth: 1,
                borderColor: likeColor === "#ef4444" ? "#ef4444" : brand.from,
                borderRadius: 999,
                alignItems: "center",
                justifyContent: "center",
                ...cardShadow,
                opacity: isProcessingLike ? 0.6 : 1,
              },
            ]}
            onPress={onLike}
            activeOpacity={0.8}
            disabled={isProcessingLike}
            accessibilityLabel="Like"
          >
            {isProcessingLike ? (
              <ActivityIndicator size="small" color={colors.subtext} />
            ) : (
              <Ionicons
                name={likeIcon as any}
                size={likeSize}
                color={likeColor}
              />
            )}
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  cardContainer: {
    flex: 1,
    padding: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  card: {
    width: "100%",
    maxWidth: 380,
    height: "100%",
    maxHeight: 560,
    backgroundColor: colors.card,
    borderRadius: radius.card,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.inputBorder,
    ...cardShadow,
  },
  imageWrapper: {
    flex: 1,
    position: "relative",
    backgroundColor: colors.inputFill,
  },
  cardImage: { width: "100%", height: "100%" },
  photoIndicators: {
    position: "absolute",
    top: 8,
    left: 8,
    right: 8,
    flexDirection: "row",
    gap: 4,
    zIndex: 10,
  },
  photoDot: {
    flex: 1,
    height: 3,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.4)",
  },
  photoDotActive: { backgroundColor: colors.white },
  tapLeft: { position: "absolute", left: 0, top: 0, bottom: 0, width: "50%" },
  tapRight: { position: "absolute", right: 0, top: 0, bottom: 0, width: "50%" },
  matchBadge: {
    position: "absolute",
    top: 16,
    right: 12,
    backgroundColor: "rgba(255, 255, 255, 0.9)",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.chip,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    zIndex: 10,
  },
  matchBadgeText: { color: brand.from, fontSize: 11, fontWeight: "800" },
  imageGradient: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    height: 140,
  },
  infoOverlay: { position: "absolute", bottom: 12, left: 14, right: 14 },
  nameRow: { flexDirection: "row", alignItems: "center" },
  candidateName: {
    fontSize: 22,
    fontWeight: "900",
    color: colors.white,
    flexShrink: 1,
  },
  locationRow: { flexDirection: "row", alignItems: "center", marginTop: 4 },
  locationText: { fontSize: 12, color: colors.white, marginLeft: 4 },
  bullet: { color: "rgba(255,255,255,0.6)", marginHorizontal: 6 },
  occupationText: { fontSize: 12, color: colors.white, flex: 1 },
  tagStrip: { flexDirection: "row", gap: 6, marginTop: 8 },
  badge: {
    backgroundColor: "rgba(255,255,255,0.2)",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.chip,
    maxWidth: 120,
  },
  badgeText: { color: colors.white, fontSize: 10, fontWeight: "700" },
  biodataBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.inputBorder,
  },
  biodataBarText: { fontSize: 12, fontWeight: "700", color: colors.heading },
  actionsBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    paddingVertical: 12,
    paddingHorizontal: 16,
    backgroundColor: colors.card,
  },
  actionBtn: {
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    ...cardShadow,
  },
  passBtn: {
    width: 48,
    height: 48,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  profileBtn: {
    width: 48,
    height: 48,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.link,
  },
  likeBtn: {
    width: 56,
    height: 56,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.inputBorder,
  },
});
