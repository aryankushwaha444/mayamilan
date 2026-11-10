// src/screens/main/SettingsScreen.tsx
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  RefreshControl,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import { colors } from "../../theme";
import { useAuth } from "../../context/AuthContext";
import { api } from "../../api/client";
import { toDisplayString } from "../../utils/safeRender";
import TwoFactorSetupModal from "../../components/settings/TwoFactorSetupModal";

type SessionItem = {
  _id: string;
  deviceInfo: string;
  ip: string;
  lastActive: string;
  isCurrent: boolean;
};

export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();

  // SYNC FIX: Settings reads the authoritative user from AuthContext (never local state).
  const { user, logout, refreshProfile } = useAuth();

  const twoFaEnabled = Boolean((user as any)?.twoFactorEnabled);
  const oauthProvider = String(
    (user as any)?.oauthProvider || "",
  ).toLowerCase();
  const isGoogleAccount = oauthProvider === "google";

  const [activeTab, setActiveTab] = useState<"security" | "blocked">(
    "security",
  );

  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [blockedUsers, setBlockedUsers] = useState<any[]>([]);
  const [blockedSearch, setBlockedSearch] = useState("");

  const [refreshing, setRefreshing] = useState(false);
  const [settingsError, setSettingsError] = useState("");
  const [showTwoFaSetup, setShowTwoFaSetup] = useState(false);

  const loadSettingsData = useCallback(async () => {
    setSettingsError("");
    try {
      const sessRes = await api.get("/api/auth/sessions");
      const list = Array.isArray(sessRes?.data?.sessions)
        ? sessRes.data.sessions
        : [];
      setSessions(
        list.map((s: any, idx: number) => ({
          _id: toDisplayString(s?._id) || `session-${idx}`,
          deviceInfo: toDisplayString(s?.deviceInfo) || "Mobile Device",
          ip: toDisplayString(s?.lastIp) || "Unknown IP",
          lastActive: s?.lastUsedAt
            ? new Date(s.lastUsedAt).toLocaleString()
            : "Just now",
          isCurrent: Boolean(s?.isCurrentDevice),
        })),
      );

      const blockRes = await api.get("/api/users/blocked");
      setBlockedUsers(
        Array.isArray(blockRes?.data?.blockedUsers)
          ? blockRes.data.blockedUsers
          : [],
      );
    } catch (err: any) {
      const status = err?.response?.status;
      setSessions([]);
      setBlockedUsers([]);
      if (status === 401)
        setSettingsError("Session expired. Please sign in again.");
      else if (status === 403)
        setSettingsError("You do not have access to security settings.");
      else setSettingsError("Could not load security settings.");
    }
  }, []);

  useEffect(() => {
    void loadSettingsData();
  }, [loadSettingsData]);

  // Sync fix: re-fetch authoritative user + sessions whenever Settings regains focus.
  useEffect(() => {
    const unsub = navigation.addListener("focus", () => {
      void refreshProfile();
      void loadSettingsData();
    });
    return unsub;
  }, [navigation, refreshProfile, loadSettingsData]);

  useLayoutEffect(() => {
    navigation.setOptions?.({ headerShown: false });
  }, [navigation]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refreshProfile();
      await loadSettingsData();
    } finally {
      setRefreshing(false);
    }
  }, [refreshProfile, loadSettingsData]);

  // The button ONLY opens the modal. All 2FA network logic + step-up + lockout + expiry
  // + backup codes live inside TwoFactorSetupModal (wired to the real server controller).
  const handleTwoFaPress = useCallback(() => {
    setShowTwoFaSetup(true);
  }, []);

  const filteredBlockedUsers = blockedUsers.filter((u: any) => {
    const q = blockedSearch.trim().toLowerCase();
    if (!q) return true;
    const name = toDisplayString(u?.name).toLowerCase();
    const email = toDisplayString(u?.email).toLowerCase();
    return name.includes(q) || email.includes(q);
  });

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.topHeader}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.backBtn}
        >
          <Ionicons name="arrow-back" size={24} color={colors.heading} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Settings</Text>
        <View style={{ width: 28 }} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollArea}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />
        }
      >
        <View style={styles.tabPillsRow}>
          <TouchableOpacity
            style={[
              styles.tabPill,
              activeTab === "security" && styles.tabPillActive,
            ]}
            onPress={() => setActiveTab("security")}
          >
            <Ionicons
              name={
                activeTab === "security" ? "shield-checkmark" : "shield-outline"
              }
              size={16}
              color={activeTab === "security" ? "#ffffff" : "#2563eb"}
            />
            <Text
              style={[
                styles.tabPillText,
                activeTab === "security" && styles.tabPillTextActive,
              ]}
            >
              Security
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.tabPill,
              activeTab === "blocked" && styles.tabPillActive,
            ]}
            onPress={() => setActiveTab("blocked")}
          >
            <Ionicons
              name={activeTab === "blocked" ? "ban" : "ban-outline"}
              size={16}
              color={activeTab === "blocked" ? "#ffffff" : "#2563eb"}
            />
            <Text
              style={[
                styles.tabPillText,
                activeTab === "blocked" && styles.tabPillTextActive,
              ]}
            >
              Blocked Users
            </Text>
          </TouchableOpacity>
        </View>

        {!!settingsError && (
          <View style={styles.errorBox}>
            <Ionicons name="alert-circle" size={18} color="#dc2626" />
            <Text style={styles.errorText}>{settingsError}</Text>
          </View>
        )}

        {activeTab === "security" ? (
          <View style={styles.cardsStack}>
            {/* Card 1: Two-Factor Authentication */}
            <View style={styles.settingCard}>
              <View style={styles.cardHeaderRow}>
                <View style={styles.cardIconBox}>
                  <Ionicons
                    name={
                      twoFaEnabled
                        ? "checkmark-sharp"
                        : "phone-portrait-outline"
                    }
                    size={22}
                    color={twoFaEnabled ? "#10b981" : "#2563eb"}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>
                    Two-Factor Authentication
                  </Text>
                  <Text style={styles.cardSub}>
                    {twoFaEnabled
                      ? "Two-factor authentication is enabled for this account."
                      : "Add an extra layer of protection to your account"}
                  </Text>
                </View>
                <TouchableOpacity
                  style={[
                    styles.actionBlueBtn,
                    twoFaEnabled && styles.actionDisabledBtn,
                  ]}
                  onPress={handleTwoFaPress}
                >
                  <Text style={styles.actionBlueBtnText}>
                    {twoFaEnabled ? "Manage" : "Enable 2FA"}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Card 2: Authentication Provider Status */}
            {isGoogleAccount ? (
              <View style={styles.settingCard}>
                <View style={styles.cardHeaderRow}>
                  <View
                    style={[styles.cardIconBox, { backgroundColor: "#f1f5f9" }]}
                  >
                    <Ionicons name="logo-google" size={20} color="#ea4335" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardTitle}>Signed in with Google</Text>
                    <Text style={styles.cardSub}>
                      Your account is managed through Google. Password changes
                      are not available.
                    </Text>
                  </View>
                </View>
              </View>
            ) : (
              <View style={styles.settingCard}>
                <View style={styles.cardHeaderRow}>
                  <View
                    style={[styles.cardIconBox, { backgroundColor: "#f1f5f9" }]}
                  >
                    <Ionicons
                      name="lock-closed-outline"
                      size={20}
                      color="#2563eb"
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardTitle}>Password Account</Text>
                    <Text style={styles.cardSub}>
                      This account uses email/password authentication.
                    </Text>
                  </View>
                </View>
              </View>
            )}

            {/* Card 3: Active Sessions */}
            <View style={styles.settingCard}>
              <View style={styles.sessionsHeader}>
                <Ionicons name="laptop-outline" size={20} color="#2563eb" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>Active Sessions</Text>
                  <Text style={styles.cardSub}>
                    {sessions.length} device(s) currently signed in
                  </Text>
                </View>
              </View>
              <View style={styles.sessionsDivider} />
              {sessions.length === 0 ? (
                <Text style={styles.emptyText}>No active sessions found.</Text>
              ) : (
                sessions.map((sess) => (
                  <View key={sess._id} style={styles.sessionItem}>
                    <View style={styles.sessionMainRow}>
                      <Text style={styles.sessionDeviceName}>
                        {toDisplayString(sess.deviceInfo)}
                      </Text>
                      {sess.isCurrent && (
                        <View style={styles.thisDeviceBadge}>
                          <Ionicons
                            name="checkmark-circle"
                            size={13}
                            color="#10b981"
                          />
                          <Text style={styles.thisDeviceBadgeText}>
                            This device
                          </Text>
                        </View>
                      )}
                    </View>
                    <Text style={styles.sessionMeta}>
                      {sess.ip} • Last active {sess.lastActive}
                    </Text>
                  </View>
                ))
              )}
            </View>

            <TouchableOpacity style={styles.logoutRow} onPress={logout}>
              <Ionicons
                name="log-out-outline"
                size={18}
                color={colors.danger}
              />
              <Text style={styles.logoutText}>Sign Out</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.blockedContainer}>
            <View style={styles.blockedSearchCard}>
              <View style={styles.blockedHeader}>
                <Ionicons name="ban-outline" size={20} color="#ef4444" />
                <Text style={styles.blockedTitle}>Blocked Users</Text>
              </View>
              <View style={styles.searchBar}>
                <Ionicons
                  name="search-outline"
                  size={18}
                  color={colors.subtext}
                />
                <TextInput
                  style={styles.searchInput}
                  placeholder="Search blocked users by name..."
                  placeholderTextColor={colors.placeholder}
                  value={blockedSearch}
                  onChangeText={setBlockedSearch}
                />
              </View>
              {filteredBlockedUsers.length === 0 ? (
                <View style={styles.emptySmileyBox}>
                  <Text style={styles.smileyIcon}>☺</Text>
                  <Text style={styles.emptySmileyText}>
                    {blockedUsers.length === 0
                      ? "You haven't blocked anyone."
                      : "No blocked users match your search."}
                  </Text>
                </View>
              ) : (
                <View style={styles.blockedList}>
                  {filteredBlockedUsers.map((u: any, idx: number) => {
                    const name = toDisplayString(u?.name) || "Unknown user";
                    const email = toDisplayString(u?.email);
                    return (
                      <View key={`blocked-${idx}`} style={styles.blockedItem}>
                        <Text style={styles.blockedName}>{name}</Text>
                        {!!email && (
                          <Text style={styles.blockedEmail}>{email}</Text>
                        )}
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          </View>
        )}
      </ScrollView>

      {showTwoFaSetup ? (
        <TwoFactorSetupModal visible onClose={() => setShowTwoFaSetup(false)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f8fafc" },
  topHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: "#ffffff",
    borderBottomWidth: 1,
    borderBottomColor: colors.inputBorder,
  },
  backBtn: { padding: 4 },
  headerTitle: { fontSize: 22, fontWeight: "900", color: colors.heading },
  scrollArea: { padding: 16, paddingBottom: 40 },
  errorBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#fef2f2",
    borderWidth: 1,
    borderColor: "#fecaca",
    borderRadius: 14,
    padding: 12,
    marginBottom: 14,
  },
  errorText: { flex: 1, color: "#dc2626", fontWeight: "700" },
  tabPillsRow: { flexDirection: "row", gap: 10, marginBottom: 20 },
  tabPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "#2563eb",
    backgroundColor: "#ffffff",
  },
  tabPillActive: { backgroundColor: "#2563eb", borderColor: "#2563eb" },
  tabPillText: { fontSize: 13, fontWeight: "700", color: "#2563eb" },
  tabPillTextActive: { color: "#ffffff" },
  cardsStack: { gap: 16 },
  settingCard: {
    backgroundColor: "#ffffff",
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    shadowColor: "#000",
    shadowOpacity: 0.04,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 8,
    elevation: 2,
  },
  cardHeaderRow: { flexDirection: "row", alignItems: "center", gap: 14 },
  cardIconBox: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: "#eff6ff",
    alignItems: "center",
    justifyContent: "center",
  },
  cardTitle: { fontSize: 15, fontWeight: "800", color: colors.heading },
  cardSub: {
    fontSize: 12.5,
    color: colors.subtext,
    marginTop: 2,
    lineHeight: 17,
  },
  actionBlueBtn: {
    backgroundColor: "#2563eb",
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 12,
  },
  actionDisabledBtn: { backgroundColor: "#10b981", opacity: 0.95 },
  actionBlueBtnText: { color: "#ffffff", fontSize: 13, fontWeight: "700" },
  sessionsHeader: { flexDirection: "row", alignItems: "center", gap: 12 },
  sessionsDivider: {
    height: 1,
    backgroundColor: colors.inputBorder,
    marginVertical: 14,
  },
  sessionItem: { gap: 4, paddingVertical: 8 },
  sessionMainRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  sessionDeviceName: { fontSize: 14, fontWeight: "700", color: colors.heading },
  thisDeviceBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#ecfdf5",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
  },
  thisDeviceBadgeText: { fontSize: 11, fontWeight: "700", color: "#059669" },
  sessionMeta: { fontSize: 12, color: colors.subtext },
  emptyText: {
    color: colors.subtext,
    textAlign: "center",
    paddingVertical: 12,
  },
  logoutRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
    backgroundColor: "#fef2f2",
    borderRadius: 16,
    marginTop: 8,
  },
  logoutText: { color: colors.danger, fontWeight: "700", fontSize: 14 },
  blockedContainer: { gap: 16 },
  blockedSearchCard: {
    backgroundColor: "#ffffff",
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: colors.inputBorder,
  },
  blockedHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 14,
  },
  blockedTitle: { fontSize: 16, fontWeight: "800", color: colors.heading },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
    marginBottom: 20,
  },
  searchInput: { flex: 1, fontSize: 14, color: colors.heading, padding: 0 },
  blockedList: { gap: 10 },
  blockedItem: {
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: 14,
    padding: 12,
  },
  blockedName: { fontSize: 14, fontWeight: "800", color: colors.heading },
  blockedEmail: { marginTop: 2, fontSize: 12.5, color: colors.subtext },
  emptySmileyBox: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 36,
    gap: 8,
  },
  smileyIcon: { fontSize: 48, color: colors.subtext },
  emptySmileyText: { fontSize: 14, color: colors.subtext, fontWeight: "500" },
});
