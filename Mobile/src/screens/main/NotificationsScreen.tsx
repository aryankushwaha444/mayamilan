// src/screens/main/NotificationsScreen.tsx
//
// REAL notifications + Delete-all (header action REPLACES the old "Mark read"; per-item read still
// happens on tap, and per-item delete on long-press). No shared unread store: this screen does NOT
// drive the tab badge (the badge is rendered by the bottom-tab navigator; getUnreadCount in
// api/notifications.ts remains available for it to read directly).
//
// Delete-all = DELETE /api/notifications (server deleteAllNotifications, recipient-scoped deleteMany +
// audit + emits clear_all) behind a ConfirmDialog, with optimistic clear + revert-to-server-truth on
// failure (web parity). Mobile toast is 1-ARG (message only) — NOT the web 3-arg form. Routing is by
// VALIDATED type+ids only (never a deepLink/URL). Avatars gated via avatarDeliveryUrl + RemoteImage.
// Header: this screen builds its own + pads insets.top, so the header-hide setOptions is safe (no-op if
// the navigator already hides it); delete that effect to keep the native bar.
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
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";

import { colors, brand } from "../../theme";
import { useAlert } from "../../context/AlertContext";
import { isObjectId, avatarDeliveryUrl } from "../../utils/media";
import RemoteImage from "../../components/common/RemoteImage";
import { ConfirmDialog } from "../../components/ui";
import Loader from "../../components/ui/Loader";
import {
  listNotifications,
  markRead,
  deleteNotification,
  deleteAllNotifications,
} from "../../api/notifications";
import type {
  AppNotification,
  NotificationType,
} from "../../types/notification";

// ── isolated route-name knobs (confirm vs the navigator; unregistered => silent no-op, caught below) ──
const MESSAGES_ROUTE = "Messages";
const MATCHES_ROUTE = "Matches";
const PROFILE_ROUTE = "UserProfile"; // confirm; web parity had UserProfile.jsx

const safeNav = (nav: any, name: string, params?: any) => {
  try {
    if (typeof nav?.isReady === "function" && !nav.isReady()) return;
    nav?.navigate?.(name, params);
  } catch {}
};

const iconFor = (type: NotificationType): { name: any; color: string } => {
  switch (type) {
    case "match":
      return { name: "sparkles", color: "#ec4899" };
    case "like":
    case "reaction":
      return { name: "heart", color: "#8b5cf6" };
    case "message":
      return { name: "chatbubble", color: "#3b82f6" };
    case "comment":
      return { name: "chatbubble-ellipses-outline", color: "#3b82f6" };
    case "profile_view":
      return { name: "eye", color: "#10b981" };
    case "follow":
      return { name: "person-add", color: "#0ea5e9" };
    case "premium":
      return { name: "ribbon", color: "#f59e0b" };
    case "marketing":
      return { name: "megaphone", color: "#64748b" };
    case "system":
    default:
      return { name: "notifications-outline", color: "#64748b" }; // TOTAL: unknown => neutral
  }
};

