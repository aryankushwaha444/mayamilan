// src/screens/main/PostDetailScreen.tsx
// Real post detail (web PostDetail.jsx parity, minus socket live-sync for now).
// All URLs gated; delivery mirrors web postImg/avatarImg; text sanitized.

import React, { useCallback, useEffect, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Image as RNImage,
  ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation, useRoute } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { colors, radius, cardShadow } from "../../theme";
import {
  fetchPostById,
  fetchPostComments,
  addPostComment,
  FeedComment,
} from "../../api/posts";
import {
  isObjectId,
  resolveSafeMediaUrl,
  postDeliveryUrl,
  avatarDeliveryUrl,
} from "../../utils/media";

const DEFAULT_AVATAR = require("../../../assets/default-avatar.png");
const DEV = typeof __DEV__ !== "undefined" && __DEV__;

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g;

const cleanText = (v: unknown, max = 2000): string =>
  typeof v === "string"
    ? v.replace(CONTROL_CHARS_RE, "").trim().slice(0, max)
    : "";

export default function PostDetailScreen() {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const route = useRoute<any>();

  const rawId =
    typeof route.params?.postId === "string"
      ? route.params.postId
      : typeof route.params?._id === "string"
        ? route.params._id
        : "";

  const postId = isObjectId(rawId) ? rawId : null;

  const [post, setPost] = useState<any>(null);
  const [comments, setComments] = useState<FeedComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [commentText, setCommentText] = useState("");
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    if (!postId) {
      setError("Post not found");
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError(null);
      const [p, c] = await Promise.all([
        fetchPostById(postId),
        fetchPostComments(postId).catch(() => null),
      ]);
      setPost(p?.post || null);
      setComments(Array.isArray(c?.comments) ? c.comments : []);
      if (!p?.post) setError("This post doesn't exist anymore.");
    } catch (e: any) {
      if (DEV) console.warn("[PostDetail] load error:", e?.message);
      setError(
        e?.response?.status === 404
          ? "This post doesn't exist anymore."
          : "Failed to load post.",
      );
    } finally {
      setLoading(false);
    }
  }, [postId]);

  useEffect(() => {
    load();
  }, [load]);

  const submitComment = async () => {
    const text = cleanText(commentText, 500);
    if (!postId || text.length < 1 || sending) return;
    setSending(true);
    try {
      const res = await addPostComment(postId, text);
      if (res?.comment) setComments((prev) => [res.comment, ...prev]);
      setCommentText("");
      setPost((prev: any) =>
        prev
          ? { ...prev, commentsCount: Number(prev.commentsCount ?? 0) + 1 }
          : prev,
      );
    } catch (e: any) {
      if (DEV) console.warn("[PostDetail] comment error:", e?.message);
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return (
      <View style={[st.center, { paddingTop: insets.top }]}>
        <ActivityIndicator size="large" color={colors.iconTint} />
        <Text style={st.muted}>Loading post…</Text>
      </View>
    );
  }

  if (error || !post) {
    return (
      <View style={[st.center, { paddingTop: insets.top }]}>
        <Ionicons
          name="document-text-outline"
          size={48}
          color={colors.subtext}
        />
        <Text style={st.errTitle}>{error || "Post not found"}</Text>
        <TouchableOpacity
          style={st.backBtn}
          onPress={() => navigation.goBack()}
        >
          <Ionicons name="arrow-back" size={16} color={colors.white} />
          <Text style={st.backBtnText}>Go Back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const images = (Array.isArray(post.images) ? post.images : [])
    .map((item: any) => {
      const gated = resolveSafeMediaUrl(item);
      return gated ? { uri: postDeliveryUrl(gated) || gated } : null;
    })
    .filter(Boolean) as { uri: string }[];

  const avatarRaw = authorAvatarUri(post.author);
  const avatarSource = avatarRaw
    ? { uri: avatarDeliveryUrl(avatarRaw) || avatarRaw }
    : DEFAULT_AVATAR;

  const authorName = cleanText(post.author?.name, 60) || "Unknown";

  return (
    <View style={[st.container, { paddingTop: insets.top }]}>
      <View style={st.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          accessibilityLabel="Go back"
        >
          <Ionicons name="arrow-back" size={24} color={colors.heading} />
        </TouchableOpacity>
        <Text style={st.headerTitle}>Post</Text>
        <View style={{ width: 24 }} />
      </View>

      <ScrollView
        contentContainerStyle={st.scroll}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[st.card, cardShadow]}>
          <View style={st.authorRow}>
            <RNImage
              source={avatarSource as any}
              style={st.avatar}
              resizeMode="cover"
            />
            <View style={{ flex: 1 }}>
              <Text style={st.name}>{authorName}</Text>
              <Text style={st.meta}>{cleanText(post.createdAt, 40)}</Text>
            </View>
          </View>

          {!!post.content && (
            <Text style={st.content}>{cleanText(post.content, 2000)}</Text>
          )}

          {images.map((src, i) => (
            <RNImage
              key={`${src.uri}-${i}`}
              source={{ uri: src.uri }}
              style={[st.image, images.length === 1 ? st.imageSingle : null]}
              resizeMode="cover"
            />
          ))}

          <View style={st.counters}>
            <Text style={st.counter}>{Number(post.likesCount ?? 0)} likes</Text>
            <Text style={st.counter}>{comments.length} comments</Text>
            <Text style={st.counter}>
              {Number(post.sharesCount ?? 0)} shares
            </Text>
          </View>
        </View>

        <View style={[st.card, cardShadow]}>
          <Text style={st.sectionTitle}>Comments</Text>

          {comments.length === 0 && (
            <Text style={st.muted}>No comments yet. Be the first!</Text>
          )}

          {comments.map((c) => {
            const who = cleanText(c.author?.name || c.user?.name, 60) || "User";
            return (
              <View key={c._id} style={st.commentRow}>
                <Text style={st.commentName}>{who}</Text>
                <Text style={st.commentText}>{cleanText(c.content, 500)}</Text>
              </View>
            );
          })}

          <View style={st.inputRow}>
            <TextInput
              style={st.input}
              placeholder="Write a comment…"
              placeholderTextColor={colors.placeholder}
              value={commentText}
              onChangeText={setCommentText}
              maxLength={500}
              multiline
            />
            <TouchableOpacity
              style={[
                st.sendBtn,
                (sending || !commentText.trim()) && st.sendBtnOff,
              ]}
              onPress={submitComment}
              disabled={sending || !commentText.trim()}
              accessibilityLabel="Post comment"
            >
              {sending ? (
                <ActivityIndicator size="small" color={colors.white} />
              ) : (
                <Ionicons name="send" size={18} color={colors.white} />
              )}
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

function authorAvatarUri(author: any): string | null {
  const photos = Array.isArray(author?.photos) ? author.photos : [];
  const pick = photos.find((p: any) => p?.isPrimary === true) || photos[0];
  const gated = resolveSafeMediaUrl(pick?.url || pick);
  return gated;
}

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.pageBg },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.inputBorder,
  },
  headerTitle: { fontSize: 17, fontWeight: "800", color: colors.heading },
  scroll: { padding: 16, gap: 14, paddingBottom: 40 },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.card,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    gap: 10,
  },
  authorRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.inputFill,
  },
  name: { fontSize: 15, fontWeight: "800", color: colors.heading },
  meta: { fontSize: 12, color: colors.subtext, marginTop: 2 },
  content: { fontSize: 14.5, lineHeight: 21, color: colors.heading },
  image: {
    width: "100%",
    aspectRatio: 16 / 10,
    borderRadius: 12,
    backgroundColor: colors.inputFill,
  },
  imageSingle: { aspectRatio: 16 / 10 },
  counters: { flexDirection: "row", gap: 14 },
  counter: { fontSize: 12, color: colors.subtext, fontWeight: "600" },
  sectionTitle: { fontSize: 15, fontWeight: "800", color: colors.heading },
  commentRow: {
    gap: 2,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: colors.inputBorder,
  },
  commentName: { fontSize: 13, fontWeight: "700", color: colors.heading },
  commentText: { fontSize: 13.5, color: colors.label, lineHeight: 19 },
  inputRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    marginTop: 6,
  },
  input: {
    flex: 1,
    backgroundColor: colors.inputFill,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: radius.field,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: colors.heading,
    fontSize: 14,
    minHeight: 42,
    maxHeight: 110,
  },
  sendBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.iconTint,
    alignItems: "center",
    justifyContent: "center",
  },
  sendBtnOff: { opacity: 0.5 },
  muted: { color: colors.subtext, fontSize: 13, marginTop: 8 },
  errTitle: {
    fontSize: 17,
    fontWeight: "800",
    color: colors.heading,
    marginTop: 10,
    textAlign: "center",
  },
  backBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 16,
    backgroundColor: colors.iconTint,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radius.button,
  },
  backBtnText: { color: colors.white, fontWeight: "700", fontSize: 14 },
});
