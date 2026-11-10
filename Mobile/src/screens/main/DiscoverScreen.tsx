import React, { useState, useCallback, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Alert,
  Image,
  Modal,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useNavigation, useFocusEffect } from "@react-navigation/native";
import { colors, brand, radius } from "../../theme";
import {
  getDiscoveryCandidates,
  likeCandidate,
  unlikeCandidate,
  CandidateUser,
  DiscoveryQuery,
} from "../../api/discovery";
import { ProfileCard, MatchCard } from "../../components/discovery";
import { useSocket } from "../../context/SocketContext";
import { fetchUnreadMessageCount } from "../../api/messages";
import Loader from "../../components/ui/Loader";
// depth-2 (src/screens/main/) => 3 hops to Mobile/assets (same convention as ProfileScreen's avatar)
const APP_ICON = require("../../../assets/icon.png");

// ── web parity (client/src/pages/Discover.jsx EMPTY_FILTERS) ──
const EMPTY_FILTERS = {
  minAge: "",
  maxAge: "",
  gender: "",
  city: "",
  relationshipGoal: "",
};
type Filters = typeof EMPTY_FILTERS;

// ── additive hardening (server already enforces these; client mirrors so bad state can't send junk) ──
const GENDER_WHITELIST = ["male", "female", "non-binary", "other"];
const GOAL_WHITELIST = [
  "serious",
  "marriage",
  "casual",
  "friendship",
  "not-sure",
];
const CITY_MAX_LEN = 100;

// Dropdown option sets: labels mirror the web <select> text, VALUES are the exact strings the
// server accepts ("" = any, omitted from the query — web parity).
const GENDER_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "Any gender" },
  { value: "female", label: "Brides (female)" },
  { value: "male", label: "Grooms (male)" },
  { value: "non-binary", label: "Non-binary" },
  { value: "other", label: "Other" },
];
const GOAL_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "Any goal" },
  { value: "serious", label: "Serious" },
  { value: "marriage", label: "Marriage" },
  { value: "casual", label: "Casual" },
  { value: "friendship", label: "Friendship" },
  { value: "not-sure", label: "Not sure" },
];

// Mirror web's input min/max + the server's validateAgeRange: only send a bound when it is a
// sane 18-100 integer; anything else is omitted (server then applies its 18-100 default).
const ageParam = (raw: string): number | null => {
  const t = raw.trim();
  if (!/^\d{1,3}$/.test(t)) return null;
  const n = Number(t);
  return n >= 18 && n <= 100 ? n : null;
};

