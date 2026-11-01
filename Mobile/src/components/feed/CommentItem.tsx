// src/components/feed/CommentItem.tsx
//
// Comment + nested replies. Web parity (client/src/components/CommentItem.jsx):
// - real author avatar (RemoteImage + avatarDeliveryUrl), NOT a broken icon.
// - live reply + cascade-delete socket handlers (new_reply / comment_deleted
//   with removedIds[]), registered on TOP-LEVEL items only (replies live in the
//   parent's local state), with refs to avoid stale closures.
// - canDelete = isMine || isPostOwner  -> the comment's OWN author can delete it,
//   and the POST OWNER can delete ANY comment AND any reply (isPostOwner is
//   threaded down to replies below). Authorization itself is enforced SERVER-SIDE
//   (post.routes.js + controller); this only controls button visibility.
// SECURITY: ids ObjectId-guarded before any API/nav; reply text control-stripped
// + length-capped; no raw URL rendered (avatar goes through the media gate via
// authorAvatar -> avatarDeliveryUrl, same choke point as the feed images).

import React, { memo, useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  StyleSheet,
  type ViewStyle,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation } from "@react-navigation/native";

import RemoteImage from "../common/RemoteImage";

import { colors, brand } from "../../theme";
import { useAuth } from "../../context/AuthContext";
import { useAlert } from "../../context/AlertContext";
import { useSocket } from "../../hooks/useSocket";
import { ConfirmDialog } from "../ui";
import {
  CommentNode,
  Reaction,
  ALLOWED_EMOJIS,
  MAX_REPLY_LEN,
  MAX_REPLY_DEPTH,
  authorAvatar,
  formatRelativeTime,
  cleanText,
  normalizeComment,
} from "./types";
import {
  toggleReaction,
  getReplies,
  addReply,
  deleteComment,
} from "../../api/postComments";
import { isObjectId, avatarDeliveryUrl } from "../../utils/media";

// depth-2 (src/components/feed/) => 3 hops to Mobile/assets
const DEFAULT_AVATAR = require("../../../assets/default-avatar.png");

interface Props {
  comment: CommentNode;
  postId: string;
  isPostOwner?: boolean;
  isReply?: boolean;
  depth?: number;
  onDeleted?: (id: string) => void;
}

