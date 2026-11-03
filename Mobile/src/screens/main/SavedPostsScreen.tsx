// src/screens/main/SavedPostsScreen.tsx
//
// Saved Posts list = REAL feed cards. Web parity (client/src/pages/SavedPosts.jsx) + mobile feed
// parity: each item is the SAME PostCard the feed renders, so view / comments / like / save-toggle /
// share / owner edit-delete / image lightbox all behave exactly like the feed. Order is SERVER-
// authoritative newest-save-first (PostSave {user:1,createdAt:-1}); this screen does NO .sort(),
// mirroring web's map+filter-only rule.
//
// HEADER (this revision): this screen has NO custom header of its own, so the navigator header is
// load-bearing (it is the ONLY back button + title). We therefore KEEP it and fix the duplicate the
// old ListHeaderComponent row created: correct the native title casing ("SavedPosts" -> "Saved Posts")
// and move the count into headerRight (a small "N saved" pill on the right of the same bar), then
// DELETE the ListHeaderComponent row. One clean header bar; back preserved; no insets change needed
// (unlike SettingsScreen, hiding the native header here would delete navigation AND slide content
// under the status bar, because this screen has no custom header and no paddingTop: insets.top).
// setOptions is scoped to this screen and needs NO edit to the unseen navigator file.
//
// CERTAIN handlers (no response-shape guessing): like / save / edit / delete each call the api then
// re-fetch the single post via fetchPostById and REPLACE the card with the server's fresh truth; an
// un-save (fresh.isSaved === false) REMOVES the card (a saved post that's un-saved is no longer
// saved). This is server-trusted state, never optimistic fabrication — the thread's standing rule.
//
// THREE UNSEEN UI TARGETS, each isolated to ONE named constant/line (NOT silently faked):
//   onOpenComments -> POST_DETAIL_ROUTE ("PostDetail"): the pasted view+comments screen (reads
//                     params.postId). If the feed instead opens a comment SHEET seeded with the post
//                     object (PostCard passes the whole post, which hints at a sheet), swap this one
//                     handler for that component. Paste FeedScreen.tsx to align exactly.
//   onAuthorPress  -> AUTHOR_ROUTE constant + the param names the profile screen reads.
//   onShare        -> native Share.share via WEB_ORIGIN+POST_PATH permalink; the feed likely uses an
//                     in-app ShareModal (web has ShareModal.jsx). Replace this one handler on paste.
// All three are silent-no-op risks if the route/component is unregistered (RN navigate to an
// unregistered route logs "not handled" and does nothing) — see the verify grep that lists registered
// routes. I do NOT blind-write the comment sheet or the share modal.
//
// Gate unchanged: PostCard itself gates every image via resolveSafeMediaUrl -> postDeliveryUrl; this
// screen adds no media surface, so the user-media allowlist is neither invoked nor bypassed here.
import React, { useCallback, useEffect, useLayoutEffect, useState } from "react"; // +useLayoutEffect, -useMemo (was unused)
import {
  View,
  Text,
  FlatList,
  StyleSheet,
  RefreshControl,
  ActivityIndicator,
  Share,
  Platform,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation } from "@react-navigation/native";

import PostCard from "../../components/feed/PostCard";
import type { NormalizedPost } from "../../components/feed/types"; // exists (PostCard imports it)
import { colors, radius, cardShadow } from "../../theme";
import { useAuth } from "../../context/AuthContext";
import { useAlert } from "../../context/AlertContext";
import { isObjectId } from "../../utils/media";
import {
  getSavedPosts,
  togglePostLike,
  togglePostSave,
  fetchPostById,
  editFeedPost,
  deleteFeedPost,
} from "../../api/posts";

// ── the three UNSEEN UI targets, each a single isolated knob (align on FeedScreen paste) ──
const POST_DETAIL_ROUTE = "PostDetail"; // pasted screen; reads params.postId / params._id
const AUTHOR_ROUTE = "Profile"; // confirm vs navigator; unregistered => silent no-op
const WEB_ORIGIN = "https://mayamilan.vercel.app"; // deployed web origin (permalink base for native share)
const POST_PATH = "/posts/"; // confirm the web post-detail route path vs client App.jsx

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