// Dependency-free single-select dropdown (web <select> parity). RN's core Picker is removed and
// @react-native-picker/picker isn't in this project, so a Modal option-sheet is the safe, no-new-
// native-dep equivalent. Controlled: value + onChange only; renders the current label in a tap box.
function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);
  return (
    <View>
      <TouchableOpacity
        style={styles.selectBox}
        onPress={() => setOpen(true)}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${current?.label ?? ""}`}
      >
        <Text style={styles.selectText} numberOfLines={1}>
          {current?.label ?? label}
        </Text>
        <Ionicons name="chevron-down" size={16} color={colors.subtext} />
      </TouchableOpacity>
      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
      >
        <TouchableOpacity
          style={styles.selectBackdrop}
          activeOpacity={1}
          onPress={() => setOpen(false)}
        />
        <View style={styles.selectSheet}>
          <Text style={styles.selectTitle}>{label}</Text>
          {options.map((o) => (
            <TouchableOpacity
              key={o.value || `${label}-any`}
              style={[
                styles.selectOption,
                o.value === value && styles.selectOptionActive,
              ]}
              onPress={() => {
                onChange(o.value);
                setOpen(false);
              }}
            >
              <Text
                style={[
                  styles.selectOptionText,
                  o.value === value && styles.selectOptionTextActive,
                ]}
                numberOfLines={1}
              >
                {o.label}
              </Text>
              {o.value === value && (
                <Ionicons name="checkmark" size={16} color={colors.iconTint} />
              )}
            </TouchableOpacity>
          ))}
        </View>
      </Modal>
    </View>
  );
}

export default function DiscoverScreen() {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();

  const [candidates, setCandidates] = useState<CandidateUser[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [photoIndex, setPhotoIndex] = useState(0);
  const [loading, setLoading] = useState(true); // start true: no empty-state flash
  const [error, setError] = useState<string | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [matchAlert, setMatchAlert] = useState<CandidateUser | null>(null);
  const [isProcessingLike, setIsProcessingLike] = useState(false);
  const [currentLikeState, setCurrentLikeState] = useState<
    "none" | "liked" | "unmatched"
  >("none");

  // ── web-parity filter state: DRAFT (edited in the drawer) vs APPLIED (what the query uses).
  const [filters, setFilters] = useState<Filters>({ ...EMPTY_FILTERS });
  const [applied, setApplied] = useState<Filters>({ ...EMPTY_FILTERS });

  // REAL unread-message count for the header chat badge (replaces the hardcoded "2").
  const [unreadMessages, setUnreadMessages] = useState(0);
  const { socket } = useSocket();

  const activeFilterCount = Object.values(applied).filter(
    (v) => v !== "",
  ).length;

  const refreshUnreadBadge = useCallback(async () => {
    try {
      const { count } = await fetchUnreadMessageCount();
      setUnreadMessages(count);
    } catch {
      /* blip -> keep last known count; never fabricate a number */
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refreshUnreadBadge();
    }, [refreshUnreadBadge]),
  );

  useEffect(() => {
    if (!socket) return;
    const bump = () => void refreshUnreadBadge();
    socket.on("conversation_updated", bump);
    socket.on("unread_updated", bump);
    return () => {
      socket.off("conversation_updated", bump);
      socket.off("unread_updated", bump);
    };
  }, [socket, refreshUnreadBadge]);

  const fetchProfiles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const queryParams: DiscoveryQuery = { page: 1, limit: 10 };
      const min = ageParam(applied.minAge);
      const max = ageParam(applied.maxAge);
      if (min !== null) queryParams.minAge = min;
      if (max !== null) queryParams.maxAge = max;
      if (GENDER_WHITELIST.includes(applied.gender))
        queryParams.gender = applied.gender;
      if (applied.city.trim())
        queryParams.city = applied.city.trim().slice(0, CITY_MAX_LEN);
      if (GOAL_WHITELIST.includes(applied.relationshipGoal))
        queryParams.relationshipGoal = applied.relationshipGoal;

      const data = await getDiscoveryCandidates(queryParams);
      const users = data?.users || data || [];
      setCandidates(users);
      if (users.length > 0) {
        const firstUser = users[0];
        if (firstUser.isMatched) setCurrentLikeState("unmatched");
        else if (firstUser.isLiked) setCurrentLikeState("liked");
        else setCurrentLikeState("none");
      } else setCurrentLikeState("none");
    } catch (err: any) {
      console.error("Failed to fetch discovery candidates:", err);
      setCandidates([]);
      setError(
        err?.response?.status === 429
          ? "Too many requests. Please wait a moment and retry."
          : "Could not load profiles. Check your connection and retry.",
      );
    } finally {
      setLoading(false);
      setCurrentIndex(0);
      setPhotoIndex(0);
    }
  }, [applied]);

  useFocusEffect(
    useCallback(() => {
      fetchProfiles();
    }, [fetchProfiles]),
  );

  const setFilter = <K extends keyof Filters>(key: K, value: string) =>
    setFilters((prev) => ({ ...prev, [key]: value }));

  const handleApply = () => {
    setApplied({ ...filters });
    setShowFilters(false);
  };

  const handleClear = () => {
    setFilters({ ...EMPTY_FILTERS });
    setApplied({ ...EMPTY_FILTERS });
  };

  const current = candidates[currentIndex];

  const handleNext = () => {
    setPhotoIndex(0);
    if (currentIndex < candidates.length - 1) {
      const nextIndex = currentIndex + 1;
      setCurrentIndex(nextIndex);
      const nextUser = candidates[nextIndex];
      if (nextUser.isMatched) setCurrentLikeState("unmatched");
      else if (nextUser.isLiked) setCurrentLikeState("liked");
      else setCurrentLikeState("none");
    } else setCurrentIndex(candidates.length);
  };

  const onPass = () => {
    if (!current) return;
    handleNext();
  };

  const onLike = async () => {
    if (!current || isProcessingLike) return;
    setIsProcessingLike(true);
    const previousState = currentLikeState;
    try {
      if (currentLikeState === "liked") {
        setCurrentLikeState("none");
        await unlikeCandidate(current._id);
      } else {
        setCurrentLikeState("liked");
        const res = await likeCandidate(current._id);
        if (res?.matched) setMatchAlert(current);
      }
    } catch (err: any) {
      setCurrentLikeState(previousState);
      console.error("❌ Failed to toggle like:", err);
      Alert.alert("Update Failed", "Could not update database.");
    } finally {
      setIsProcessingLike(false);
    }
  };

  const onViewProfile = () => {
    if (current) navigation.navigate("UserProfile", { userId: current._id });
  };

  const prevPhoto = () =>
    setPhotoIndex((p) => (p > 0 ? p - 1 : (current?.photos?.length ?? 1) - 1));
  const nextPhoto = () =>
    setPhotoIndex((p) => (p < (current?.photos?.length ?? 1) - 1 ? p + 1 : 0));

  const getLikeButtonConfig = () => {
    switch (currentLikeState) {
      case "liked":
        return { icon: "heart-dislike", color: "#ef4444", size: 28 };
      case "unmatched":
        return { icon: "heart", color: brand.from, size: 28 };
      default:
        return { icon: "heart", color: brand.from, size: 28 };
    }
  };
  const likeConfig = getLikeButtonConfig();

  // ── web-shell parity: the header (icon/title/live chat badge/filter toggle) and the filter drawer
  //    are the persistent chrome and stay mounted through every state. ONLY the body region swaps
  //    between loader / error / empty / card — exactly like web keeps its navbar + composer and
  //    replaces just the results grid. (The previous version early-returned on loading/error/empty,
  //    which unmounted this header on every focus/apply refetch and hid the server-derived badge.)
  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <View style={styles.headerBrandRow}>
          <Image
            source={APP_ICON}
            style={styles.headerLogoImg}
            resizeMode="cover"
            accessibilityLabel="Maya Milan logo"
          />
          <Text style={styles.headerTitle}>Maya Milan</Text>
        </View>
        <View style={styles.headerRightActions}>
          <TouchableOpacity
            style={styles.chatHeaderBtn}
            onPress={() => navigation.navigate("Messages")}
            activeOpacity={0.7}
            accessibilityLabel="Open messages"
          >
            <Ionicons name="chatbubbles" size={19} color={colors.iconTint} />
            {unreadMessages > 0 && (
              <View style={styles.chatBadgeDot}>
                <Text style={styles.chatBadgeText}>
                  {unreadMessages > 99 ? "99+" : String(unreadMessages)}
                </Text>
              </View>
            )}
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.filterBtn, showFilters && styles.filterBtnActive]}
            onPress={() => setShowFilters(!showFilters)}
            activeOpacity={0.7}
            accessibilityLabel={
              activeFilterCount > 0
                ? `Filters, ${activeFilterCount} active`
                : "Open filters"
            }
          >
            <Ionicons
              name="options-outline"
              size={19}
              color={showFilters ? colors.white : colors.subtext}
            />
            {activeFilterCount > 0 && (
              <View style={styles.filterBadgeDot}>
                <Text style={styles.filterBadgeText}>
                  {activeFilterCount > 9 ? "9+" : String(activeFilterCount)}
                </Text>
              </View>
            )}
          </TouchableOpacity>
        </View>
      </View>

      {/* ═══ FILTER COMPOSER (web parity: age inputs + gender/goal DROPDOWNS + city input) ═══ */}
      {showFilters && (
        <View style={styles.filterDrawer}>
          <View style={styles.filterRow}>
            <Text style={styles.filterLabel}>Age range</Text>
            <View style={styles.ageRow}>
              <TextInput
                style={styles.input}
                placeholder="Min age"
                placeholderTextColor={colors.placeholder}
                value={filters.minAge}
                onChangeText={(v) =>
                  setFilter("minAge", v.replace(/\D/g, "").slice(0, 3))
                }
                keyboardType="number-pad"
                maxLength={3}
              />
              <TextInput
                style={styles.input}
                placeholder="Max age"
                placeholderTextColor={colors.placeholder}
                value={filters.maxAge}
                onChangeText={(v) =>
                  setFilter("maxAge", v.replace(/\D/g, "").slice(0, 3))
                }
                keyboardType="number-pad"
                maxLength={3}
              />
            </View>
          </View>

          {/* GENDER as a dropdown (web <select> parity), not chips */}
          <View style={styles.filterRow}>
            <Text style={styles.filterLabel}>Gender</Text>
            <FilterSelect
              label="Any gender"
              value={filters.gender}
              options={GENDER_OPTIONS}
              onChange={(v) => setFilter("gender", v)}
            />
          </View>

          {/* CITY: full-width, intrinsic-height input (NO flex:1) so it always has a tappable
              height and focuses/opens the keyboard reliably on iOS. */}
          <View style={styles.filterRow}>
            <Text style={styles.filterLabel}>City / Location</Text>
            <TextInput
              style={styles.fullInput}
              placeholder="e.g. Kathmandu, Pokhara..."
              placeholderTextColor={colors.placeholder}
              value={filters.city}
              onChangeText={(v) => setFilter("city", v.slice(0, CITY_MAX_LEN))}
              maxLength={CITY_MAX_LEN}
              autoCorrect={false}
              returnKeyType="done"
            />
          </View>

          {/* RELATIONSHIP GOAL as a dropdown (web <select> parity), not chips */}
          <View style={styles.filterRow}>
            <Text style={styles.filterLabel}>Relationship goal</Text>
            <FilterSelect
              label="Any goal"
              value={filters.relationshipGoal}
              options={GOAL_OPTIONS}
              onChange={(v) => setFilter("relationshipGoal", v)}
            />
          </View>

          <View style={styles.filterFooter}>
            <TouchableOpacity
              style={styles.clearBtn}
              onPress={handleClear}
              accessibilityLabel="Clear all filters"
            >
              <Ionicons
                name="close-circle-outline"
                size={14}
                color={colors.subtext}
              />
              <Text style={styles.clearBtnText}>Clear</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.applyFilterBtn, loading && styles.btnOff]}
              onPress={handleApply}
              disabled={loading}
              accessibilityLabel="Apply filters"
            >
              <Ionicons name="funnel" size={14} color={colors.white} />
              <Text style={styles.applyFilterText}>Apply Filters</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* ── BODY: the only region that changes with load state (web results-grid parity) ── */}
      <View style={styles.body}>
        {loading ? (
          <Loader
            full
            text="Discovering people near you"
            subtitle="Matching interests, location & goals"
            icon="compass"
          />
        ) : error ? (
          <View style={styles.centerContainer}>
            <Ionicons
              name="cloud-offline-outline"
              size={48}
              color={colors.subtext}
            />
            <Text style={styles.noMoreTitle}>Couldn’t load profiles</Text>
            <Text style={styles.noMoreSub}>{error}</Text>
            <TouchableOpacity
              style={styles.refreshBtn}
              onPress={() => fetchProfiles()}
            >
              <Ionicons name="refresh" size={16} color={colors.white} />
              <Text style={styles.refreshBtnText}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : !current || candidates.length === 0 ? (
          <View style={styles.centerContainer}>
            <Ionicons
              name="sparkles-outline"
              size={48}
              color={colors.subtext}
            />
            <Text style={styles.noMoreTitle}>No More Profiles</Text>
            <Text style={styles.noMoreSub}>
              {activeFilterCount > 0
                ? "No candidates match your current filters."
                : "You've explored all matrimonial candidates."}
            </Text>
            {activeFilterCount > 0 && (
              <TouchableOpacity style={styles.refreshBtn} onPress={handleClear}>
                <Ionicons
                  name="close-circle-outline"
                  size={16}
                  color={colors.white}
                />
                <Text style={styles.refreshBtnText}>Clear all filters</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={[
                styles.refreshBtn,
                activeFilterCount > 0 && { marginTop: 8 },
              ]}
              onPress={() => {
                setCurrentIndex(0);
                fetchProfiles();
              }}
            >
              <Ionicons name="refresh" size={16} color={colors.white} />
              <Text style={styles.refreshBtnText}>Reset & Refresh</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <ProfileCard
            user={current}
            photoIndex={photoIndex}
            onPhotoPrev={prevPhoto}
            onPhotoNext={nextPhoto}
            onViewProfile={onViewProfile}
            onPass={onPass}
            onLike={onLike}
            likeIcon={likeConfig.icon}
            likeColor={likeConfig.color}
            likeSize={likeConfig.size}
            isProcessingLike={isProcessingLike}
          />
        )}
      </View>

      <MatchCard
        user={matchAlert}
        onClose={() => setMatchAlert(null)}
        onSendMessage={() => {
          setMatchAlert(null);
          navigation.navigate("Messages");
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.pageBg },
  // persistent body region (header + drawer live above it and never unmount on state change)
  body: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.inputBorder,
    backgroundColor: colors.card,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: "900",
    color: colors.heading,
    letterSpacing: -0.5,
  },
  headerBrandRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  headerLogoImg: {
    width: 36,
    height: 36,
    borderRadius: radius.icon,
    backgroundColor: colors.inputFill,
  },
  headerRightActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  chatHeaderBtn: {
    width: 38,
    height: 38,
    borderRadius: radius.button,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  chatBadgeDot: {
    position: "absolute",
    top: -2,
    right: -2,
    backgroundColor: brand.from,
    borderRadius: 8,
    minWidth: 15,
    height: 15,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 2,
    borderWidth: 1.5,
    borderColor: colors.card,
  },
  chatBadgeText: { color: colors.white, fontSize: 8, fontWeight: "900" },
  filterBtn: {
    width: 38,
    height: 38,
    borderRadius: radius.button,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  filterBtnActive: {
    backgroundColor: colors.iconTint,
    borderColor: colors.iconTint,
  },
  filterBadgeDot: {
    position: "absolute",
    top: -2,
    right: -2,
    backgroundColor: colors.iconTint,
    borderRadius: 8,
    minWidth: 15,
    height: 15,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 2,
    borderWidth: 1.5,
    borderColor: colors.card,
  },
  filterBadgeText: { color: colors.white, fontSize: 8, fontWeight: "900" },
  // ── filter composer (web parity) ──
  filterDrawer: {
    backgroundColor: colors.card,
    padding: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.inputBorder,
    gap: 12,
  },
  filterRow: { gap: 6 },
  filterLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: colors.subtext,
    textTransform: "uppercase",
  },
  ageRow: { flexDirection: "row", gap: 8 },
  // row children: flex:1 sizes WIDTH here (works, as your 47/44 screenshot shows)
  input: {
    flex: 1,
    backgroundColor: colors.inputFill,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: radius.field,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: colors.heading,
    fontSize: 13,
  },
  // column child: NO flex (flex:1 in a content-height column sets flexBasis:0 and collapses the
  // height, which is why the city field wouldn't focus/open the keyboard). Intrinsic height instead.
  fullInput: {
    width: "100%",
    backgroundColor: colors.inputFill,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: radius.field,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: colors.heading,
    fontSize: 14,
  },
  // ── dropdown (web <select> parity, dependency-free) ──
  selectBox: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: colors.inputFill,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: radius.field,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  selectText: { flex: 1, fontSize: 14, color: colors.heading },
  selectBackdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(0,0,0,0.4)",
  },
  selectSheet: {
    position: "absolute",
    left: 20,
    right: 20,
    bottom: 40,
    backgroundColor: colors.card,
    borderRadius: radius.card,
    padding: 8,
    borderWidth: 1,
    borderColor: colors.inputBorder,
  },
  selectTitle: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.subtext,
    paddingHorizontal: 10,
    paddingVertical: 6,
    textTransform: "uppercase",
  },
  selectOption: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 12,
    borderRadius: radius.button,
  },
  selectOptionActive: { backgroundColor: colors.inputFill },
  selectOptionText: { fontSize: 14, color: colors.heading, flex: 1 },
  selectOptionTextActive: { fontWeight: "700", color: colors.iconTint },
  filterFooter: { flexDirection: "row", gap: 10, marginTop: 2 },
  clearBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radius.button,
    backgroundColor: colors.inputFill,
    borderWidth: 1,
    borderColor: colors.inputBorder,
  },
  clearBtnText: { color: colors.subtext, fontWeight: "700", fontSize: 13 },
  applyFilterBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: brand.from,
    borderRadius: radius.button,
    paddingVertical: 10,
  },
  applyFilterText: { color: colors.white, fontWeight: "700", fontSize: 13 },
  btnOff: { opacity: 0.5 },
  centerContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  loadingText: { color: colors.subtext, fontSize: 13, marginTop: 12 },
  noMoreTitle: {
    color: colors.heading,
    fontSize: 18,
    fontWeight: "800",
    marginTop: 12,
  },
  noMoreSub: {
    color: colors.subtext,
    fontSize: 12,
    textAlign: "center",
    marginTop: 6,
    lineHeight: 18,
  },
  refreshBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 16,
    backgroundColor: brand.from,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radius.button,
  },
  refreshBtnText: { color: colors.white, fontSize: 13, fontWeight: "700" },
});
