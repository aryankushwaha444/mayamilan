// src/screens/main/ProfileScreen.tsx
//
// Own matrimonial biodata screen. Web parity (client/src/pages/Profile.jsx).
//
// ─────────────────────────────────────────────────────────────────────────────
// [SEC-HARDEN H4] TRUST BOUNDARY — READ THIS BEFORE "hardening" this file further.
// This is a CLIENT screen. An attacker who controls their own device/client can
// bypass ANY check here. The genuine authority is the SERVER. What this file
// correctly does is DEFENSE-IN-DEPTH, not prevention:
//   • never crash on hostile data (every server value -> cleanText/orNS/cleanToken,
//     so an object/array/number can NEVER reach a <Text> child);
//   • never load an ungated image (resolveSafeMediaUrl https+allowlist choke point);
//   • never leak proxy/internals to the UI (errMsg shows only short plain messages);
//   • never fire a destructive action without a fail-closed confirm (type DELETE +
//     password presence; the SERVER verifies the password, not here);
//   • never hardcode a secret / log PII (none here).
// The REAL prevention is server-side and MUST hold (see the S1..S7 checklist in the
// PR/commit body): protect + SELF-SCOPE every endpoint by req.user._id (no IDOR),
// re-validate upload MIME/size/dimensions server-side with a server-assigned
// public_id, verify photo ownership on delete/primary, re-verify the password +
// rate-limit + implement the 15-day grace on delete-account, keep error bodies
// short/user-safe, and use https in production. Do NOT add client "encryption" of
// the password or client-side "authorization" — that is theater and can regress the
// real server check. Do NOT convert getImagePicker's lazy literal require into an
// eager top-level import of a native module (that red-screens init when the native
// side is unlinked — the clipboard lesson).
// ─────────────────────────────────────────────────────────────────────────────
//
// THIS TURN: the pink "Sign Out" button is REPLACED by the web "Danger Zone"
// card + a full delete-account modal (password confirm unless OAuth, type-DELETE
// confirm, 15-day grace copy, the 4-item removal list). The request contract is
// read VERBATIM from Profile.jsx handleDeleteAccount:
//   DELETE /api/account  body { password } via axios { data: {...} }  (oauth -> undefined)
// Mobile adaptations (NOT blind copies): no localStorage on RN -> rely on
//   AuthContext.logout() + the auth-gated root navigator (optional LOGIN_ROUTE);
//   DOM focus-trap/Escape/scroll-lock -> <Modal> + KeyboardAvoidingView + internal
//   ScrollView; 1-arg toast; password sent RAW (never cleaned/capped -> would break
//   the server hash). Sign-out is not lost: it remains in Settings, matching web
//   (whose profile page has no logout button).
//
// CARRIED-FORWARD (unchanged & verified): honest "Not specified" fallbacks (no
// fabricated astro/education/family data), server-gated verified badge, the single
// media choke point resolveSafeMediaUrl -> postDeliveryUrl (GIF passthrough, bundled
// fallback), the photo grid + add/delete/set-primary/lightbox with the CONFIRMED
// /api/users/me/photos contract (plain auto-detect upload, encodeURIComponent ids),
// loading/error/pull-to-refresh, and primitive-only <Text> children (no server object
// can ever reach a React child). No -fill/-solid icon names (Ionicons has none).

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"; // [SEC-HARDEN H2] +useRef
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  Modal,
  TextInput,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";

import RemoteImage from "../../components/common/RemoteImage";
import PostLightbox from "../../components/feed/PostLightbox";
import { ConfirmDialog } from "../../components/ui";

import { colors, brand, radius, cardShadow } from "../../theme";
import { useAuth } from "../../context/AuthContext";
import { useAlert } from "../../context/AlertContext";
import { getMyProfile } from "../../api/user";
import { api } from "../../api/client";
import { resolveSafeMediaUrl, postDeliveryUrl } from "../../utils/media";

// depth-2 (src/screens/main/) => 3 hops to Mobile/assets
const DEFAULT_AVATAR = require("../../../assets/default-avatar.png");

// ── web parity limits (client/src/pages/Profile.jsx) ──
const MAX_PHOTOS = 6;
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB  (CLIENT best-effort only; the SERVER re-validates size/MIME/dimensions — see S3)
const ALLOWED_IMAGE_MIME = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);

// ── CONFIRMED against client/src/services/userService.js (web is the source of
// truth; the 404 toast's echoed path proved the old base was the only wrong token).
// Mobile api writes paths WITH the /api prefix (cf. the working /api/posts, /api/users/me).
// delete & primary inherit this constant -> no further edit needed for them; they
// already use encodeURIComponent(id) exactly like the web (Express decodes %2F into
// req.params, so the slashed Cloudinary public_id survives).
const PHOTO_ENDPOINT = "/api/users/me/photos"; // POST / DELETE :encId / PUT :encId/primary
const PHOTO_FORM_FIELD = "photo"; // multer field name on the server (web: formData.append("photo", file))

// ── delete-account (CONFIRMED against client/src/pages/Profile.jsx handleDeleteAccount) ──
// Web: api.delete("/account", { data: { password } }) with baseURL /api -> /api/account.
// Mobile api prefixes /api, so the same server route is addressed as "/api/account".
const ACCOUNT_ENDPOINT = "/api/account";
// If your root navigator is NOT auth-gated (i.e. logging out does NOT auto-swap to the
// login screen), set this to your login route name and handleDeleteAccount will navigate
// there after logout(). Left empty by default so we never navigate to an unverified route
// (a wrong name throws a red screen); the auth gate is the common, safe path.
const LOGIN_ROUTE = "";
const SAVED_POSTS_ROUTE = "SavedPosts";
const REMOVE_BULLETS = [
  "Your profile and all photos",
  "All posts, comments, and reactions",
  "All messages and conversations",
  "All matches and connections",
];

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g;