// Normalize a server Post into the shape PostCard reads. isSaved defaults TRUE (these came from the
// saved list) unless the server says otherwise; isMine passthrough or computed vs the current user.
function normalizeSaved(p: any, currentUserId?: string): NormalizedPost {
  const author =
    p?.author && typeof p.author === "object"
      ? p.author
      : { _id: null, name: "Unknown", photos: [] };
  const id =
    typeof p?._id === "string" && p._id
      ? p._id
      : `tmp-${Math.random().toString(36).slice(2, 10)}`;
  return {
    ...p,
    _id: id,
    author,
    images: Array.isArray(p?.images) ? p.images : [],
    content: typeof p?.content === "string" ? p.content : "",
    likesCount: num(p?.likesCount),
    commentsCount: num(p?.commentsCount),
    savesCount: num(p?.savesCount),
    sharesCount: num(p?.sharesCount),
    isLiked: !!p?.isLiked,
    isSaved: p?.isSaved === undefined ? true : !!p?.isSaved,
    isEdited: !!p?.isEdited,
    isMine:
      p?.isMine !== undefined
        ? !!p?.isMine
        : typeof author?._id === "string" && author._id === currentUserId,
    createdAt: p?.createdAt ?? new Date().toISOString(),
  } as NormalizedPost;
}