function CommentItemInner({
  comment,
  postId,
  isPostOwner = false,
  isReply = false,
  depth = 0,
  onDeleted,
}: Props) {
  const navigation = useNavigation<any>();
  const { user } = useAuth();
  const toast = useAlert();
  const { socket } = useSocket();
  const currentUserId = user?._id ? String(user._id) : "";

  const [showPicker, setShowPicker] = useState(false);
  const [reactions, setReactions] = useState<Reaction[]>(
    comment.reactionSummary || [],
  );
  const [reacting, setReacting] = useState(false);
  const [replying, setReplying] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [replies, setReplies] = useState<CommentNode[]>([]);
  const [showReplies, setShowReplies] = useState(false);
  const [repliesCount, setRepliesCount] = useState(comment.repliesCount || 0);
  const [loadingReplies, setLoadingReplies] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // refs to avoid stale closures inside socket handlers (web parity)
  const repliesRef = useRef(replies);
  useEffect(() => {
    repliesRef.current = replies;
  }, [replies]);

  const authorId = comment.author?._id ? String(comment.author._id) : "";
  const authorName = comment.author?.name || "Deleted User";
  const isMine =
    comment.isMine || (!!currentUserId && authorId === currentUserId);
  // 🔒 comment AUTHOR can delete (isMine) OR the POST OWNER can delete any
  // comment/reply (isPostOwner). Server still enforces authorization.
  const canDelete = isMine || isPostOwner;
  const canReply = !isReply && depth < MAX_REPLY_DEPTH;

  const avatarSource = (() => {
    const a = authorAvatar(comment.author) as any;
    if (a && typeof a.uri === "string") {
      const d = avatarDeliveryUrl(a.uri);
      return d ? { uri: d } : a;
    }
    return typeof a === "number" ? a : DEFAULT_AVATAR;
  })();

  const openAuthor = useCallback(() => {
    if (isObjectId(authorId))
      navigation.navigate("UserProfile", { userId: authorId });
  }, [authorId, navigation]);

  // 🔒 Live replies + cascade delete (web CommentItem parity). TOP-LEVEL only:
  // a reply's events are owned by its parent's local state.
  useEffect(() => {
    if (!socket || isReply) return;

    const handleNewReply = ({ postId: pid, parentCommentId, reply }: any) => {
      if (pid !== postId || parentCommentId !== comment._id) return;
      const nr = normalizeComment(reply);
      if (!nr || !nr._id) return;
      const cur = repliesRef.current;
      if (cur.some((r) => r._id === nr._id)) return; // dedupe
      const enriched: CommentNode = {
        ...nr,
        isMine:
          !!currentUserId && String(nr.author?._id ?? "") === currentUserId,
      };
      // only materialize into the open thread if it's already loaded (web parity)
      if (cur.length > 0) {
        setReplies((prev) =>
          prev.some((r) => r._id === enriched._id) ? prev : [...prev, enriched],
        );
      }
      setRepliesCount((c) => c + 1);
    };

    const handleCommentDeleted = ({ postId: pid, removedIds }: any) => {
      if (pid !== postId) return;
      const ids: string[] = Array.isArray(removedIds)
        ? removedIds.filter((x: unknown) => typeof x === "string" && x)
        : [];
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      const cur = repliesRef.current;
      const removedHere = cur.filter((r) => idSet.has(r._id));
      if (removedHere.length === 0) return;
      setReplies((prev) => prev.filter((r) => !idSet.has(r._id)));
      setRepliesCount((c) => Math.max(0, c - removedHere.length));
    };

    socket.on("new_reply", handleNewReply);
    socket.on("comment_deleted", handleCommentDeleted);
    return () => {
      socket.off("new_reply", handleNewReply);
      socket.off("comment_deleted", handleCommentDeleted);
    };
  }, [socket, isReply, postId, comment._id, currentUserId]);

  // Optimistic reaction toggle, reverted on error (web parity). Emoji comes from
  // the SERVER enum list (Comment.js ALLOWED_EMOJIS) => can never 400 on enum.
  const handleReact = useCallback(
    async (emoji: string) => {
      setShowPicker(false);
      if (reacting) return;
      const prev = reactions;
      const existing = prev.find((r) => r.emoji === emoji);
      let next: Reaction[];
      if (existing) {
        next = existing.reactedByMe
          ? existing.count === 1
            ? prev.filter((r) => r.emoji !== emoji)
            : prev.map((r) =>
                r.emoji === emoji
                  ? { ...r, count: r.count - 1, reactedByMe: false }
                  : r,
              )
          : prev.map((r) =>
              r.emoji === emoji
                ? { ...r, count: r.count + 1, reactedByMe: true }
                : r,
            );
      } else {
        next = [...prev, { emoji, count: 1, reactedByMe: true }];
      }
      setReactions(next);
      setReacting(true);
      try {
        const res = await toggleReaction(comment._id, emoji);
        setReactions(res.reactionSummary);
      } catch {
        setReactions(prev); // revert
        toast.error("Failed to react");
      } finally {
        setReacting(false);
      }
    },
    [reactions, reacting, comment._id, toast],
  );

  const toggleReplies = useCallback(async () => {
    if (!showReplies && replies.length === 0) {
      setLoadingReplies(true);
      try {
        const res = await getReplies(postId, comment._id);
        setReplies(
          (res.replies || [])
            .map(normalizeComment)
            .filter(Boolean) as CommentNode[],
        );
      } catch {
        toast.error("Failed to load replies");
      }
      setLoadingReplies(false);
    }
    setShowReplies((v) => !v);
  }, [showReplies, replies.length, postId, comment._id, toast]);

  const submitReply = useCallback(async () => {
    const text = cleanText(replyText, MAX_REPLY_LEN);
    if (!text) return;
    // random suffix -> no same-ms tempId collision (duplicate React keys)
    const tempId = `temp-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    const optimistic: CommentNode = {
      _id: tempId,
      author: {
        _id: currentUserId || undefined,
        name: cleanText(user?.name, 60) || "You",
        photos: (user as any)?.photos,
      },
      content: text,
      createdAt: new Date().toISOString(),
      reactionSummary: [],
      repliesCount: 0,
      isDeleted: false,
      isEdited: false,
      parent: comment._id,
      isMine: true,
    };
    setReplies((p) => [...p, optimistic]);
    setRepliesCount((c) => c + 1);
    setShowReplies(true);
    setReplyText("");
    setReplying(false);
    try {
      const res = await addReply(postId, comment._id, text);
      const real = normalizeComment(res.reply);
      setReplies((p) =>
        p.map((r) => (r._id === tempId ? real || optimistic : r)),
      );
      if (Number.isFinite(res.repliesCount)) setRepliesCount(res.repliesCount);
      toast.success("Reply added");
    } catch {
      setReplies((p) => p.filter((r) => r._id !== tempId)); // revert
      setRepliesCount((c) => Math.max(0, c - 1));
      toast.error("Failed to post reply");
    }
  }, [replyText, currentUserId, user, comment._id, postId, toast]);

  const doDelete = useCallback(async () => {
    setConfirmDelete(false);
    try {
      await deleteComment(postId, comment._id);
      onDeleted?.(comment._id);
      toast.success("Comment deleted");
    } catch {
      toast.error("Failed to delete comment");
    }
  }, [postId, comment._id, onDeleted, toast]);

  if (comment.isDeleted) {
    return (
      <View style={[st.item, isReply && replyIndent(depth)]}>
        <Text style={st.tombstone}>Comment removed</Text>
      </View>
    );
  }

  return (
    <View
      style={[st.item, isReply && replyIndent(depth)]}
      accessibilityLabel={`Comment by ${authorName}`}
    >
      <TouchableOpacity
        onPress={openAuthor}
        disabled={!isObjectId(authorId)}
        hitSlop={6}
      >
        <RemoteImage
          source={avatarSource as any}
          style={st.avatar}
          resizeMode="cover"
          fallbackSource={DEFAULT_AVATAR}
        />
      </TouchableOpacity>

      <View style={st.thread}>
        <View style={st.bubble}>
          <View style={st.head}>
            <TouchableOpacity
              onPress={openAuthor}
              disabled={!isObjectId(authorId)}
            >
              <Text style={st.name}>{authorName}</Text>
            </TouchableOpacity>
            <Text style={st.time}>
              {formatRelativeTime(comment.createdAt)}
              {comment.isEdited ? " · edited" : ""}
            </Text>
          </View>
          <Text style={st.body}>{comment.content}</Text>

          {reactions.length > 0 && (
            <View style={st.chips} accessibilityLabel="Reactions">
              {reactions.map((r) => (
                <TouchableOpacity
                  key={r.emoji}
                  style={[st.chip, r.reactedByMe && st.chipMine]}
                  onPress={() => handleReact(r.emoji)}
                  disabled={reacting}
                  accessibilityRole="button"
                  accessibilityState={{ selected: r.reactedByMe }}
                >
                  <Text style={st.chipEmoji}>{r.emoji}</Text>
                  <Text style={st.chipCount}>{r.count}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>

        <View style={st.actions} accessibilityRole="toolbar">
          <TouchableOpacity
            onPress={() => setShowPicker((v) => !v)}
            disabled={reacting}
            accessibilityRole="button"
            accessibilityState={{ expanded: showPicker }}
          >
            <Text style={st.action}>😊 React</Text>
          </TouchableOpacity>
          {canReply && (
            <TouchableOpacity
              onPress={() => setReplying((v) => !v)}
              accessibilityRole="button"
            >
              <Text style={st.action}>Reply</Text>
            </TouchableOpacity>
          )}
          {!isReply && repliesCount > 0 && (
            <TouchableOpacity
              onPress={toggleReplies}
              disabled={loadingReplies}
              accessibilityRole="button"
            >
              <Text style={st.action}>
                {loadingReplies
                  ? "Loading…"
                  : showReplies
                    ? "Hide replies"
                    : `View ${repliesCount} ${
                        repliesCount === 1 ? "reply" : "replies"
                      }`}
              </Text>
            </TouchableOpacity>
          )}
          {canDelete && (
            <TouchableOpacity
              onPress={() => setConfirmDelete(true)}
              accessibilityRole="button"
              accessibilityLabel="Delete comment"
            >
              <Text style={[st.action, st.danger]}>Delete</Text>
            </TouchableOpacity>
          )}
        </View>

        {showPicker && (
          <View style={st.picker} accessibilityRole="menu">
            {ALLOWED_EMOJIS.map((e) => (
              <TouchableOpacity
                key={e}
                onPress={() => handleReact(e)}
                disabled={reacting}
                accessibilityRole="menuitem"
                accessibilityLabel={`React with ${e}`}
              >
                <Text style={st.pickerEmoji}>{e}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {replying && (
          <View style={st.replyForm}>
            <TextInput
              style={st.replyInput}
              placeholder={`Reply to ${authorName}…`}
              placeholderTextColor={colors.placeholder}
              value={replyText}
              onChangeText={(v) => setReplyText(v.slice(0, MAX_REPLY_LEN))}
              maxLength={MAX_REPLY_LEN}
              multiline
            />
            <TouchableOpacity
              onPress={submitReply}
              disabled={!replyText.trim()}
              accessibilityRole="button"
              accessibilityLabel="Send reply"
            >
              <Ionicons
                name="send"
                size={18}
                color={replyText.trim() ? brand.from : colors.placeholder}
              />
            </TouchableOpacity>
          </View>
        )}

        {showReplies && (
          <View style={st.replies}>
            {loadingReplies ? (
              <Text style={st.muted}>Loading replies…</Text>
            ) : replies.length > 0 ? (
              replies.map((r) => (
                <CommentItem
                  key={r._id}
                  comment={r}
                  postId={postId}
                  isReply
                  depth={depth + 1}
                  isPostOwner={isPostOwner}
                  onDeleted={(id) => {
                    setReplies((p) => p.filter((x) => x._id !== id));
                    setRepliesCount((c) => Math.max(0, c - 1));
                  }}
                />
              ))
            ) : (
              <Text style={st.muted}>No replies found.</Text>
            )}
          </View>
        )}
      </View>

      <ConfirmDialog
        visible={confirmDelete}
        title="Delete this comment?"
        message="This comment will be permanently removed. This action cannot be undone."
        confirmText="Delete"
        cancelText="Cancel"
        danger
        onConfirm={doDelete}
        onCancel={() => setConfirmDelete(false)}
      />
    </View>
  );
}

const CommentItem = memo(CommentItemInner);
export default CommentItem;

// plain helper (a function value cannot live in a registered StyleSheet)
const replyIndent = (d: number): ViewStyle => ({
  marginLeft: Math.min(d * 12, 36),
});

const st = StyleSheet.create({
  item: { flexDirection: "row", gap: 8, marginBottom: 10 },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.inputFill,
  },
  thread: { flex: 1, minWidth: 0 },
  bubble: {
    backgroundColor: colors.inputFill,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  head: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 6,
  },
  name: { fontSize: 13, fontWeight: "800", color: colors.heading },
  time: { fontSize: 11, color: colors.subtext },
  body: { fontSize: 13.5, color: colors.heading, marginTop: 2, lineHeight: 19 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: colors.inputBorder,
  },
  chipMine: {
    borderColor: brand.from,
    backgroundColor: "rgba(225,29,116,0.08)",
  },
  chipEmoji: { fontSize: 13 },
  chipCount: { fontSize: 11, fontWeight: "700", color: colors.subtext },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 14,
    marginTop: 6,
    paddingHorizontal: 2,
  },
  action: { fontSize: 12, fontWeight: "700", color: colors.subtext },
  danger: { color: colors.danger },
  picker: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
    marginTop: 6,
    padding: 8,
    backgroundColor: "#fff",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.inputBorder,
  },
  pickerEmoji: { fontSize: 22, padding: 4 },
  replyForm: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    marginTop: 8,
  },
  replyInput: {
    flex: 1,
    backgroundColor: "#fff",
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    color: colors.heading,
    maxHeight: 90,
  },
  replies: { marginTop: 8, paddingLeft: 4 },
  muted: { fontSize: 12, color: colors.subtext },
  tombstone: { fontSize: 12.5, color: colors.subtext, fontStyle: "italic" },
});