// String-only cleaner: a non-string (object/array/number) yields "" so it can
// NEVER be dropped into a <Text> as a raw child. Use `orNS` for "Not specified".
const cleanText = (v: unknown, max = 120): string =>
  typeof v === "string"
    ? v.replace(CONTROL_CHARS_RE, "").trim().slice(0, max)
    : "";

const orNS = (v: unknown, max = 120): string =>
  cleanText(v, max) || "Not specified";

// A token may be a string or {label}; never render the object itself.
const cleanToken = (v: unknown, max = 40): string => {
  if (typeof v === "string") return cleanText(v, max);
  if (v && typeof v === "object") {
    const l = (v as any).label;
    if (typeof l === "string") return cleanText(l, max);
  }
  return "";
};

// Crash-proof lazy picker (same pattern as the working composer/chat upload).
// [SEC NOTE] LAZY LITERAL require inside try/catch is the CORRECT optional-native pattern
// (Metro accepts literal specifiers; a missing native side throws HERE, caught -> null ->
// toast). Do NOT hoist this to a top-level `import` of the native module — that red-screens
// app init when the native side is unlinked (the clipboard lesson).
const getImagePicker = (): any => {
  try {
    return require("expo-image-picker");
  } catch {
    return null;
  }
};

// [SEC-HARDEN H1] Only surface a SHORT, PLAIN, tag-free server message. A 502/503 from a
// proxy/render can return an HTML error page ("<!DOCTYPE html>..."); dumping even 160 chars
// of it into a toast leaks internal hostnames/paths to the UI. Reject HTML-shaped or
// over-long strings and fall back to a generic message (fail-closed on display). RN <Text>
// does NOT execute HTML, so this is info-leak hardening, not XSS prevention.
const HTMLISH_RE =
  /<\s*\/?\s*(html|head|body|div|script|style|!doctype|svg|p|br|a|img|span|font|ul|li|h[1-6])\b/i;
const isPlainMessage = (s: unknown): s is string =>
  typeof s === "string" &&
  s.length > 0 &&
  s.length <= 300 &&
  !HTMLISH_RE.test(s) &&
  !/^\s*<[/!]/.test(s);

// Real server message, control-stripped + capped; generic fallback. Reads ONLY response
// BODY fields (never headers/config), so no token/header can leak. [SEC-HARDEN H1]
const errMsg = (e: any, fb: string): string => {
  const d = e?.response?.data;
  const candidates = [
    typeof d?.message === "string" ? d.message : "",
    Array.isArray(d?.errors) && typeof d?.errors?.[0]?.message === "string"
      ? d.errors[0].message
      : "",
    typeof d === "string" ? d : "",
  ];
  const pick = candidates.find(isPlainMessage) || "";
  return cleanText(pick, 160) || fb;
};

