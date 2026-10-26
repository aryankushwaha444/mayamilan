// src/screens/main/ProfileScreen.tsx
//
// Own matrimonial biodata screen.
//
// SECURITY FIXES:
// - removed hardcoded images.unsplash.com fallback
// - all remote photos pass isSafeMediaUrl + normalizeMediaUrl
// - all displayed strings are control-char stripped and capped
// - uses RemoteImage for iOS-safe rendering

import React, { useMemo, useState, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";

import RemoteImage from "../../components/common/RemoteImage";

import { colors, brand, radius, cardShadow } from "../../theme";
import { useAuth } from "../../context/AuthContext";
import { getMyProfile } from "../../api/user";
import { isSafeMediaUrl, normalizeMediaUrl } from "../../utils/media";

const DEFAULT_AVATAR = require("../../../assets/default-avatar.png");

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g;

const cleanText = (v: unknown, max = 120): string =>
  typeof v === "string"
    ? v.replace(CONTROL_CHARS_RE, "").trim().slice(0, max)
    : "";

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const { user, logout } = useAuth();

  const [profile, setProfile] = useState<any>(user || {});

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const res = await getMyProfile();
        if (!cancelled && res?.user) setProfile(res.user);
      } catch {
        // Keep cached user profile on network failure.
      }
    }

    load();

    return () => {
      cancelled = true;
    };
  }, [user]);

  const primaryPhotoUri = useMemo(() => {
    const photos = Array.isArray(profile?.photos) ? profile.photos : [];

    const raw =
      photos.find((p: any) => p?.isPrimary)?.url || photos?.[0]?.url || null;

    const safe = isSafeMediaUrl(raw) ? raw : null;
    return safe ? normalizeMediaUrl(safe) : null;
  }, [profile?.photos]);

  const displayName = cleanText(profile?.name, 60) || "MayaMilan Member";
  const displayOccupation =
    cleanText(profile?.occupation, 60) || "Professional";
  const displayCity = cleanText(profile?.location?.city, 60) || "Kathmandu";
  const displayBio =
    cleanText(profile?.bio, 500) ||
    "Namaste! Welcome to my matrimonial profile. Looking forward to connecting with someone who values family, culture, and mutual growth.";

  const displayRashi = cleanText(profile?.rashi, 40) || "Tula (Libra)";
  const displayGotra = cleanText(profile?.gotra, 40) || "Kashyap";
  const displayReligion = cleanText(profile?.religion, 40) || "Hinduism";
  const displayCaste = cleanText(profile?.caste, 40) || "Brahmin";

  const displayEducation =
    cleanText(profile?.education, 60) || "Master's Degree";
  const displayHeight = cleanText(profile?.height, 30) || "5 ft 6 in";
  const displayDiet = cleanText(profile?.diet, 30) || "Vegetarian";

  const displayFamilyType =
    cleanText(profile?.familyType, 40) || "Nuclear Family";
  const displayCountry = cleanText(profile?.location?.country, 40) || "Nepal";

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.topNav}>
        <Text style={styles.navTitle}>Matrimonial Biodata</Text>

        <View style={{ flexDirection: "row", gap: 10 }}>
          <TouchableOpacity
            style={styles.navIconBtn}
            onPress={() => navigation.navigate("Settings")}
            accessibilityLabel="Open settings"
          >
            <Ionicons
              name="settings-outline"
              size={20}
              color={colors.heading}
            />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.heroCard, cardShadow]}>
          <RemoteImage
            source={primaryPhotoUri ? { uri: primaryPhotoUri } : DEFAULT_AVATAR}
            style={styles.heroImage}
            resizeMode="cover"
            recyclingKey="profile-hero"
          />

          <LinearGradient
            colors={["transparent", "rgba(15, 23, 42, 0.85)"]}
            style={styles.heroGradient}
          >
            <View style={styles.heroNameRow}>
              <Text style={styles.heroName} numberOfLines={1}>
                {displayName}
              </Text>
              <Ionicons name="checkmark-circle" size={22} color="#38bdf8" />
            </View>

            <Text style={styles.heroSub} numberOfLines={1}>
              {displayOccupation} • {displayCity}
            </Text>
          </LinearGradient>
        </View>

        <TouchableOpacity
          style={styles.editProfileBtn}
          onPress={() => navigation.navigate("EditProfile")}
          accessibilityLabel="Edit matrimonial biodata"
        >
          <Ionicons name="pencil" size={18} color="#ffffff" />
          <Text style={styles.editProfileBtnText}>
            Edit Matrimonial Biodata
          </Text>
        </TouchableOpacity>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>About Me</Text>
          <Text style={styles.bioText}>{displayBio}</Text>
        </View>

        <View style={styles.sectionCard}>
          <View style={styles.sectionHeaderRow}>
            <Ionicons name="moon" size={18} color={brand.to} />
            <Text style={styles.sectionTitle}>
              Horoscope & Astrological Details
            </Text>
          </View>

          <View style={styles.gridDetails}>
            <View style={styles.gridItem}>
              <Text style={styles.itemLabel}>Rashi (Zodiac)</Text>
              <Text style={styles.itemValue}>{displayRashi}</Text>
            </View>

            <View style={styles.gridItem}>
              <Text style={styles.itemLabel}>Gotra</Text>
              <Text style={styles.itemValue}>{displayGotra}</Text>
            </View>

            <View style={styles.gridItem}>
              <Text style={styles.itemLabel}>Religion</Text>
              <Text style={styles.itemValue}>{displayReligion}</Text>
            </View>

            <View style={styles.gridItem}>
              <Text style={styles.itemLabel}>Caste / Community</Text>
              <Text style={styles.itemValue}>{displayCaste}</Text>
            </View>
          </View>
        </View>

        <View style={styles.sectionCard}>
          <View style={styles.sectionHeaderRow}>
            <Ionicons name="school" size={18} color={brand.to} />
            <Text style={styles.sectionTitle}>Education & Career</Text>
          </View>

          <View style={styles.gridDetails}>
            <View style={styles.gridItem}>
              <Text style={styles.itemLabel}>Highest Degree</Text>
              <Text style={styles.itemValue}>{displayEducation}</Text>
            </View>

            <View style={styles.gridItem}>
              <Text style={styles.itemLabel}>Occupation</Text>
              <Text style={styles.itemValue}>{displayOccupation}</Text>
            </View>

            <View style={styles.gridItem}>
              <Text style={styles.itemLabel}>Height</Text>
              <Text style={styles.itemValue}>{displayHeight}</Text>
            </View>

            <View style={styles.gridItem}>
              <Text style={styles.itemLabel}>Diet</Text>
              <Text style={styles.itemValue}>{displayDiet}</Text>
            </View>
          </View>
        </View>

        <View style={styles.sectionCard}>
          <View style={styles.sectionHeaderRow}>
            <Ionicons name="people" size={18} color={brand.to} />
            <Text style={styles.sectionTitle}>Family Background</Text>
          </View>

          <View style={styles.gridDetails}>
            <View style={styles.gridItem}>
              <Text style={styles.itemLabel}>Family Type</Text>
              <Text style={styles.itemValue}>{displayFamilyType}</Text>
            </View>

            <View style={styles.gridItem}>
              <Text style={styles.itemLabel}>Family Values</Text>
              <Text style={styles.itemValue}>Traditional & Progressive</Text>
            </View>

            <View style={styles.gridItem}>
              <Text style={styles.itemLabel}>Origin City</Text>
              <Text style={styles.itemValue}>{displayCity}</Text>
            </View>

            <View style={styles.gridItem}>
              <Text style={styles.itemLabel}>Country</Text>
              <Text style={styles.itemValue}>{displayCountry}</Text>
            </View>
          </View>
        </View>

        <TouchableOpacity
          style={styles.logoutBtn}
          onPress={logout}
          accessibilityLabel="Sign out"
        >
          <Ionicons name="log-out-outline" size={18} color={colors.danger} />
          <Text style={styles.logoutText}>Sign Out from MayaMilan</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.pageBg,
  },
  topNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingVertical: 12,
    backgroundColor: "#ffffff",
    borderBottomWidth: 1,
    borderBottomColor: colors.inputBorder,
  },
  navTitle: {
    fontSize: 20,
    fontWeight: "800",
    color: colors.heading,
  },
  navIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.inputFill,
    alignItems: "center",
    justifyContent: "center",
  },
  scroll: {
    padding: 16,
    gap: 14,
    paddingBottom: 40,
  },
  heroCard: {
    width: "100%",
    height: 280,
    borderRadius: 20,
    overflow: "hidden",
    position: "relative",
  },
  heroImage: {
    width: "100%",
    height: "100%",
  },
  heroGradient: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    padding: 18,
  },
  heroNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  heroName: {
    fontSize: 24,
    fontWeight: "800",
    color: "#ffffff",
    flex: 1,
  },
  heroSub: {
    fontSize: 14,
    color: "#cbd5e1",
    marginTop: 2,
  },
  editProfileBtn: {
    backgroundColor: brand.to,
    paddingVertical: 13,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  editProfileBtnText: {
    color: "#ffffff",
    fontWeight: "700",
    fontSize: 15,
  },
  sectionCard: {
    backgroundColor: "#ffffff",
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    gap: 10,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.heading,
  },
  bioText: {
    fontSize: 14.5,
    lineHeight: 21,
    color: colors.label,
  },
  gridDetails: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  gridItem: {
    width: "48%",
    backgroundColor: colors.inputFill,
    padding: 10,
    borderRadius: 12,
  },
  itemLabel: {
    fontSize: 11,
    color: colors.subtext,
    fontWeight: "600",
  },
  itemValue: {
    fontSize: 14,
    color: colors.heading,
    fontWeight: "700",
    marginTop: 2,
  },
  logoutBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
    backgroundColor: "#fef2f2",
    borderRadius: 14,
    marginTop: 8,
  },
  logoutText: {
    color: colors.danger,
    fontWeight: "700",
    fontSize: 15,
  },
});