export default function SavedPostsScreen() {
  const navigation = useNavigation<any>();
  const { user } = useAuth();
  const toast = useAlert();
  const uid =
    typeof (user as any)?._id === "string" ? (user as any)._id : undefined;

  const [posts, setPosts] = useState<NormalizedPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError("");
      try {
        const res = await getSavedPosts();
        const list = Array.isArray(res?.posts) ? res.posts : [];
        setPosts(list.map((p) => normalizeSaved(p, uid))); // NO .sort() — server order is truth
      } catch (e: any) {
        setError(
          e?.response?.data?.message ||
            (e?.response?.status === 404
              ? "Saved-posts endpoint not found (check getSavedPosts path vs server post.routes)."
              : "Failed to load saved posts."),
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [uid],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  // FIX double-header: keep the navigator header (it is the ONLY back button + title here — this
  // screen has no custom header and no insets padding, so hiding it like SettingsScreen would delete
  // navigation and slide the list under the status bar). Correct its title casing and move the count
  // into headerRight; the duplicate ListHeaderComponent row is deleted below. useLayoutEffect so the
  // corrected "Saved Posts" title shows on the first frame (no "SavedPosts" flash). Scoped to this
  // screen; needs NO navigator-file edit. HeaderRight is hidden while loading/erroring (no "0 saved"
  // during a spinner); shown on success with the live count.
  useLayoutEffect(() => {
    const showCount = !loading && !error;
    navigation.setOptions?.({
      title: "Saved Posts",
      headerRight: showCount
        ? () => (
            <View style={st.countPill}>
              <Text style={st.countPillTxt}>{posts.length} saved</Text>
            </View>
          )
        : undefined,
    });
  }, [navigation, loading, error, posts.length]);

  // server-trusted refresh of ONE card after a mutation (no response-shape guessing)
  const refreshOne = useCallback(
    async (id: string) => {
      try {
        const d: any = await fetchPostById(id);
        const fresh = d?.post ?? d?.data?.post ?? d;
        if (fresh && typeof fresh._id === "string") {
          const next = normalizeSaved(fresh, uid);
          setPosts((prev) => prev.map((p) => (p._id === id ? next : p)));
        }
      } catch {
        /* leave the card as-is on a refetch blip; the mutation already hit the server */
      }
    },
    [uid],
  );

  // ── CERTAIN handlers ──
  const onToggleLike = useCallback(
    async (id: string) => {
      try {
        await togglePostLike(id);
      } catch (e: any) {
        toast.error(e?.response?.data?.message || "Couldn't update like");
      }
      await refreshOne(id);
    },
    [refreshOne, toast],
  );

  const onToggleSave = useCallback(
    async (id: string) => {
      try {
        await togglePostSave(id);
      } catch (e: any) {
        toast.error(e?.response?.data?.message || "Couldn't update save");
      }
      // un-saving from the saved list must REMOVE the card; re-fetch decides, never guess
      try {
        const d: any = await fetchPostById(id);
        const fresh = d?.post ?? d?.data?.post ?? d;
        if (fresh && fresh.isSaved === false) {
          setPosts((prev) => prev.filter((p) => p._id !== id));
        } else if (fresh && typeof fresh._id === "string") {
          const next = normalizeSaved(fresh, uid);
          setPosts((prev) => prev.map((p) => (p._id === id ? next : p)));
        }
      } catch {
        /* refetch blip: leave card; the toggle already hit the server */
      }
    },
    [uid, toast],
  );

  const onEditPost = useCallback(
    async (id: string, text: string): Promise<boolean> => {
      try {
        await editFeedPost(id, text);
        await refreshOne(id);
        return true;
      } catch (e: any) {
        toast.error(e?.response?.data?.message || "Couldn't save the edit");
        return false;
      }
    },
    [refreshOne, toast],
  );

  const onDeletePost = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        await deleteFeedPost(id);
        setPosts((prev) => prev.filter((p) => p._id !== id));
        return true;
      } catch (e: any) {
        toast.error(e?.response?.data?.message || "Couldn't delete the post");
        return false;
      }
    },
    [toast],
  );

  // ── the three UNSEEN UI targets (isolated; align to FeedScreen on paste) ──
  const onOpenComments = useCallback(
    (post: NormalizedPost) => {
      // best-evidence: the pasted PostDetailScreen (view + comments + add-comment). If the feed uses
      // a comment SHEET seeded with the post object instead, replace this navigate with that sheet.
      try {
        navigation.navigate(POST_DETAIL_ROUTE, {
          postId: post._id,
          _id: post._id,
        });
      } catch {}
    },
    [navigation],
  );

  const onAuthorPress = useCallback(
    (userId: string) => {
      if (!isObjectId(userId)) return;
      // pass the common param names so whichever the profile screen reads resolves (avoids a blank
      // profile from a param-name mismatch); AUTHOR_ROUTE itself must be a registered route.
      try {
        navigation.navigate(AUTHOR_ROUTE, {
          userId,
          profileId: userId,
          _id: userId,
        });
      } catch {}
    },
    [navigation],
  );

  const onShare = useCallback(async (postId: string) => {
    // native fallback; the feed likely opens an in-app ShareModal (web has ShareModal.jsx). Replace
    // this handler with that component on FeedScreen paste. WEB_ORIGIN/POST_PATH build the link.
    try {
      await Share.share(
        Platform.OS === "web"
          ? { url: `${WEB_ORIGIN}${POST_PATH}${postId}` }
          : {
              title: "Maya~Milan",
              message: `Check this post: ${WEB_ORIGIN}${POST_PATH}${postId}`,
            },
      );
    } catch {}
  }, []);

  if (loading) {
    return (
      <View style={st.center}>
        <ActivityIndicator size="large" color={colors.iconTint} />
        <Text style={st.muted}>Loading your saved posts…</Text>
      </View>
    );
  }

  if (error && posts.length === 0) {
    return (
      <View style={st.center}>
        <Ionicons
          name="cloud-offline-outline"
          size={40}
          color={colors.danger}
        />
        <Text style={st.errTitle}>Couldn't load saved posts</Text>
        <Text style={st.muted}>{error}</Text>
      </View>
    );
  }

  return (
    <FlatList
      data={posts}
      keyExtractor={(item) => item._id}
      contentContainerStyle={st.list}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void load(true)}
          tintColor={colors.iconTint}
          colors={[colors.iconTint]}
        />
      }
      // ListHeaderComponent DELETED: its big "Saved Posts" title duplicated the navigator header
      // (and the count moved to headerRight). Keeping the native header is mandatory here (only
      // back button + title); the duplicate row is what the red circles marked.
      ListEmptyComponent={
        <View style={st.empty}>
          <Ionicons name="bookmark-outline" size={44} color={colors.subtext} />
          <Text style={st.emptyTitle}>No saved posts yet</Text>
          <Text style={st.muted}>
            Tap the bookmark on any feed post to save it here.
          </Text>
        </View>
      }
      renderItem={({ item }) => (
        <PostCard
          post={item}
          onToggleLike={onToggleLike}
          onToggleSave={onToggleSave}
          onEditPost={onEditPost}
          onDeletePost={onDeletePost}
          onOpenComments={onOpenComments}
          onAuthorPress={onAuthorPress}
          onShare={onShare}
        />
      )}
    />
  );
}

const st = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    padding: 24,
    backgroundColor: colors.pageBg,
  },
  list: { padding: 16, gap: 14, paddingBottom: 40 },
  // count pill rendered in the native header's headerRight (replaces the deleted headRow/title/count
  // ListHeaderComponent styles, which were the source of the duplicate row).
  countPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: colors.inputFill,
  },
  countPillTxt: { fontSize: 12, fontWeight: "700", color: colors.subtext },
  empty: {
    alignItems: "center",
    gap: 8,
    paddingVertical: 56,
    backgroundColor: colors.card,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    paddingHorizontal: 16,
    ...cardShadow,
  },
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
});