type PhotoView = {
  publicId?: string;
  url: string; // gated raw url (trusted host)
  displayUri: string; // f_webp delivery (or original for gif)
  isPrimary: boolean;
};

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const { user, logout } = useAuth(); // user -> oauth gate; logout -> delete teardown
  const toast = useAlert();

  const [profile, setProfile] = useState<any>(user || {});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const [uploading, setUploading] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [photoToDelete, setPhotoToDelete] = useState<string | null>(null);
  const [deletingPhoto, setDeletingPhoto] = useState(false);
  const [primaryBusyId, setPrimaryBusyId] = useState<string | null>(null);

  // ── delete-account modal state (web Profile.jsx parity) ──
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const isOAuthUser = user?.oauthProvider === "google";

  // [SEC-HARDEN H2] stale-response guard: a rapid pull-to-refresh must not let an older
  // /me response overwrite a newer one (self data => not a cross-user leak, but a
  // confusing/incorrect UI state worth closing).
  const loadReqRef = useRef(0);

  // [SEC-HARDEN H3] defensive navigation: no-op instead of throw if the navigator isn't
  // ready. NOTE: navigate() to an UNREGISTERED route silently no-ops + logs in RN (it does
  // NOT throw), so the SavedPosts button's real requirement is registering the route
  // (open link [2]) — this helper is robustness, not a security control.
  const safeNavigate = useCallback(
    (name: string) => {
      try {
        if (typeof (navigation as any)?.isReady === "function" && !(navigation as any).isReady())
          return;
        (navigation as any)?.navigate?.(name);
      } catch {
        /* never let a navigation edge-case break the screen */
      }
    },
    [navigation],
  );

  const loadProfile = useCallback(async (isRefresh = false) => {
    const id = ++loadReqRef.current; // [SEC-HARDEN H2]
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const res: any = await getMyProfile();
      if (id !== loadReqRef.current) return; // [SEC-HARDEN H2] stale -> ignore
      const u = res?.user ?? res?.data?.user;
      if (u && typeof u === "object") setProfile(u);
    } catch (e: any) {
      if (id !== loadReqRef.current) return; // [SEC-HARDEN H2]
      // Keep any cached user on screen; surface a retryable error banner.
      setError(errMsg(e, "Couldn't load your profile"));
    } finally {
      if (id === loadReqRef.current) {
        // [SEC-HARDEN H2]
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadProfile(false);
  }, [loadProfile]);

  // 🔒 Gate EVERY photo url before it reaches the grid or the lightbox. Same
  // choke point as the feed: https + allowlist, no unsplash/wildcard. GIF keeps
  // original delivery; everything else gets the proven f_webp pin.
  const safePhotos = useMemo<PhotoView[]>(() => {
    const raw = Array.isArray(profile?.photos) ? profile.photos : [];
    const out: PhotoView[] = [];
    for (const p of raw.slice(0, MAX_PHOTOS)) {
      const rawUrl =
        typeof p === "string" ? p : p?.url || p?.secure_url || null;
      const gated = resolveSafeMediaUrl(rawUrl);
      if (!gated) continue; // blocked by gate -> degrade, never render
      const isGif =
        typeof p === "object" &&
        (p?.type === "gif" || /\.gif(\?|$)/i.test(gated));
      const displayUri = isGif ? gated : postDeliveryUrl(gated) || gated;
      const publicId =
        typeof p === "object"
          ? typeof p?.publicId === "string"
            ? p.publicId
            : typeof p?._id === "string"
              ? p._id
              : undefined
          : undefined;
      out.push({
        publicId,
        url: gated,
        displayUri,
        isPrimary: !!(typeof p === "object" && p?.isPrimary),
      });
    }
    return out;
  }, [profile?.photos]);

  const photoCount = safePhotos.length;
  const primaryPhoto =
    safePhotos.find((p) => p.isPrimary) || safePhotos[0] || null;
  const heroSource = primaryPhoto
    ? { uri: primaryPhoto.displayUri }
    : DEFAULT_AVATAR;

  // ── display values: NO fabricated defaults ──
  const displayName = cleanText(profile?.name, 60) || "Member";
  const displayEmail = cleanText(profile?.email, 120);
  const displayGender = orNS(profile?.gender, 40);
  const displayGoal = orNS(profile?.relationshipGoal, 40);
  const displayOccupation = orNS(profile?.occupation, 60);
  const displayEducation = orNS(profile?.education, 60);
  const displayBio = cleanText(profile?.bio, 1000);

  const loc = profile?.location;
  const cityRaw = loc && typeof loc === "object" ? (loc as any).city : loc;
  const countryRaw =
    loc && typeof loc === "object" ? (loc as any).country : undefined;
  const displayCity = orNS(cityRaw, 60);
  const displayCountry = orNS(countryRaw, 40);

  const displayRashi = orNS(profile?.rashi, 40);
  const displayGotra = orNS(profile?.gotra, 40);
  const displayReligion = orNS(profile?.religion, 40);
  const displayCaste = orNS(profile?.caste, 40);

  const displayHeight = orNS(profile?.height, 30);
  const displayDiet = orNS(profile?.diet, 30);
  const displayFamilyType = orNS(profile?.familyType, 40);
  const displayFamilyValues = Array.isArray(profile?.familyValues)
    ? cleanText(
        profile.familyValues
          .map((v: unknown) => cleanToken(v, 40))
          .filter(Boolean)
          .join(" • "),
        120,
      ) || "Not specified"
    : orNS(profile?.familyValues, 80);

  const interests = useMemo<string[]>(() => {
    const arr = Array.isArray(profile?.interests) ? profile.interests : [];
    return arr
      .map((i: unknown) => cleanToken(i, 40))
      .filter(Boolean)
      .slice(0, 20);
  }, [profile?.interests]);

  const applyPhotoPayload = useCallback(
    (payload: any) => {
      const photos = payload?.photos ?? payload?.user?.photos;
      if (Array.isArray(photos)) {
        setProfile((prev: any) => ({ ...prev, photos }));
      } else {
        void loadProfile(false); // fall back to a clean re-read
      }
    },
    [loadProfile],
  );

  // ── upload (web handleUploadPhoto parity) ──
  // [SEC NOTE] The MIME/size checks below are CLIENT best-effort UX only; the SERVER is
  // authoritative (magic-byte MIME, size, dimensions, server-assigned public_id — see S3).
  // A spoofed a.mimeType cannot bypass the server. Do not treat these as security.
  const pickAndUpload = useCallback(async () => {
    if (uploading || photoCount >= MAX_PHOTOS) return;
    try {
      const ImagePicker = getImagePicker();
      if (!ImagePicker) {
        toast.error(
          "Photo uploads need a fresh native build. Run: npx expo run:ios",
        );
        return;
      }
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        toast.error("Please allow photo access to add images.");
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsMultipleSelection: false,
        // force JPEG so iOS HEIC is converted at pick time (a server fileFilter
        // can never silent-skip a heic part); matches web, which re-encodes.
        format: "jpeg",
        quality: 0.8,
      });
      if (result.canceled || !result.assets?.length) return;
      const a = result.assets[0];
      if (!a.uri) return;
      const mime = (a.mimeType || "image/jpeg").toLowerCase();
      if (!ALLOWED_IMAGE_MIME.has(mime)) {
        toast.error("Only JPG, PNG, WebP or GIF images are allowed.");
        return;
      }
      // Skip the cap when fileSize is unknown (some pickers omit it) rather than
      // false-reject; the SERVER enforces the real size limit (S3).
      if (a.fileSize && a.fileSize > MAX_FILE_SIZE) {
        toast.error("Image must be under 10 MB.");
        return;
      }

      setUploading(true);
      const name = a.fileName || `profile-${Date.now()}.jpg`;
      const fd = new FormData();
      // OBJECT value (not the bare uri string) + filename 3rd arg = a real file
      // part; a string would become a text field the server drops.
      fd.append(
        PHOTO_FORM_FIELD,
        { uri: a.uri, type: mime, name } as any,
        name,
      );
      // Web parity (userService.uploadProfilePhoto): NO manual Content-Type and NO
      // transformRequest override. axios/RN auto-serialize the FormData body WITH
      // its multipart boundary; a hand-set "multipart/form-data" loses the boundary
      // and multer sees zero files. (The 3-arg fd.append below is still required in
      // RN — the filename 3rd arg is what makes the {uri,...} object a real file
      // part; do NOT "simplify" it to 2 args.)
      const { data } = await api.post(PHOTO_ENDPOINT, fd);
      applyPhotoPayload(data?.data ?? data);
      toast.success("Photo uploaded");
    } catch (e: any) {
      toast.error(errMsg(e, "Failed to upload photo"));
    } finally {
      setUploading(false);
    }
  }, [uploading, photoCount, toast, applyPhotoPayload]);

  // ── delete photo (web handleDeletePhoto parity) ──
  const doDeletePhoto = useCallback(async () => {
    const pid = photoToDelete;
    if (!pid) return;
    setDeletingPhoto(true);
    try {
      // encodeURIComponent(pid) guards path injection; the SERVER must also verify
      // this publicId belongs to req.user before deleting (S4).
      const { data } = await api.delete(
        `${PHOTO_ENDPOINT}/${encodeURIComponent(pid)}`,
      );
      applyPhotoPayload(data?.data ?? data);
      toast.success("Photo deleted");
    } catch (e: any) {
      toast.error(errMsg(e, "Failed to delete photo"));
    } finally {
      setDeletingPhoto(false);
      setPhotoToDelete(null);
    }
  }, [photoToDelete, toast, applyPhotoPayload]);

  // ── set primary (web handleSetPrimary parity) ──
  const doSetPrimary = useCallback(
    async (pid?: string) => {
      if (!pid || primaryBusyId) return;
      setPrimaryBusyId(pid);
      try {
        const { data } = await api.put(
          `${PHOTO_ENDPOINT}/${encodeURIComponent(pid)}/primary`,
        );
        applyPhotoPayload(data?.data ?? data);
        toast.success("Primary photo updated");
      } catch (e: any) {
        toast.error(errMsg(e, "Failed to update primary photo"));
      } finally {
        setPrimaryBusyId(null);
      }
    },
    [primaryBusyId, toast, applyPhotoPayload],
  );

  // ── delete ACCOUNT (web handleDeleteAccount parity) ──
  const closeDeleteModal = useCallback(() => {
    if (deleteLoading) return; // don't dismiss mid-request
    setShowDeleteModal(false);
    setDeletePassword(""); // clear the raw password from state on close
    setConfirmText("");
  }, [deleteLoading]);

  const handleDeleteAccount = useCallback(async () => {
    // Fail-closed client gates (presence only). The SERVER re-verifies the password
    // (bcrypt), rate-limits, and owns the 15-day grace/soft-delete (S5). A wrong
    // client check must never be able to authorize deletion.
    if (confirmText !== "DELETE") {
      toast.error("Confirmation required: type DELETE exactly.");
      return;
    }
    if (!isOAuthUser && !deletePassword) {
      toast.error("Password required to delete your account.");
      return;
    }
    setDeleteLoading(true);
    try {
      // Web parity: DELETE /account with the password in the REQUEST BODY via
      // axios { data: {...} } (a DELETE with a body needs the config key, not a
      // 2nd positional arg). Mobile api prefixes /api, so the server route
      // /api/account is addressed as "/api/account". OAuth users send no password
      // (undefined) exactly like web. The password is sent RAW (never cleaned/
      // capped) over the existing authenticated https channel, in the body (not
      // the URL/query), and is never persisted or logged.
      await api.delete(ACCOUNT_ENDPOINT, {
        data: { password: isOAuthUser ? undefined : deletePassword },
      });
      // Success: tear down the session. Web clears localStorage then calls
      // logout(); on React Native there is NO localStorage, and the mobile
      // AuthContext.logout() is the canonical teardown (clears the persisted
      // secure token + resets user state). We rely on logout() alone and let the
      // app's auth-gated root navigator swap to login; we do NOT hardcode a
      // navigate to an unverified route (a wrong name throws). If your root is
      // NOT auth-gated, set LOGIN_ROUTE above and it will be used here.
      toast.success(
        "Account deactivated. Log in within 15 days to reactivate.",
      );
      try {
        await logout();
      } catch {}
      if (LOGIN_ROUTE) {
        try {
          navigation.navigate(LOGIN_ROUTE);
        } catch {}
      }
    } catch (e: any) {
      toast.error(errMsg(e, "Failed to deactivate account"));
      setDeleteLoading(false); // keep modal open for retry / password fix
    }
  }, [confirmText, deletePassword, isOAuthUser, logout, navigation, toast]);

  if (loading) {
    return (
      <View style={[styles.center, { paddingTop: insets.top }]}>
        <ActivityIndicator size="large" color={brand.to} />
        <Text style={styles.centerSub}>Loading your profile…</Text>
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.topNav}>
        <Text style={styles.navTitle}>Matrimonial Biodata</Text>
        <View style={styles.navRight}>
          {/* Saved posts = the red-circled slot, left of the gear. Reuses navIconBtn so it is
              pixel-identical to the gear; bookmark-outline matches the gear's settings-outline
              family (Ionicons has bookmark + bookmark-outline, unlike the *-fill/-solid names
              this file's header avoids). [SEC-HARDEN H3] safeNavigate (no-ops if not ready). */}
          <TouchableOpacity
            style={styles.navIconBtn}
            onPress={() => safeNavigate(SAVED_POSTS_ROUTE)}
            accessibilityLabel="Saved posts"
          >
            <Ionicons name="bookmark-outline" size={20} color={colors.heading} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.navIconBtn}
            onPress={() => safeNavigate("Settings")}
            accessibilityLabel="Open settings"
          >
            <Ionicons name="settings-outline" size={20} color={colors.heading} />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void loadProfile(true)}
            tintColor={brand.to}
            colors={[brand.to]}
          />
        }
      >
        {error ? (
          <View style={styles.errorBanner}>
            <Ionicons name="cloud-offline-outline" size={18} color="#DC2626" />
            <Text style={styles.errorTxt} numberOfLines={2}>
              {error}
            </Text>
            <TouchableOpacity
              style={styles.errorRetry}
              onPress={() => void loadProfile(false)}
              accessibilityLabel="Retry loading profile"
            >
              <Text style={styles.errorRetryTxt}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {/* HERO */}
        <View style={[styles.heroCard, cardShadow]}>
          <RemoteImage
            source={heroSource as any}
            style={styles.heroImage}
            resizeMode="cover"
            recyclingKey="profile-hero"
            fallbackSource={DEFAULT_AVATAR}
          />
          <LinearGradient
            colors={["transparent", "rgba(15, 23, 42, 0.85)"]}
            style={styles.heroGradient}
          >
            <View style={styles.heroNameRow}>
              <Text style={styles.heroName} numberOfLines={1}>
                {displayName}
              </Text>
              {/* 🔒 verified badge is SERVER truth, never hardcoded */}
              {profile?.isVerified ? (
                <Ionicons name="checkmark-circle" size={22} color="#38bdf8" />
              ) : null}
            </View>
            <Text style={styles.heroSub} numberOfLines={1}>
              {displayOccupation} • {displayCity}
            </Text>
          </LinearGradient>
        </View>

        <TouchableOpacity
          style={styles.editProfileBtn}
          onPress={() => safeNavigate("EditProfile")} // [SEC-HARDEN H3]
          accessibilityLabel="Edit matrimonial biodata"
        >
          <Ionicons name="pencil" size={18} color="#ffffff" />
          <Text style={styles.editProfileBtnText}>
            Edit Matrimonial Biodata
          </Text>
        </TouchableOpacity>

        {/* PHOTOS (web parity: grid + add/delete/set-primary/lightbox) */}
        <View style={styles.sectionCard}>
          <View style={styles.photosHead}>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>Your Photos</Text>
              <Text style={styles.photosCount}>
                {photoCount}/{MAX_PHOTOS} photos
              </Text>
            </View>
            <TouchableOpacity
              style={[
                styles.addPhotoBtn,
                (uploading || photoCount >= MAX_PHOTOS) && styles.btnOff,
              ]}
              onPress={pickAndUpload}
              disabled={uploading || photoCount >= MAX_PHOTOS}
              accessibilityRole="button"
              accessibilityLabel={`Add photo. ${photoCount} of ${MAX_PHOTOS} uploaded`}
            >
              {uploading ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <>
                  <Ionicons name="add" size={16} color="#fff" />
                  <Text style={styles.addPhotoTxt}>Add Photo</Text>
                </>
              )}
            </TouchableOpacity>
          </View>

          {photoCount > 0 ? (
            <View style={styles.photoGrid}>
              {safePhotos.map((photo, index) => {
                const pid = photo.publicId;
                return (
                  <View key={pid || `idx-${index}`} style={styles.photoCell}>
                    <TouchableOpacity
                      activeOpacity={0.9}
                      onPress={() => setLightboxIndex(index)}
                      accessibilityLabel={`Open photo ${index + 1} full screen`}
                    >
                      <RemoteImage
                        source={{ uri: photo.displayUri }}
                        style={styles.photoImage}
                        resizeMode="cover"
                        recyclingKey={`profile-photo-${index}`}
                      />
                    </TouchableOpacity>

                    {photo.isPrimary ? (
                      <View style={styles.primaryBadge} pointerEvents="none">
                        <Ionicons name="star" size={10} color="#fff" />
                        <Text style={styles.primaryBadgeTxt}>Primary</Text>
                      </View>
                    ) : null}

                    <View style={styles.photoActions}>
                      {!photo.isPrimary ? (
                        <TouchableOpacity
                          style={styles.photoActBtn}
                          onPress={() => doSetPrimary(pid)}
                          disabled={!pid || !!primaryBusyId || deletingPhoto}
                          accessibilityRole="button"
                          accessibilityLabel={`Set photo ${index + 1} as primary`}
                        >
                          {primaryBusyId === pid ? (
                            <ActivityIndicator
                              size="small"
                              color={colors.heading}
                            />
                          ) : (
                            <Ionicons
                              name="star-outline"
                              size={15}
                              color={colors.heading}
                            />
                          )}
                        </TouchableOpacity>
                      ) : null}
                      <TouchableOpacity
                        style={styles.photoActBtn}
                        onPress={() => pid && setPhotoToDelete(pid)}
                        disabled={!pid || deletingPhoto || uploading}
                        accessibilityRole="button"
                        accessibilityLabel={`Delete photo ${index + 1}`}
                      >
                        <Ionicons
                          name="trash-outline"
                          size={15}
                          color={colors.danger}
                        />
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })}
            </View>
          ) : (
            <View style={styles.emptyPhotos}>
              <Ionicons
                name="images-outline"
                size={40}
                color={colors.subtext}
              />
              <Text style={styles.emptyTitle}>Add your first photo</Text>
              <Text style={styles.emptySub}>
                Profiles with photos are more likely to get noticed.
              </Text>
              <TouchableOpacity
                style={styles.addPhotoBtn}
                onPress={pickAndUpload}
                disabled={uploading}
                accessibilityRole="button"
                accessibilityLabel="Upload your first photo"
              >
                {uploading ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <>
                    <Ionicons name="camera" size={16} color="#fff" />
                    <Text style={styles.addPhotoTxt}>Upload Photo</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* IDENTITY / CONTACT */}
        <View style={styles.sectionCard}>
          <View style={styles.identityRow}>
            <RemoteImage
              source={heroSource as any}
              style={styles.identityAvatar}
              resizeMode="cover"
              fallbackSource={DEFAULT_AVATAR}
            />
            <View style={{ flex: 1 }}>
              <Text style={styles.identityName} numberOfLines={1}>
                {displayName}
              </Text>
              {displayEmail ? (
                <Text style={styles.identityEmail} numberOfLines={1}>
                  {displayEmail}
                </Text>
              ) : null}
            </View>
          </View>

          <View style={styles.gridDetails}>
            <View style={styles.gridItem}>
              <Text style={styles.itemLabel}>Gender</Text>
              <Text style={styles.itemValue}>{displayGender}</Text>
            </View>
            <View style={styles.gridItem}>
              <Text style={styles.itemLabel}>Relationship Goal</Text>
              <Text style={styles.itemValue}>{displayGoal}</Text>
            </View>
          </View>

          <View style={styles.bioBlock}>
            <Text style={styles.itemLabel}>Bio</Text>
            <Text style={styles.bioText}>
              {displayBio || "Tell people a little about yourself."}
            </Text>
          </View>

          {interests.length > 0 ? (
            <View style={styles.chips}>
              {interests.map((it, i) => (
                <View key={`int-${i}`} style={styles.chip}>
                  <Text style={styles.chipTxt}>{it}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>

        {/* HOROSCOPE */}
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

        {/* EDUCATION & CAREER */}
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

        {/* FAMILY */}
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
              <Text style={styles.itemValue}>{displayFamilyValues}</Text>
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

        {/* DANGER ZONE (web parity) — REPLACES the old "Sign Out" button.
            Sign-out is not lost: it remains in Settings, matching web, whose
            profile page has no logout button (logout only runs in this flow). */}
        <View style={styles.dangerCard}>
          <View style={styles.dangerHeadRow}>
            <View style={styles.dangerIconBox}>
              <Ionicons name="alert-circle" size={20} color={colors.danger} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.dangerTitle}>Danger Zone</Text>
              <Text style={styles.dangerSub}>
                These actions are permanent and cannot be undone. Please be
                careful.
              </Text>
            </View>
          </View>

          <View style={styles.dangerPanel}>
            <View style={{ flex: 1 }}>
              <Text style={styles.dangerPanelTitle}>Delete my account</Text>
              <Text style={styles.dangerPanelDesc}>
                Your account will be deactivated immediately and permanently
                deleted after 15 days. You can reactivate by logging in during
                the grace period.
              </Text>
            </View>
          </View>
          <TouchableOpacity
            style={styles.dangerBtn}
            onPress={() => setShowDeleteModal(true)}
            accessibilityRole="button"
            accessibilityLabel="Delete account"
          >
            <Ionicons name="trash" size={16} color="#fff" />
            <Text style={styles.dangerBtnTxt}>Delete Account</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      <PostLightbox
        visible={lightboxIndex !== null}
        photos={safePhotos.map((p) => ({ uri: p.displayUri }))}
        initialIndex={lightboxIndex ?? 0}
        onClose={() => setLightboxIndex(null)}
      />

      <ConfirmDialog
        visible={photoToDelete !== null}
        title="Delete this photo?"
        message="This photo will be permanently removed from your profile. This action cannot be undone."
        confirmText="Delete"
        cancelText="Cancel"
        danger
        onConfirm={doDeletePhoto}
        onCancel={() => {
          if (!deletingPhoto) setPhotoToDelete(null);
        }}
      />

      {/* DELETE-ACCOUNT MODAL (web Profile.jsx parity; RN adaptation of the DOM
          overlay: <Modal> + KeyboardAvoidingView + internal scrolling body, no
          focus-trap/Escape/scroll-lock JS which don't apply to React Native). */}
      <Modal
        visible={showDeleteModal}
        transparent
        animationType="fade"
        onRequestClose={closeDeleteModal}
        statusBarTranslucent
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.modalOuter}
        >
          <TouchableOpacity
            style={styles.modalBackdrop}
            activeOpacity={1}
            onPress={closeDeleteModal}
            accessibilityLabel="Close"
          />
          <View style={styles.modalCard}>
            <View style={styles.modalHead}>
              <View style={styles.modalHeadLeft}>
                <Ionicons name="alert-circle" size={20} color={colors.danger} />
                <Text style={styles.modalTitle}>Delete Your Account</Text>
              </View>
              <TouchableOpacity
                onPress={closeDeleteModal}
                disabled={deleteLoading}
                hitSlop={8}
                accessibilityLabel="Close"
              >
                <Ionicons name="close" size={22} color={colors.subtext} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.modalBody}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.modalWarn}>
                <Ionicons name="information-circle" size={18} color="#d97706" />
                <Text style={styles.modalWarnTxt}>
                  <Text style={styles.modalWarnStrong}>
                    15-day grace period:{" "}
                  </Text>
                  Your account will be hidden immediately but permanently
                  deleted after 15 days. You can reactivate by logging in during
                  that time.
                </Text>
              </View>

              <Text style={styles.modalRemoveLead}>
                This will permanently remove:
              </Text>
              {REMOVE_BULLETS.map((b, i) => (
                <View key={`rb-${i}`} style={styles.modalBulletRow}>
                  <Text style={styles.modalBulletDot}>•</Text>
                  <Text style={styles.modalBulletTxt}>{b}</Text>
                </View>
              ))}

              {isOAuthUser ? (
                <View style={styles.modalOauthRow}>
                  <Ionicons name="logo-google" size={16} color="#2563eb" />
                  <Text style={styles.modalOauthTxt}>
                    You signed in with Google — no password required.
                  </Text>
                </View>
              ) : (
                <View style={styles.modalField}>
                  <Text style={styles.modalLabel}>Confirm your password</Text>
                  <TextInput
                    style={styles.modalInput}
                    value={deletePassword}
                    onChangeText={setDeletePassword}
                    secureTextEntry
                    placeholder="Enter your password"
                    placeholderTextColor={colors.placeholder}
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!deleteLoading}
                    // NOTE: intentionally NOT cleaned/capped — a password is opaque
                    // bytes the server hashes; truncating or stripping control chars
                    // client-side would change the hash and cause a false 401. Send
                    // it raw, exactly like the web. The SERVER verifies it (S5).
                    accessibilityLabel="Confirm password"
                  />
                </View>
              )}

              <View style={styles.modalField}>
                <Text style={styles.modalLabel}>Type DELETE to confirm</Text>
                <TextInput
                  style={styles.modalInput}
                  value={confirmText}
                  onChangeText={(v) => setConfirmText(v.slice(0, 16))}
                  placeholder="DELETE"
                  placeholderTextColor={colors.placeholder}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  editable={!deleteLoading}
                  accessibilityLabel="Type DELETE to confirm"
                />
              </View>
            </ScrollView>

            <View style={styles.modalFoot}>
              <TouchableOpacity
                style={styles.modalCancel}
                onPress={closeDeleteModal}
                disabled={deleteLoading}
                accessibilityRole="button"
              >
                <Text style={styles.modalCancelTxt}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.modalConfirm,
                  (deleteLoading ||
                    confirmText !== "DELETE" ||
                    (!isOAuthUser && !deletePassword)) &&
                    styles.btnOff,
                ]}
                onPress={handleDeleteAccount}
                disabled={
                  deleteLoading ||
                  confirmText !== "DELETE" ||
                  (!isOAuthUser && !deletePassword)
                }
                accessibilityRole="button"
                accessibilityLabel="Yes, delete my account"
              >
                {deleteLoading ? (
                  <>
                    <ActivityIndicator size="small" color="#fff" />
                    <Text style={styles.modalConfirmTxt}>Deactivating…</Text>
                  </>
                ) : (
                  <>
                    <Ionicons name="trash" size={16} color="#fff" />
                    <Text style={styles.modalConfirmTxt}>
                      Yes, Delete My Account
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.pageBg },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  centerSub: { fontSize: 13, color: colors.subtext },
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
  navTitle: { fontSize: 20, fontWeight: "800", color: colors.heading },
  navIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.inputFill,
    alignItems: "center",
    justifyContent: "center",
  },
  // right-side icon group: topNav is space-between (title left, this row right), and inside the
  // row the bookmark sits immediately LEFT of the gear with the section-card's 8px rhythm.
  navRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  scroll: { padding: 16, gap: 14, paddingBottom: 40 },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#fef2f2",
    borderWidth: 1,
    borderColor: "#fecaca",
    borderRadius: radius.card,
    padding: 12,
  },
  errorTxt: { flex: 1, fontSize: 13, color: "#DC2626", fontWeight: "600" },
  errorRetry: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.button,
    backgroundColor: "#DC2626",
  },
  errorRetryTxt: { color: "#fff", fontWeight: "800", fontSize: 12 },
  heroCard: {
    width: "100%",
    height: 280,
    borderRadius: radius.card,
    overflow: "hidden",
    position: "relative",
  },
  heroImage: { width: "100%", height: "100%" },
  heroGradient: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    padding: 18,
  },
  heroNameRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  heroName: { fontSize: 24, fontWeight: "800", color: "#ffffff", flex: 1 },
  heroSub: { fontSize: 14, color: "#cbd5e1", marginTop: 2 },
  editProfileBtn: {
    backgroundColor: brand.to,
    paddingVertical: 13,
    borderRadius: radius.button,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  editProfileBtnText: { color: "#ffffff", fontWeight: "700", fontSize: 15 },
  sectionCard: {
    backgroundColor: "#ffffff",
    padding: 16,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    gap: 12,
  },
  sectionHeaderRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  sectionTitle: { fontSize: 16, fontWeight: "800", color: colors.heading },
  photosHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  photosCount: { fontSize: 12, color: colors.subtext, marginTop: 2 },
  addPhotoBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: brand.from,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: radius.button,
  },
  addPhotoTxt: { color: "#fff", fontWeight: "800", fontSize: 13 },
  btnOff: { opacity: 0.5 },
  photoGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  photoCell: {
    width: "48%",
    height: 150,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: colors.inputFill,
    position: "relative",
  },
  photoImage: { width: "100%", height: "100%" },
  primaryBadge: {
    position: "absolute",
    top: 6,
    left: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: "rgba(37,99,235,0.92)",
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
  },
  primaryBadgeTxt: { color: "#fff", fontSize: 10, fontWeight: "800" },
  photoActions: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 6,
    padding: 6,
    backgroundColor: "rgba(255,255,255,0.55)",
  },
  photoActBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: "rgba(255,255,255,0.95)",
    alignItems: "center",
    justifyContent: "center",
  },
  emptyPhotos: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 28,
    gap: 8,
  },
  emptyTitle: { fontSize: 15, fontWeight: "800", color: colors.heading },
  emptySub: {
    fontSize: 13,
    color: colors.subtext,
    textAlign: "center",
    lineHeight: 19,
  },
  identityRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  identityAvatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.inputFill,
  },
  identityName: { fontSize: 16, fontWeight: "800", color: colors.heading },
  identityEmail: { fontSize: 12.5, color: colors.subtext, marginTop: 2 },
  bioBlock: { gap: 4 },
  bioText: { fontSize: 14.5, lineHeight: 21, color: colors.label },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: colors.inputFill,
    borderWidth: 1,
    borderColor: colors.inputBorder,
  },
  chipTxt: { fontSize: 12, fontWeight: "700", color: colors.heading },
  gridDetails: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  gridItem: {
    width: "48%",
    backgroundColor: colors.inputFill,
    padding: 10,
    borderRadius: 12,
  },
  itemLabel: { fontSize: 11, color: colors.subtext, fontWeight: "600" },
  itemValue: {
    fontSize: 14,
    color: colors.heading,
    fontWeight: "700",
    marginTop: 2,
  },
  // ── danger zone (web parity) ──
  dangerCard: {
    backgroundColor: "#ffffff",
    padding: 16,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    gap: 12,
  },
  dangerHeadRow: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  dangerIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: "#fef2f2",
    alignItems: "center",
    justifyContent: "center",
  },
  dangerTitle: { fontSize: 16, fontWeight: "800", color: colors.heading },
  dangerSub: {
    fontSize: 12.5,
    color: colors.subtext,
    marginTop: 2,
    lineHeight: 17,
  },
  dangerPanel: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#0f172a",
    borderRadius: 14,
    padding: 14,
  },
  dangerPanelTitle: { fontSize: 14, fontWeight: "800", color: "#ffffff" },
  dangerPanelDesc: {
    fontSize: 12,
    color: "#cbd5e1",
    marginTop: 4,
    lineHeight: 17,
  },
  dangerBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.danger,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radius.button,
  },
  dangerBtnTxt: { color: "#fff", fontWeight: "800", fontSize: 13 },
  // ── delete-account modal ──
  modalOuter: { flex: 1, justifyContent: "center", padding: 18 },
  modalBackdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  modalCard: {
    backgroundColor: "#ffffff",
    borderRadius: radius.card,
    padding: 16,
    gap: 12,
    maxHeight: "86%",
    ...cardShadow,
  },
  modalHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  modalHeadLeft: { flexDirection: "row", alignItems: "center", gap: 8 },
  modalTitle: { fontSize: 16, fontWeight: "800", color: colors.heading },
  // scroll-bounded body inside the maxHeight card (same trick as the comment sheet)
  modalBody: { flexGrow: 1, flexShrink: 1, minHeight: 0 },
  modalWarn: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    backgroundColor: "#fffbeb",
    borderWidth: 1,
    borderColor: "#fde68a",
    borderRadius: 12,
    padding: 12,
  },
  modalWarnTxt: { flex: 1, fontSize: 12.5, color: "#92400e", lineHeight: 18 },
  modalWarnStrong: { fontWeight: "800" },
  modalRemoveLead: {
    fontSize: 13,
    fontWeight: "800",
    color: colors.heading,
    marginTop: 4,
  },
  modalBulletRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    paddingVertical: 2,
  },
  modalBulletDot: { fontSize: 13, color: colors.subtext, width: 10 },
  modalBulletTxt: {
    flex: 1,
    fontSize: 13,
    color: colors.label,
    lineHeight: 18,
  },
  modalOauthRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#eff6ff",
    borderRadius: 12,
    padding: 12,
  },
  modalOauthTxt: { flex: 1, fontSize: 12.5, color: "#1e3a8a" },
  modalField: { gap: 6, marginTop: 4 },
  modalLabel: { fontSize: 12.5, fontWeight: "700", color: colors.heading },
  modalInput: {
    backgroundColor: colors.inputFill,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.heading,
  },
  modalFoot: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 10,
    marginTop: 4,
  },
  modalCancel: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radius.button,
    backgroundColor: colors.inputFill,
  },
  modalCancelTxt: { color: colors.subtext, fontWeight: "700", fontSize: 13 },
  modalConfirm: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.danger,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radius.button,
  },
  modalConfirmTxt: { color: "#fff", fontWeight: "800", fontSize: 13 },
});