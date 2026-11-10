// src/screens/main/FeedScreen.tsx
//
// Feed screen. HARDENED against attacker-controlled payloads from BOTH the REST
// response and the socket (`new_post`, `*_updated`, `new_comment`,
// `comment_deleted`, `post_deleted`).
//
// THREAT MODEL COVERED HERE:
// - A compromised/malicious socket emitter (or a buggy server) sending:
//     * oversized strings  -> DoS / render-integrity  -> capped + control-stripped
//     * exotic objects     -> prototype/own-property tricks -> WHITELIST rebuild
//     * huge arrays        -> memory bomb             -> capped at ingest + list cap
//     * negative/NaN/float counts -> desync/UI poison -> clamped finite int >= 0
//     * count === 0        -> honored (toCountOrNull), NOT dropped
//     * synthetic tmp ids  -> never sent to API routes (ObjectId-guarded)
//     * duplicate comments -> deduped by _id before prepend
// - Malformed REST page -> same normalizePost path, same caps.
//
// WHAT THIS FILE DOES *NOT* DO (by design, single trust boundary):
// - It does NOT gate image URLs. PostCard owns resolveSafeMediaUrl -> postDeliveryUrl.
//   This file only ensures a SHAPE-CLEAN object reaches PostCard.
//
// SECURITY INVARIANTS (must never be weakened):
// - no wildcard image host, no unsplash (KB: images.unsplash.com -> BRZ7.GAMES
//   casino PWA), https + allowlist only -> enforced in utils/media, untouched here.
// - no token/secret logged; error strings generic (no internal leak).
// - every navigation target id is ObjectId-validated before navigate()/API call.

import React, {
  Component,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  RefreshControl,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";

import { colors, brand, radius } from "../../theme";
import { useAuth } from "../../context/AuthContext";
import { useAlert } from "../../context/AlertContext";
import { useSocket } from "../../hooks/useSocket";

import { PostCard, CommentItem, ShareModal } from "../../components/feed";
import type { NormalizedPost, CommentNode } from "../../components/feed/types";
import {
  normalizeComment,
  cleanText,
  MAX_COMMENT_LEN,
} from "../../components/feed/types";

import {
  fetchFeedPosts,
  fetchPostComments,
  togglePostLike,
  togglePostSave,
  addPostComment,
  editFeedPost,
  deleteFeedPost,
} from "../../api/posts";
import { isObjectId } from "../../utils/media";
import Loader from "../../components/ui/Loader";
// ── ingest caps (server Post.js allows <=5 images; we mirror + bound the rest) ──
const MAX_IMAGES = 5;
const MAX_COMMENTS_INGEST = 200;
const MAX_POSTS_LIST = 300; // memory cap vs socket flood / huge page
const MAX_DIM = 10000;
const COUNT_CAP = 1_000_000_000;
const CONTENT_MAX = 2000; // server maxlength

const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g;

// Preserve newlines for post body (cleanText collapses whitespace -> wrong for body).
const cleanMulti = (v: unknown, max = CONTENT_MAX): string =>
  typeof v === "string" ? v.replace(CONTROL_RE, "").trim().slice(0, max) : "";

// Finite int >= 0, capped. Falls back to a safe number, never NaN/negative/float.
const toCount = (v: unknown, fb = 0): number => {
  const n = Number(v);
  const base = Number.isFinite(n) ? n : Number(fb) || 0;
  return Math.min(COUNT_CAP, Math.max(0, Math.floor(base)));
};

// For socket count events: allow 0, reject non-finite/negative -> null (caller skips).
const toCountOrNull = (v: unknown): number | null => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.min(COUNT_CAP, Math.floor(n));
};

const toDim = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= MAX_DIM ? n : 0;
};

// Merge a freshly-fetched comment list into an existing one WITHOUT dropping a
// just-submitted optimistic row (id starts with "temp-") and WITHOUT duplicating
// real ids. Temps (newest) go on top; the rest follow server order. Capped.
const mergeCommentLists = (
  existing: CommentNode[],
  loaded: CommentNode[],
): CommentNode[] => {
  const temps = existing.filter(
    (c) => typeof c?._id === "string" && c._id.startsWith("temp-"),
  );
  const real = loaded.filter((c) => c && typeof c._id === "string" && c._id);
  const seen = new Set<string>();
  const out: CommentNode[] = [];
  for (const c of [...temps, ...real]) {
    if (!c || !c._id || seen.has(c._id)) continue;
    seen.add(c._id);
    out.push(c);
  }
  return out.slice(0, MAX_COMMENTS_INGEST);
};