export default function NotificationsScreen() {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const toast = useAlert();

  const [items, setItems] = useState<AppNotification[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);

  const load = useCallback(
    async (p: number, mode: "init" | "refresh" | "more") => {
      if (mode === "init") setLoading(true);
      else if (mode === "refresh") setRefreshing(true);
      else setLoadingMore(true);
      setError("");
      try {
        const res = await listNotifications(p);
        setItems((prev) =>
          mode === "more" ? [...prev, ...res.notifications] : res.notifications,
        );
        setHasMore(!!res.hasMore);
        setPage(p);
      } catch (e: any) {
        setError(e?.response?.data?.message || "Failed to load notifications.");
      } finally {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
      }
    },
    [],
  );

  useEffect(() => {
    void load(1, "init");
  }, [load]);

  // Hide the native header IF one is shown (this screen has its own + insets, so safe; no-op
  // otherwise). Delete this effect to keep the native bar instead.
  useLayoutEffect(() => {
    navigation.setOptions?.({ headerShown: false });
  }, [navigation]);

  const onItemPress = useCallback(
    async (n: AppNotification) => {
      if (!n.read) {
        setItems((prev) =>
          prev.map((x) => (x._id === n._id ? { ...x, read: true } : x)),
        );
        if (isObjectId(n._id)) {
          try {
            await markRead(n._id);
          } catch {
            /* server-side read failed; the card already shows read locally — acceptable, no badge store */
          }
        }
      }
      // route by VALIDATED type+ids only; never a deepLink/URL
      if (n.type === "message" && n.conversationId) {
        safeNav(navigation, MESSAGES_ROUTE, {
          conversationId: n.conversationId,
        });
      } else if (n.type === "match" && n.actorId) {
        safeNav(navigation, MATCHES_ROUTE);
      } else if (n.actorId && isObjectId(n.actorId)) {
        safeNav(navigation, PROFILE_ROUTE, {
          userId: n.actorId,
          profileId: n.actorId,
          _id: n.actorId,
        });
      }
      // system/marketing/premium/comment with no actionable id => stay (already marked read)
    },
    [navigation],
  );

  // ── DELETE ALL (from the database) — REPLACES the old "Mark read" header action ──
  const onDeleteAllConfirm = useCallback(async () => {
    setConfirmDeleteAll(false);
    const snapshot = items; // for revert on failure
    setItems([]);
    try {
      await deleteAllNotifications(); // server DELETE /api/notifications (recipient-scoped, no IDOR)
      toast.success("All notifications deleted"); // 1-arg
    } catch (e: any) {
      setItems(snapshot); // revert optimistic clear
      toast.error(
        e?.response?.data?.message || "Failed to delete notifications",
      ); // 1-arg
    }
  }, [items, toast]);

  // ── DELETE ONE (long-press; web swipe parity) ──
  const onDeleteOne = useCallback(
    async (n: AppNotification) => {
      const snapshot = items;
      setItems((prev) => prev.filter((x) => x._id !== n._id));
      try {
        if (isObjectId(n._id)) await deleteNotification(n._id);
      } catch (e: any) {
        setItems(snapshot); // revert on failure
        toast.error(
          e?.response?.data?.message || "Failed to delete notification",
        ); // 1-arg
      }
    },
    [items, toast],
  );

  if (loading) {
    return (
      <View style={[st.container, { paddingTop: insets.top }]}>
        <Loader full text="Loading your notifications" icon="notifications" />
      </View>
    );
  }

  return (
    <View style={[st.container, { paddingTop: insets.top }]}>
      <View style={st.header}>
        <View style={{ width: 24 }} />
        <Text style={st.title} numberOfLines={1}>
          Notifications
        </Text>
        {items.length > 0 ? (
          <TouchableOpacity
            onPress={() => setConfirmDeleteAll(true)}
            accessibilityRole="button"
            accessibilityLabel="Delete all notifications"
            hitSlop={8}
          >
            <Text style={st.deleteAllTxt}>Delete all</Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 24 }} />
        )}
      </View>

      {!!error && items.length === 0 ? (
        <View style={st.center}>
          <Ionicons
            name="cloud-offline-outline"
            size={40}
            color={colors.danger}
          />
          <Text style={st.errTitle}>Couldn't load notifications</Text>
          <Text style={st.muted}>{error}</Text>
          <TouchableOpacity
            style={st.retryBtn}
            onPress={() => void load(1, "init")}
          >
            <Text style={st.retryTxt}>Try again</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(it) => it._id}
          contentContainerStyle={st.list}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void load(1, "refresh")}
              tintColor={brand.to}
              colors={[brand.to]}
            />
          }
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (hasMore && !loadingMore && !refreshing)
              void load(page + 1, "more");
          }}
          ListEmptyComponent={
            <View style={st.empty}>
              <Ionicons
                name="notifications-off-outline"
                size={44}
                color={colors.subtext}
              />
              <Text style={st.emptyTitle}>No notifications yet</Text>
              <Text style={st.muted}>
                Likes, matches and messages will show up here.
              </Text>
            </View>
          }
          ListFooterComponent={
            loadingMore ? (
              <ActivityIndicator
                size="small"
                color={brand.to}
                style={{ marginVertical: 12 }}
              />
            ) : null
          }
          renderItem={({ item }) => {
            const ic = iconFor(item.type);
            const av = item.avatarUrl
              ? avatarDeliveryUrl(item.avatarUrl)
              : undefined;
            return (
              <TouchableOpacity
                style={[st.itemCard, !item.read && st.unreadCard]}
                onPress={() => onItemPress(item)}
                onLongPress={() => onDeleteOne(item)} // delete-one affordance (web swipe parity)
                delayLongPress={350}
                accessibilityRole="button"
                accessibilityLabel={`${item.read ? "" : "Unread: "}${item.title || "Notification"}. ${
                  item.body
                }. Press and hold to delete.`}
              >
                {av ? (
                  <RemoteImage
                    source={{ uri: av }}
                    style={st.avatar}
                    resizeMode="cover"
                  />
                ) : (
                  <View
                    style={[
                      st.iconCircle,
                      { backgroundColor: colors.inputFill },
                    ]}
                  >
                    <Ionicons name={ic.name} size={20} color={ic.color} />
                  </View>
                )}
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={st.itemTitle} numberOfLines={1}>
                    {item.title ||
                      (item.actorName ? `${item.actorName}` : "Notification")}
                  </Text>
                  <Text style={st.itemBody} numberOfLines={3}>
                    {item.body}
                  </Text>
                  <Text style={st.itemTime}>
                    {new Date(item.createdAt).toLocaleString()}
                  </Text>
                </View>
                {!item.read && <View style={st.unreadDot} />}
              </TouchableOpacity>
            );
          }}
        />
      )}

      <ConfirmDialog
        visible={confirmDeleteAll}
        title="Delete all notifications?"
        message="Every notification will be permanently removed from your account. This cannot be undone."
        confirmText="Delete all"
        cancelText="Cancel"
        danger
        onConfirm={onDeleteAllConfirm}
        onCancel={() => setConfirmDeleteAll(false)}
      />
    </View>
  );
}

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.pageBg },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    padding: 24,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingVertical: 14,
    backgroundColor: "#ffffff",
    borderBottomWidth: 1,
    borderBottomColor: colors.inputBorder,
  },
  title: {
    flex: 1,
    fontSize: 18,
    fontWeight: "700",
    color: colors.heading,
    textAlign: "center",
  },
  deleteAllTxt: { fontSize: 13, color: colors.danger, fontWeight: "700" },
  list: { padding: 16, gap: 10 },
  itemCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    backgroundColor: "#ffffff",
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    gap: 12,
  },
  unreadCard: { backgroundColor: "#faf5ff", borderColor: "#e9d5ff" },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.inputFill,
  },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  itemTitle: { fontSize: 15, fontWeight: "700", color: colors.heading },
  itemBody: { fontSize: 13, color: colors.label, lineHeight: 18 },
  itemTime: { fontSize: 11, color: colors.subtext, marginTop: 4 },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: brand.to,
    marginTop: 6,
  },
  empty: { alignItems: "center", gap: 8, paddingVertical: 56 },
  emptyTitle: { fontSize: 16, fontWeight: "800", color: colors.heading },
  muted: {
    fontSize: 13.5,
    color: colors.subtext,
    textAlign: "center",
    lineHeight: 19,
  },
  errTitle: {
    fontSize: 17,
    fontWeight: "800",
    color: colors.heading,
    textAlign: "center",
  },
  retryBtn: {
    marginTop: 8,
    backgroundColor: brand.to,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
  },
  retryTxt: { color: "#fff", fontWeight: "800" },
});