// Whitelist-rebuild a photo list: only {url,isPrimary}; strings capped; array capped.
const sanitizePhotoList = (
  arr: unknown,
): { url: string; isPrimary: boolean }[] => {
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, MAX_IMAGES).map((ph: any) => {
    const url =
      typeof ph === "string"
        ? ph
        : typeof ph?.url === "string"
          ? ph.url
          : typeof ph?.secure_url === "string"
            ? ph.secure_url
            : "";
    return {
      url: typeof url === "string" ? url.slice(0, 4096) : "",
      isPrimary: !!(ph && typeof ph === "object" ? ph.isPrimary : false),
    };
  });
};

// 🔒 WHITELIST-REBUILD every field. A raw attacker object must NEVER reach a renderer.
function normalizePost(p: any): NormalizedPost | null {
  if (!p || typeof p !== "object") return null;

  const likes = Array.isArray(p.likes) ? p.likes : [];
  const commentsRaw = Array.isArray(p.comments) ? p.comments : [];

  const rawAuthor = p.author && typeof p.author === "object" ? p.author : {};
  const author = {
    _id: isObjectId(rawAuthor._id) ? String(rawAuthor._id) : "",
    name: cleanText(rawAuthor.name, 60) || "Unknown",
    occupation: cleanText(rawAuthor.occupation, 60),
    isVerified: !!rawAuthor.isVerified,
    photos: sanitizePhotoList(rawAuthor.photos),
  };

  const rawImages = Array.isArray(p.images) ? p.images : [];
  const images = rawImages.slice(0, MAX_IMAGES).map((it: any) => {
    if (!it || typeof it !== "object") {
      const s = typeof it === "string" ? it.slice(0, 4096) : "";
      return {
        url: s,
        publicId: "",
        width: 0,
        height: 0,
        aspectRatio: 0,
        type: "image" as const,
      };
    }
    const url =
      typeof it.url === "string"
        ? it.url
        : typeof it.secure_url === "string"
          ? it.secure_url
          : "";
    const type =
      it.type === "gif" || it.type === "video"
        ? (it.type as "gif" | "video")
        : "image";
    return {
      url: typeof url === "string" ? url.slice(0, 4096) : "",
      publicId:
        typeof it.publicId === "string" ? it.publicId.slice(0, 200) : "",
      width: toDim(it.width),
      height: toDim(it.height),
      aspectRatio: toDim(it.aspectRatio),
      type,
    };
  });

  const comments = commentsRaw
    .slice(0, MAX_COMMENTS_INGEST)
    .map(normalizeComment)
    .filter(Boolean) as CommentNode[];

  return {
    _id:
      typeof p._id === "string" && p._id
        ? p._id.slice(0, 64)
        : `tmp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
    author,
    content: cleanMulti(p.content, CONTENT_MAX),
    images,
    likesCount: toCount(p.likesCount, likes.length),
    commentsCount: toCount(p.commentsCount, comments.length),
    sharesCount: toCount(
      p.sharesCount,
      Array.isArray(p.shares) ? p.shares.length : 0,
    ),
    savesCount: toCount(p.savesCount, 0),
    isMine: !!p.isMine,
    isLiked: !!p.isLiked,
    isSaved: !!p.isSaved,
    isEdited: !!p.isEdited,
    deletedForEveryone: !!p.deletedForEveryone,
    comments,
    createdAt:
      typeof p.createdAt === "string" && p.createdAt
        ? p.createdAt.slice(0, 64)
        : new Date().toISOString(),
  } as unknown as NormalizedPost;
}

// 🔒 Local inner boundary (web ListErrorBoundary port): one bad post can't take down
// the screen; retry remounts via resetKey.
class ListErrorBoundary extends Component<
  { resetKey: number; onRetry: () => void; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(e: unknown) {
    // No user data in the log; Error object only.
    console.error(
      "Feed render error:",
      e instanceof Error ? e.message : String(e),
    );
  }
  componentDidUpdate(prev: Readonly<{ resetKey: number }>) {
    if (prev.resetKey !== this.props.resetKey && this.state.hasError)
      this.setState({ hasError: false });
  }
  render() {
    if (this.state.hasError) {
      return (
        <View style={st.center}>
          <Ionicons name="warning-outline" size={40} color={colors.subtext} />
          <Text style={st.emptyTitle}>Couldn't display part of the feed</Text>
          <Text style={st.emptySub}>
            A post failed to render. Your navigation is safe.
          </Text>
          <TouchableOpacity style={st.retryBtn} onPress={this.props.onRetry}>
            <Text style={st.retryTxt}>Try Again</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return this.props.children;
  }
}

export default function FeedScreen() {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const { user } = useAuth();
  const toast = useAlert();
  const { socket } = useSocket();
  const currentUserId = user?._id ? String(user._id) : "";

  const [posts, setPosts] = useState<NormalizedPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const [activePost, setActivePost] = useState<NormalizedPost | null>(null);
  const [newComment, setNewComment] = useState("");
  const [shareTarget, setShareTarget] = useState<string | null>(null);
  const [commentsLoading, setCommentsLoading] = useState(false);
  // postIds whose comment bodies we've already pulled from the server (web
  // caches in component state; we cache per-screen so reopen doesn't refetch).
  const commentsLoadedRef = useRef<Set<string>>(new Set());
  const pageRef = useRef(page);
  useEffect(() => {
    pageRef.current = page;
  }, [page]);
  const hasMoreRef = useRef(hasMore);
  useEffect(() => {
    hasMoreRef.current = hasMore;
  }, [hasMore]);
  const loadingMoreRef = useRef(loadingMore);
  useEffect(() => {
    loadingMoreRef.current = loadingMore;
  }, [loadingMore]);

  const loadFeed = useCallback(async (pageNum = 1, append = false) => {
    if (append) {
      if (loadingMoreRef.current) return;
      setLoadingMore(true);
    } else {
      setLoading(true);
      setError("");
    }
    try {
      const res: any = await fetchFeedPosts(pageNum);
      const rawPosts = Array.isArray(res?.posts) ? res.posts : [];
      const incoming = rawPosts
        .slice(0, MAX_POSTS_LIST)
        .map(normalizePost)
        .filter(Boolean) as NormalizedPost[];

      if (append) {
        setPosts((prev) => {
          const ids = new Set(prev.map((p) => p._id));
          const merged = [...prev, ...incoming.filter((p) => !ids.has(p._id))];
          return merged.length > MAX_POSTS_LIST
            ? merged.slice(0, MAX_POSTS_LIST)
            : merged;
        });
      } else {
        setPosts(incoming);
      }
      setHasMore(!!res?.pagination?.hasNextPage);
      setPage(pageNum);
    } catch (err: any) {
      if (!append)
        setError(
          err?.response?.status === 429
            ? "Too many requests. Please wait a moment and retry."
            : "Failed to load feed",
        );
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    void loadFeed(1);
  }, [loadFeed]);

  // 🔒 Live updates. Every payload shape-validated BEFORE mutation; counts honor 0;
  // new posts/comments capped; ids ObjectId-checked; comments deduped. A rogue
  // socket message cannot crash, poison, or memory-bomb the list.
  useEffect(() => {
    if (!socket) return;

    const onLikes = ({ postId, likesCount }: any) => {
      if (!isObjectId(postId)) return;
      const c = toCountOrNull(likesCount);
      if (c === null) return;
      setPosts((p) =>
        p.map((x) => (x._id === postId ? { ...x, likesCount: c } : x)),
      );
    };
    const onComments = ({ postId, commentsCount }: any) => {
      if (!isObjectId(postId)) return;
      const c = toCountOrNull(commentsCount);
      if (c === null) return;
      setPosts((p) =>
        p.map((x) => (x._id === postId ? { ...x, commentsCount: c } : x)),
      );
    };
    const onShares = ({ postId, sharesCount }: any) => {
      if (!isObjectId(postId)) return;
      const c = toCountOrNull(sharesCount);
      if (c === null) return;
      setPosts((p) =>
        p.map((x) => (x._id === postId ? { ...x, sharesCount: c } : x)),
      );
    };

    // realtime SAVED counter (same hardening as the others).
    const onSave = ({ postId, savesCount }: any) => {
      if (!isObjectId(postId)) return;
      const c = toCountOrNull(savesCount);
      if (c === null) return;
      setPosts((p) =>
        p.map((x) => (x._id === postId ? { ...x, savesCount: c } : x)),
      );
    };

    // realtime COMMENT from another client (web PostCard parity).
    // Dedupe by _id; bump count only when the comment is NOT ours (ours already
    // counted optimistically); cap the array; mark isMine by author id.
    const onNewComment = ({ postId, comment }: any) => {
      if (!isObjectId(postId)) return;
      const nc = normalizeComment(comment);
      if (!nc || !nc._id) return;
      const mine =
        !!currentUserId && String(nc.author?._id ?? "") === currentUserId;
      setPosts((p) =>
        p.map((x) => {
          if (x._id !== postId) return x;
          if (x.comments.some((c) => c._id === nc._id)) return x; // dedupe
          const nextComments = [nc, ...x.comments].slice(
            0,
            MAX_COMMENTS_INGEST,
          );
          return {
            ...x,
            comments: nextComments,
            commentsCount: mine
              ? x.commentsCount // optimistic already counted it
              : Math.min(COUNT_CAP, toCount(x.commentsCount) + 1),
          };
        }),
      );

      // reflect into the OPEN sheet too (live remote comment parity); dedupe by _id
      setActivePost((ap) => {
        if (!ap || ap._id !== postId) return ap;
        if (ap.comments.some((c) => c._id === nc._id)) return ap;
        return {
          ...ap,
          comments: [nc, ...ap.comments].slice(0, MAX_COMMENTS_INGEST),
          commentsCount: mine
            ? ap.commentsCount
            : Math.min(COUNT_CAP, toCount(ap.commentsCount) + 1),
        };
      });
    };

    const onCommentDeleted = ({
      postId,
      removedIds,
      commentId,
      commentsCount,
    }: any) => {
      if (!isObjectId(postId)) return;
      const ids: string[] = Array.isArray(removedIds)
        ? removedIds.filter((x: unknown) => typeof x === "string" && x)
        : typeof commentId === "string" && commentId
          ? [commentId]
          : [];
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      const serverCount = toCountOrNull(commentsCount);
      setPosts((p) =>
        p.map((x) => {
          if (x._id !== postId) return x;
          const before = x.comments.length;
          const nextComments = x.comments.filter((c) => !idSet.has(c._id));
          const removedTop = before - nextComments.length;
          return {
            ...x,
            comments: nextComments,
            commentsCount:
              serverCount !== null
                ? serverCount
                : Math.max(0, toCount(x.commentsCount) - removedTop),
          };
        }),
      );
      setActivePost((ap) =>
        ap && ap._id === postId
          ? {
              ...ap,
              comments: ap.comments.filter((c) => !idSet.has(c._id)),
              commentsCount:
                serverCount !== null ? serverCount : ap.commentsCount,
            }
          : ap,
      );
    };

    const onNew = ({ post }: any) => {
      const np = normalizePost(post);
      if (!np) return;
      setPosts((p) => {
        if (p.some((x) => x._id === np._id)) return p;
        const next = [np, ...p];
        return next.length > MAX_POSTS_LIST
          ? next.slice(0, MAX_POSTS_LIST)
          : next;
      });
    };
    const onDel = ({ postId }: any) => {
      if (!isObjectId(postId)) return;
      commentsLoadedRef.current.delete(postId);
      setPosts((p) => p.filter((x) => x._id !== postId));
    };

    socket.on("post_likes_updated", onLikes);
    socket.on("post_comments_updated", onComments);
    socket.on("post_shares_updated", onShares);
    socket.on("post_saves_updated", onSave);
    socket.on("new_comment", onNewComment);
    socket.on("comment_deleted", onCommentDeleted);
    socket.on("new_post", onNew);
    socket.on("post_deleted", onDel);
    return () => {
      socket.off("post_likes_updated", onLikes);
      socket.off("post_comments_updated", onComments);
      socket.off("post_shares_updated", onShares);
      socket.off("post_saves_updated", onSave);
      socket.off("new_comment", onNewComment);
      socket.off("comment_deleted", onCommentDeleted);
      socket.off("new_post", onNew);
      socket.off("post_deleted", onDel);
    };
  }, [socket, currentUserId]);

  const handleToggleLike = useCallback(
    (postId: string) => {
      if (!isObjectId(postId)) return;
      let becameLiked = false;
      setPosts((prev) =>
        prev.map((p) => {
          if (p._id !== postId) return p;
          becameLiked = !p.isLiked;
          return {
            ...p,
            isLiked: becameLiked,
            likesCount: Math.max(0, p.likesCount + (becameLiked ? 1 : -1)),
          };
        }),
      );
      togglePostLike(postId).catch(() => {
        setPosts((prev) =>
          prev.map((p) =>
            p._id === postId
              ? {
                  ...p,
                  isLiked: !becameLiked,
                  likesCount: Math.max(
                    0,
                    p.likesCount + (becameLiked ? -1 : 1),
                  ),
                }
              : p,
          ),
        );
        toast.error("Couldn't update like");
      });
    },
    [toast],
  );

  // 🔒 Save/Unsave (web parity). Optimistic + server-reconciled + revert-on-fail.
  const handleToggleSave = useCallback(
    (postId: string) => {
      if (!isObjectId(postId)) return;
      let becameSaved = false;
      setPosts((prev) =>
        prev.map((p) => {
          if (p._id !== postId) return p;
          becameSaved = !p.isSaved;
          return {
            ...p,
            isSaved: becameSaved,
            savesCount: Math.max(0, p.savesCount + (becameSaved ? 1 : -1)),
          };
        }),
      );
      togglePostSave(postId)
        .then((res: any) => {
          setPosts((prev) =>
            prev.map((p) =>
              p._id === postId
                ? {
                    ...p,
                    isSaved: !!res?.isSaved,
                    savesCount: toCount(res?.savesCount, p.savesCount),
                  }
                : p,
            ),
          );
        })
        .catch(() => {
          setPosts((prev) =>
            prev.map((p) =>
              p._id === postId
                ? {
                    ...p,
                    isSaved: !becameSaved,
                    savesCount: Math.max(
                      0,
                      p.savesCount + (becameSaved ? -1 : 1),
                    ),
                  }
                : p,
            ),
          );
          toast.error("Couldn't update save");
        });
    },
    [toast],
  );

  // 🔒 Owner-only EDIT (web PostCard.handleEdit parity). No optimistic pre-write:
  // we await the server and merge ONLY known fields, so a hostile res.post cannot
  // inject shape. Returns true on success (PostCard exits edit mode), false to keep
  // the user's typed text on screen for retry. Body sanitized with cleanMulti/
  // CONTENT_MAX (server maxlength 2000); the REAL server message is surfaced on
  // failure (e.g. the 2000-char limit), exactly like web.
  const handleEditPost = useCallback(
    async (postId: string, rawText: string): Promise<boolean> => {
      if (!isObjectId(postId)) return false;
      const text = cleanMulti(rawText, CONTENT_MAX);
      if (!text) return false; // empty handled (warned) by the caller
      try {
        await editFeedPost(postId, text);
        const patch = { content: text, isEdited: true };
        setPosts((prev) =>
          prev.map((x) => (x._id === postId ? { ...x, ...patch } : x)),
        );
        setActivePost((ap) =>
          ap && ap._id === postId ? { ...ap, ...patch } : ap,
        );
        return true;
      } catch (err: any) {
        toast.error(err?.response?.data?.message || "Failed to update post");
        return false;
      }
    },
    [toast],
  );

  // 🔒 Owner-only DELETE (web PostCard.handleDelete parity). On success the post is
  // removed from the list and the comment sheet is closed if it was showing it; the
  // comment-body cache entry is dropped so a re-created same-id post refetches.
  const handleDeletePost = useCallback(
    async (postId: string): Promise<boolean> => {
      if (!isObjectId(postId)) return false;
      try {
        await deleteFeedPost(postId);
        setPosts((prev) => prev.filter((x) => x._id !== postId));
        setActivePost((ap) => (ap && ap._id === postId ? null : ap));
        commentsLoadedRef.current.delete(postId);
        return true;
      } catch (err: any) {
        toast.error(err?.response?.data?.message || "Failed to delete post");
        return false;
      }
    },
    [toast],
  );

  const handleAddComment = useCallback(async () => {
    const text = cleanText(newComment, MAX_COMMENT_LEN);
    if (!text || !activePost) return;

    // 🔒 Never POST to a synthetic tmp id route.
    const pid = activePost._id;
    if (!isObjectId(pid)) {
      toast.error("Cannot comment on this post");
      return;
    }

    const tempId = `temp-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;

    const optimistic: CommentNode = {
      _id: tempId,
      author: {
        _id: currentUserId || undefined,
        name: cleanText(user?.name, 60) || "You",
        photos: sanitizePhotoList((user as any)?.photos),
      },
      content: text,
      createdAt: new Date().toISOString(),
      reactionSummary: [],
      repliesCount: 0,
      isDeleted: false,
      isEdited: false,
      isMine: true,
    };

    setPosts((prev) =>
      prev.map((p) =>
        p._id === pid
          ? {
              ...p,
              comments: [...p.comments, optimistic],
              commentsCount: p.commentsCount + 1,
            }
          : p,
      ),
    );
    setActivePost((ap) =>
      ap && ap._id === pid
        ? {
            ...ap,
            comments: [...ap.comments, optimistic],
            commentsCount: ap.commentsCount + 1,
          }
        : ap,
    );
    setNewComment("");

    let res: any = null;
    // swap a temp optimistic row for the server's real comment, tolerating the
    // race where the socket already delivered the real _id (then drop the temp).
    const settle = (list: CommentNode[]): CommentNode[] => {
      const real = res?.comment ? normalizeComment(res.comment) : null;
      if (!real || !real._id) return list; // keep optimistic if server gave nothing
      if (list.some((c) => c._id === real._id))
        return list.filter((c) => c._id !== tempId);
      return list.map((c) => (c._id === tempId ? real : c));
    };

    try {
      res = await addPostComment(pid, text);
      setPosts((prev) =>
        prev.map((p) =>
          p._id === pid ? { ...p, comments: settle(p.comments) } : p,
        ),
      );
      setActivePost((ap) =>
        ap && ap._id === pid ? { ...ap, comments: settle(ap.comments) } : ap,
      );
    } catch {
      setPosts((prev) =>
        prev.map((p) =>
          p._id === pid
            ? {
                ...p,
                comments: p.comments.filter((c) => c._id !== tempId),
                commentsCount: Math.max(0, p.commentsCount - 1),
              }
            : p,
        ),
      );
      setActivePost((ap) =>
        ap && ap._id === pid
          ? {
              ...ap,
              comments: ap.comments.filter((c) => c._id !== tempId),
              commentsCount: Math.max(0, ap.commentsCount - 1),
            }
          : ap,
      );
      toast.error("Failed to post comment");
    }
  }, [newComment, activePost, currentUserId, user, toast]);

  const handleCommentDeleted = useCallback(
    (postId: string, commentId: string) => {
      setPosts((prev) =>
        prev.map((p) =>
          p._id === postId
            ? {
                ...p,
                comments: p.comments.filter((c) => c._id !== commentId),
                commentsCount: Math.max(0, p.commentsCount - 1),
              }
            : p,
        ),
      );
      setActivePost((ap) =>
        ap && ap._id === postId
          ? {
              ...ap,
              comments: ap.comments.filter((c) => c._id !== commentId),
              commentsCount: Math.max(0, ap.commentsCount - 1),
            }
          : ap,
      );
    },
    [],
  );

  // 🔒 Navigation/action targets validated before use.
  const onAuthorPress = useCallback(
    (userId: string) => {
      if (isObjectId(userId)) navigation.navigate("UserProfile", { userId });
    },
    [navigation],
  );

  // 🔒 Open the sheet AND load the real comment bodies from the server (web
  // parity). The feed payload only carries commentsCount; the Comment collection
  // is separate (GET /api/posts/:id/comments). Without this fetch the sheet would
  // always show "No comments" despite a >0 count — the exact bug in the screenshot.
  const handleOpenComments = useCallback(
    async (p: NormalizedPost) => {
      if (!p || !isObjectId(p._id)) return;
      const pid = p._id;
      setActivePost(p); // open immediately with the snapshot we have

      if (commentsLoadedRef.current.has(pid)) return; // load-once (live socket keeps it fresh)
      commentsLoadedRef.current.add(pid);

      setCommentsLoading(true);
      try {
        const res: any = await fetchPostComments(pid);
        const listRaw = Array.isArray(res?.comments)
          ? res.comments
          : Array.isArray(res?.data?.comments)
            ? res.data.comments
            : Array.isArray(res?.data)
              ? res.data
              : [];
        const loaded = listRaw
          .slice(0, MAX_COMMENTS_INGEST)
          .map(normalizeComment)
          .filter(Boolean) as CommentNode[];

        const serverCount = toCountOrNull(
          res?.commentsCount ?? res?.data?.commentsCount,
        );

        setPosts((prev) =>
          prev.map((x) => {
            if (x._id !== pid) return x;
            const merged = mergeCommentLists(x.comments, loaded);
            return {
              ...x,
              comments: merged,
              commentsCount: serverCount ?? merged.length,
            };
          }),
        );
        // guard the race where the user switched/closed the sheet mid-fetch
        setActivePost((ap) => {
          if (!ap || ap._id !== pid) return ap;
          const merged = mergeCommentLists(ap.comments, loaded);
          return {
            ...ap,
            comments: merged,
            commentsCount: serverCount ?? merged.length,
          };
        });
      } catch {
        commentsLoadedRef.current.delete(pid); // allow retry on next open
        toast.error("Couldn't load comments");
      } finally {
        setCommentsLoading(false);
      }
    },
    [toast],
  );

  const handleShare = useCallback((postId: string) => {
    if (isObjectId(postId)) setShareTarget(postId);
  }, []);

  const loadMore = useCallback(() => {
    if (!loadingMoreRef.current && hasMoreRef.current)
      void loadFeed(pageRef.current + 1, true);
  }, [loadFeed]);

  const handleRetry = useCallback(() => {
    setResetKey((k) => k + 1);
    void loadFeed(1);
  }, [loadFeed]);

  const isInitial = loading && posts.length === 0;
  const commentCleanLen = cleanText(newComment, MAX_COMMENT_LEN).length;

  return (
    <View style={[st.container, { paddingTop: insets.top }]}>
      <View style={st.header}>
        <View style={{ flex: 1 }}>
          <Text style={st.headerTitle}>Matrimonial Community</Text>
          <Text style={st.headerSub}>Stories, advice, and family updates</Text>
        </View>
        <TouchableOpacity
          style={st.createBtn}
          onPress={() => navigation.navigate("CreatePost")}
          accessibilityLabel="Create Post"
        >
          <Ionicons name="add" size={24} color="#fff" />
        </TouchableOpacity>
      </View>

      {isInitial ? (
        <View style={st.center}>
          <Loader full text="Loading your feed" icon="newspaper" />
        </View>
      ) : error && posts.length === 0 ? (
        <View style={st.center}>
          <Ionicons name="cloud-offline-outline" size={44} color="#DC2626" />
          <Text style={st.emptyTitle}>Failed to load feed</Text>
          <Text style={st.emptySub}>{error}</Text>
          <TouchableOpacity style={st.retryBtn} onPress={handleRetry}>
            <Text style={st.retryTxt}>Try Again</Text>
          </TouchableOpacity>
        </View>
      ) : posts.length === 0 ? (
        <View style={st.center}>
          <Ionicons name="file-tray-outline" size={44} color={colors.subtext} />
          <Text style={st.emptyTitle}>No posts yet</Text>
          <Text style={st.emptySub}>Be the first to share something!</Text>
        </View>
      ) : (
        <ListErrorBoundary resetKey={resetKey} onRetry={handleRetry}>
          <FlatList
            data={posts}
            keyExtractor={(it) => it._id}
            contentContainerStyle={st.list}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl
                refreshing={loading && posts.length > 0}
                onRefresh={() => void loadFeed(1)}
                tintColor={brand.to}
                colors={[brand.to]}
              />
            }
            onEndReached={loadMore}
            onEndReachedThreshold={0.4}
            initialNumToRender={8}
            maxToRenderPerBatch={8}
            windowSize={7}
            renderItem={({ item }) => (
              <PostCard
                post={item}
                onToggleLike={handleToggleLike}
                onToggleSave={handleToggleSave}
                onEditPost={handleEditPost}
                onDeletePost={handleDeletePost}
                onOpenComments={handleOpenComments}
                onAuthorPress={onAuthorPress}
                onShare={handleShare}
              />
            )}
            ListFooterComponent={
              !hasMore && posts.length > 0 ? (
                <Text style={st.endNote}>You've seen all posts!</Text>
              ) : loadingMore ? (
                <View style={st.moreRow}>
                  <ActivityIndicator size="small" color={brand.to} />
                </View>
              ) : null
            }
          />
        </ListErrorBoundary>
      )}

      {/* Comment sheet */}
      {activePost && (
        <View style={st.sheetBackdrop} pointerEvents="box-none">
          <View style={st.sheet}>
            <View style={st.sheetHead}>
              <Text style={st.sheetTitle}>Comments</Text>
              <TouchableOpacity
                onPress={() => setActivePost(null)}
                accessibilityLabel="Close comments"
              >
                <Ionicons name="close" size={22} color={colors.heading} />
              </TouchableOpacity>
            </View>

            {/* §7: loading-gated + scroll-bounded list (fixes empty-state flash
                and clipped long threads / inline replies inside the 78% sheet) */}
            {commentsLoading && activePost.comments.length === 0 ? (
              <View style={st.commentsLoadingRow}>
                <ActivityIndicator size="small" color={brand.to} />
                <Text style={st.noComments}>Loading comments…</Text>
              </View>
            ) : (
              <FlatList
                data={activePost.comments}
                keyExtractor={(c) => c._id}
                style={st.commentsList}
                contentContainerStyle={{ padding: 16, gap: 4 }}
                renderItem={({ item }) => (
                  <CommentItem
                    comment={item}
                    postId={activePost._id}
                    isPostOwner={
                      !!activePost.isMine ||
                      (!!currentUserId &&
                        String(activePost.author?._id) === currentUserId)
                    }
                    onDeleted={(id) => handleCommentDeleted(activePost._id, id)}
                  />
                )}
                ListEmptyComponent={
                  <Text style={st.noComments}>
                    No comments yet. Start the conversation!
                  </Text>
                }
              />
            )}

            <View style={st.composerRow}>
              <TextInput
                style={st.composerInput}
                placeholder="Write a comment…"
                placeholderTextColor={colors.placeholder}
                value={newComment}
                onChangeText={(v) => setNewComment(v.slice(0, MAX_COMMENT_LEN))}
                maxLength={MAX_COMMENT_LEN}
                multiline
              />
              <TouchableOpacity
                style={st.composerSend}
                onPress={handleAddComment}
                disabled={commentCleanLen === 0}
                accessibilityLabel="Send comment"
              >
                <Ionicons name="send" size={18} color="#fff" />
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}

      {shareTarget && (
        <ShareModal postId={shareTarget} onClose={() => setShareTarget(null)} />
      )}
    </View>
  );
}

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.pageBg },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingVertical: 14,
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.inputBorder,
  },
  headerTitle: { fontSize: 20, fontWeight: "800", color: colors.heading },
  headerSub: { fontSize: 12, color: colors.subtext, marginTop: 2 },
  createBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: brand.to,
    alignItems: "center",
    justifyContent: "center",
  },
  list: { padding: 16, gap: 14 },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
    gap: 8,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: "800",
    color: colors.heading,
    textAlign: "center",
  },
  emptySub: {
    fontSize: 13.5,
    color: colors.subtext,
    textAlign: "center",
    lineHeight: 20,
  },
  retryBtn: {
    marginTop: 8,
    backgroundColor: brand.to,
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: radius.button,
  },
  retryTxt: { color: "#fff", fontWeight: "800" },
  endNote: {
    textAlign: "center",
    color: colors.subtext,
    fontSize: 13,
    paddingVertical: 18,
  },
  moreRow: { alignItems: "center", paddingVertical: 16 },
  sheetBackdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end",
  },
  sheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: "78%",
    paddingBottom: 18,
  },
  sheetHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 18,
    borderBottomWidth: 1,
    borderBottomColor: colors.inputBorder,
  },
  sheetTitle: { fontSize: 17, fontWeight: "800", color: colors.heading },
  noComments: {
    textAlign: "center",
    color: colors.subtext,
    marginTop: 24,
    fontSize: 14,
  },
  // §8: scroll-bounded comment list inside the 78% sheet (fixes clipped replies)
  commentsList: { flexGrow: 1, flexShrink: 1, minHeight: 0 },
  // §8: centered loading row that also fills the available sheet space
  commentsLoadingRow: {
    flexGrow: 1,
    flexShrink: 1,
    minHeight: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  composerRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    paddingHorizontal: 16,
    paddingTop: 10,
    gap: 10,
  },
  composerInput: {
    flex: 1,
    backgroundColor: colors.inputFill,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 9,
    fontSize: 14,
    color: colors.heading,
    maxHeight: 100,
  },
  composerSend: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: brand.to,
    alignItems: "center",
    justifyContent: "center",
  },
});
