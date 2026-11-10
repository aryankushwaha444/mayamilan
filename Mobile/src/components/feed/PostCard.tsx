// src/components/feed/PostCard.tsx
//
// Feed card. Loading is PROVEN good (onLoad on f_webp). Layout is NUMERIC from
// the server's real width/height/aspectRatio (percentage+aspectRatio-in-wrap was
// the blank-composite bug). Renderer = RemoteImage (Discover-proven).
// Web parity: Save/Unsave + tap-image lightbox + LIVE stats (zeros hidden) +
// owner-only Edit/Delete (3-dots -> Modal menu -> inline edit / confirm delete).
// Gate unchanged; f_webp pin unchanged; animated GIFs keep original delivery.
// SECURITY: the menu renders ONLY when post.isMine (server truth) AND the id is a
// real ObjectId; edit/delete delegate to FeedScreen handlers that re-guard the id
// and merge only whitelisted fields. This feature fetches NO media (JSON PUT/DELETE
// to the trusted API base only) -> the URL gate / allowlist is untouched.
//
// MENU POSITIONING (the fix for "menu stuck at top of screen"): a Modal has no
// knowledge of the trigger's on-screen position, so we MEASURE the dots with
// measureInWindow at press time and absolutely position the card at that rect
// (right edge aligned to the dots; flips above on bottom overflow; clamped to the
// screen). collapsable={false} keeps the native node on Android; statusBarTranslucent
// makes the Modal's coord space match measureInWindow. Backdrop + card are SIBLINGS
// so taps on the card's padding don't close the menu (only taps outside do).

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Modal,
  StyleSheet,
  useWindowDimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import RemoteImage from "../common/RemoteImage";
import PostLightbox from "./PostLightbox";
import { ConfirmDialog } from "../ui";

import { colors, radius, cardShadow } from "../../theme";
import { useAlert } from "../../context/AlertContext";
import { NormalizedPost, authorAvatar } from "./types";
import {
  isObjectId,
  resolveSafeMediaUrl,
  postDeliveryUrl,
  avatarDeliveryUrl,
} from "../../utils/media";

interface Props {
  post: NormalizedPost;
  onToggleLike: (postId: string) => void;
  onToggleSave: (postId: string) => void;
  onEditPost: (postId: string, text: string) => Promise<boolean>;
  onDeletePost: (postId: string) => Promise<boolean>;
  onOpenComments: (post: NormalizedPost) => void;
  onAuthorPress: (userId: string) => void;
  onShare: (postId: string) => void;
}

type LayoutImage = { uri: string; w: number; h: number };
type Rect = { x: number; y: number; w: number; h: number };

const DEV = typeof __DEV__ !== "undefined" && __DEV__;
const H_PADDING = 64; // card 16*2 + list 16*2
const GAP = 6;
const MIN_H = 120;
const MAX_H = 520;
const CONTENT_MAX = 2000; // server Post.content maxlength

// owner-menu geometry (fixed card width => deterministic right-edge alignment;
// height is an estimate used only for the bottom-overflow flip decision)
const MENU_CARD_W = 168;
const MENU_CARD_H = 112;
const MENU_MARGIN = 12;
const MENU_GAP = 6;

const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));

export default function PostCard({
  post,
  onToggleLike,
  onToggleSave,
  onEditPost,
  onDeletePost,
  onOpenComments,
  onAuthorPress,
  onShare,
}: Props) {
  const { width: winW, height: winH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const toast = useAlert();
  const contentW = Math.max(120, winW - H_PADDING);

  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  // owner-only menu / edit / delete state (web PostCard parity)
  const [menuOpen, setMenuOpen] = useState(false);
  const [anchor, setAnchor] = useState<Rect | null>(null); // dots rect, window coords
  const dotsRef = useRef<View>(null);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(post?.content || "");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // keep the edit buffer in sync when server content changes and we are NOT
  // mid-edit (mirrors web's useEffect); on failure editing stays true so the
  // user's typed text is preserved for retry.
  useEffect(() => {
    if (!editing) setEditText(post?.content || "");
  }, [post?.content, editing]);

  // Measure the dots in WINDOW coords, then open the Modal already positioned
  // (no flash at 0,0): setAnchor + setMenuOpen happen inside the same callback.
  const openMenu = useCallback(() => {
    dotsRef.current?.measureInWindow((x, y, w, h) => {
      setAnchor({ x, y, w, h });
      setMenuOpen(true);
    });
  }, []);

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    setAnchor(null);
  }, []);

  const postImages = (post as any).images;
  const safeImages = useMemo<LayoutImage[]>(() => {
    const list = Array.isArray(postImages) ? postImages : [];
    const out: LayoutImage[] = [];

    for (const item of list) {
      const gated = resolveSafeMediaUrl(item);
      if (!gated) {
        if (DEV)
          console.warn("[PostCard] blocked by gate:", JSON.stringify(item));
        continue;
      }

      const isGif = (item as any)?.type === "gif" || /\.gif(\?|$)/i.test(gated);
      const uri = isGif ? gated : postDeliveryUrl(gated) || gated;

      const iw = Number((item as any)?.width);
      const ih = Number((item as any)?.height);
      const ar = Number((item as any)?.aspectRatio);
      let ratio = 1;
      if (Number.isFinite(iw) && Number.isFinite(ih) && ih > 0) ratio = iw / ih;
      else if (Number.isFinite(ar) && ar > 0) ratio = ar;
      ratio = clamp(ratio, 0.4, 3);

      if (DEV)
        console.log(
          "[PostCard] delivery=",
          uri.slice(0, 110),
          "ratio=",
          ratio.toFixed(2),
        );
      out.push({ uri, w: ratio, h: 1 });
    }
    return out;
  }, [postImages]);

  const visibleImages = useMemo(
    () => safeImages.filter((img) => !failed[img.uri]),
    [failed, safeImages],
  );

  const authorId = post.author?._id;
  const canOpenAuthor = typeof authorId === "string" && isObjectId(authorId);

  // 🔒 owner-only surface: server isMine AND a real ObjectId (never a tmp id).
  const canManage = !!post.isMine && isObjectId(post._id);

  const avatarSource = useMemo(() => {
    const a = authorAvatar(post.author) as any;
    if (a && typeof a.uri === "string") {
      const d = avatarDeliveryUrl(a.uri);
      return d ? { uri: d } : a;
    }
    return a;
  }, [post.author]);

  const count = visibleImages.length;
  const single = count === 1 ? visibleImages[0] : null;
  const grid = count > 1 ? visibleImages.slice(0, 4) : [];
  const remaining = count - Math.min(count, 4);

  const singleH = single ? clamp(contentW / single.w, MIN_H, MAX_H) : 0;
  const colW = (contentW - GAP) / 2;
  const cellH = (img: LayoutImage) => clamp(colW / img.w, MIN_H, MAX_H);

  const isSaved = !!(post as any).isSaved;

  // 🔒 LIVE counters (web .post-stats parity); already clamped finite>=0 at ingest.
  const likes = Number(post.likesCount ?? 0);
  const comments = Number(post.commentsCount ?? 0);
  const saves = Number((post as any).savesCount ?? 0);
  const shares = Number(post.sharesCount ?? 0);
  const plural = (n: number) => (n === 1 ? "" : "s");

  // UX: hide zero counters; the row collapses entirely when all are zero.
  const stats: { n: number; word: string }[] = (
    [
      { n: likes, word: "like" },
      { n: comments, word: "comment" },
      { n: saves, word: "save" },
      { n: shares, word: "share" },
    ] as { n: number; word: string }[]
  ).filter((s) => s.n > 0);

  // ---- menu card position from the measured dots rect ----
  let menuLeft = 0;
  let menuTop = 0;
  if (anchor) {
    // right edge of the card snaps to the right edge of the dots (=> "right side
    // of that post"); clamped so it never leaves the screen horizontally.
    menuLeft = anchor.x + anchor.w - MENU_CARD_W;
    menuLeft = Math.max(
      MENU_MARGIN,
      Math.min(menuLeft, winW - MENU_CARD_W - MENU_MARGIN),
    );
    // default: hang BELOW the dots; flip ABOVE if it would overflow the bottom.
    menuTop = anchor.y + anchor.h + MENU_GAP;
    const bottomLimit = winH - insets.bottom - MENU_MARGIN;
    if (menuTop + MENU_CARD_H > bottomLimit) {
      menuTop = anchor.y - MENU_CARD_H - MENU_GAP;
      if (menuTop < MENU_MARGIN) menuTop = MENU_MARGIN;
    }
  }

  const startEdit = () => {
    setMenuOpen(false);
    setAnchor(null);
    setEditText(post?.content || "");
    setEditing(true);
  };
  const cancelEdit = () => {
    setEditing(false);
    setEditText(post?.content || "");
  };
  const saveEdit = async () => {
    const t = (editText || "").trim();
    if (!t) {
      toast.error("Post content cannot be empty"); // stay in edit mode (web parity)
      return;
    }
    setSaving(true);
    const ok = await onEditPost(post._id, t);
    setSaving(false);
    if (ok) setEditing(false); // on failure keep the typed text for retry
  };
  const askDelete = () => {
    setMenuOpen(false);
    setAnchor(null);
    setConfirmDelete(true);
  };
  const doDelete = async () => {
    setDeleting(true);
    const ok = await onDeletePost(post._id);
    if (ok) return; // card unmounts on success; skip post-unmount state writes
    setDeleting(false);
    setConfirmDelete(false);
  };

  return (
    <View style={st.card}>
      <View style={st.authorRow}>
        <TouchableOpacity
          onPress={() => canOpenAuthor && onAuthorPress(String(authorId))}
          disabled={!canOpenAuthor}
        >
          <RemoteImage
            source={avatarSource as any}
            style={st.avatar}
            resizeMode="cover"
          />
        </TouchableOpacity>

        <View style={{ flex: 1 }}>
          <Text style={st.name}>{post.author?.name || "Unknown"}</Text>
          <Text style={st.meta} numberOfLines={1}>
            {post.author?.occupation || ""}
            {post.isEdited ? " · edited" : ""}
          </Text>
        </View>

        {canManage && !editing && (
          // collapsable={false} => keep the native node so measureInWindow works
          <View ref={dotsRef} collapsable={false}>
            <TouchableOpacity
              onPress={openMenu}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Post options"
            >
              <Ionicons
                name="ellipsis-horizontal"
                size={22}
                color={colors.subtext}
              />
            </TouchableOpacity>
          </View>
        )}
      </View>

      {/* body: inline edit form OR content text (web parity) */}
      {editing ? (
        <View style={st.editForm}>
          <TextInput
            style={st.editInput}
            value={editText}
            onChangeText={(v) => setEditText(v.slice(0, CONTENT_MAX))}
            maxLength={CONTENT_MAX}
            multiline
            textAlignVertical="top"
            editable={!saving}
            accessibilityLabel="Edit post content"
          />
          <View style={st.editActions}>
            <TouchableOpacity
              style={st.editCancel}
              onPress={cancelEdit}
              disabled={saving}
              accessibilityRole="button"
            >
              <Text style={st.editCancelTxt}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[st.editSave, saving && st.editSaveOff]}
              onPress={saveEdit}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel="Save post edit"
            >
              <Text style={st.editSaveTxt}>{saving ? "Saving…" : "Save"}</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        !!post.content && <Text style={st.content}>{post.content}</Text>
      )}

      {single && (
        <TouchableOpacity
          activeOpacity={0.9}
          onPress={() => setLightboxIndex(0)}
          accessibilityLabel="Open image full screen"
        >
          <RemoteImage
            source={{ uri: single.uri }}
            style={{
              width: contentW,
              height: singleH,
              borderRadius: 12,
              backgroundColor: colors.inputFill,
            }}
            resizeMode="cover"
            recyclingKey={`${post._id}-single`}
            onError={() => {
              if (DEV)
                console.warn(
                  "[PostCard] fail single:",
                  single.uri.slice(0, 110),
                );
              setFailed((f) => ({ ...f, [single.uri]: true }));
            }}
          />
        </TouchableOpacity>
      )}

      {grid.length > 0 && (
        <View style={st.grid}>
          {grid.map((img, i) => (
            <View key={`${img.uri}-${i}`} style={{ width: colW }}>
              <TouchableOpacity
                activeOpacity={0.9}
                onPress={() => setLightboxIndex(i)}
                accessibilityLabel={`Open image ${i + 1} full screen`}
              >
                <RemoteImage
                  source={{ uri: img.uri }}
                  style={{
                    width: colW,
                    height: cellH(img),
                    borderRadius: 12,
                    backgroundColor: colors.inputFill,
                  }}
                  resizeMode="cover"
                  recyclingKey={`${post._id}-${i}`}
                  onError={() => {
                    if (DEV)
                      console.warn(
                        "[PostCard] fail grid:",
                        img.uri.slice(0, 110),
                      );
                    setFailed((f) => ({ ...f, [img.uri]: true }));
                  }}
                />
              </TouchableOpacity>
              {i === 3 && remaining > 0 && (
                <View
                  style={[st.overlay, { height: cellH(img) }]}
                  pointerEvents="none"
                >
                  <Text style={st.overlayTxt}>+{remaining}</Text>
                </View>
              )}
            </View>
          ))}
        </View>
      )}

      {/* LIVE STATS ROW — only NON-ZERO counters (zeros hidden; row collapses) */}
      {stats.length > 0 && (
        <View style={st.statsRow}>
          {stats.map((s) => (
            <Text key={s.word} style={st.statTxt}>
              <Text style={st.statNum}>{s.n}</Text> {s.word}
              {plural(s.n)}
            </Text>
          ))}
        </View>
      )}

      <View style={st.footer}>
        <TouchableOpacity
          style={st.act}
          onPress={() => onToggleLike(post._id)}
          accessibilityRole="button"
          accessibilityState={{ selected: post.isLiked }}
        >
          <Ionicons
            name={post.isLiked ? "heart" : "heart-outline"}
            size={20}
            color={post.isLiked ? "#ec4899" : colors.subtext}
          />
          <Text style={[st.actTxt, post.isLiked && st.actLiked]}>
            {post.isLiked ? "Liked" : "Like"}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={st.act}
          onPress={() => onOpenComments(post)}
          accessibilityRole="button"
        >
          <Ionicons
            name="chatbubble-outline"
            size={19}
            color={colors.subtext}
          />
          <Text style={st.actTxt}>Comment</Text>
        </TouchableOpacity>

        {/* SAVE — web parity */}
        <TouchableOpacity
          style={st.act}
          onPress={() => onToggleSave(post._id)}
          accessibilityRole="button"
          accessibilityState={{ selected: isSaved }}
          accessibilityLabel={isSaved ? "Unsave post" : "Save post"}
        >
          <Ionicons
            name={isSaved ? "bookmark" : "bookmark-outline"}
            size={19}
            color={isSaved ? colors.iconTint : colors.subtext}
          />
          <Text style={[st.actTxt, isSaved && st.actSaved]}>
            {isSaved ? "Saved" : "Save"}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={st.act}
          onPress={() => onShare(post._id)}
          accessibilityRole="button"
          accessibilityLabel="Share post"
        >
          <Ionicons
            name="share-social-outline"
            size={19}
            color={colors.subtext}
          />
          <Text style={st.actTxt}>Share</Text>
        </TouchableOpacity>
      </View>

      <PostLightbox
        visible={lightboxIndex !== null}
        photos={visibleImages.map((v) => ({ uri: v.uri }))}
        initialIndex={lightboxIndex ?? 0}
        onClose={() => setLightboxIndex(null)}
      />

      {/* owner-only action menu: backdrop + card are SIBLINGS so a tap on the
          card's empty padding does NOT close it; only a tap outside does. The
          card is absolutely positioned at the MEASURED dots rect (right-aligned,
          bottom-flipped, screen-clamped) => it sits on the post, not the screen top. */}
      <Modal
        visible={menuOpen}
        transparent
        animationType="fade"
        onRequestClose={closeMenu}
        statusBarTranslucent
      >
        <View style={st.menuLayer}>
          <TouchableOpacity
            style={st.menuBackdrop}
            activeOpacity={1}
            onPress={closeMenu}
            accessibilityLabel="Close menu"
          />
          {anchor && (
            <View
              style={[
                st.menuCard,
                { left: menuLeft, top: menuTop, width: MENU_CARD_W },
              ]}
            >
              <TouchableOpacity
                style={st.menuRow}
                onPress={startEdit}
                accessibilityRole="button"
                accessibilityLabel="Edit post"
              >
                <Ionicons
                  name="pencil-outline"
                  size={18}
                  color={colors.heading}
                />
                <Text style={st.menuRowTxt}>Edit</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={st.menuRow}
                onPress={askDelete}
                accessibilityRole="button"
                accessibilityLabel="Delete post"
              >
                <Ionicons
                  name="trash-outline"
                  size={18}
                  color={colors.danger}
                />
                <Text style={[st.menuRowTxt, { color: colors.danger }]}>
                  Delete
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </Modal>

      <ConfirmDialog
        visible={confirmDelete}
        title="Delete this post?"
        message="This post and all its comments will be permanently removed. This action cannot be undone."
        confirmText="Delete"
        cancelText="Cancel"
        danger
        onConfirm={doDelete}
        onCancel={() => {
          if (!deleting) setConfirmDelete(false);
        }}
      />
    </View>
  );
}

const st = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.card,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    gap: 10,
    ...cardShadow,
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
  // inline edit
  editForm: { gap: 8 },
  editInput: {
    backgroundColor: colors.inputFill,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: radius.field,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14.5,
    lineHeight: 21,
    color: colors.heading,
    minHeight: 80,
    maxHeight: 200,
  },
  editActions: { flexDirection: "row", justifyContent: "flex-end", gap: 10 },
  editCancel: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.button,
    backgroundColor: colors.inputFill,
  },
  editCancelTxt: { color: colors.subtext, fontWeight: "700", fontSize: 13 },
  editSave: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: radius.button,
    backgroundColor: colors.iconTint,
  },
  editSaveOff: { opacity: 0.6 },
  editSaveTxt: { color: "#fff", fontWeight: "800", fontSize: 13 },
  // images
  grid: { flexDirection: "row", flexWrap: "wrap", gap: GAP },
  overlay: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(15,23,42,0.55)",
    alignItems: "center",
    justifyContent: "center",
    borderBottomLeftRadius: 12,
    borderBottomRightRadius: 12,
  },
  overlayTxt: { color: "#fff", fontWeight: "800", fontSize: 16 },
  // stats
  statsRow: { flexDirection: "row", flexWrap: "wrap", gap: 14, paddingTop: 2 },
  statTxt: { fontSize: 12.5, color: colors.subtext, fontWeight: "600" },
  statNum: { color: colors.heading, fontWeight: "800" },
  // footer
  footer: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderTopColor: colors.inputBorder,
    paddingTop: 10,
    justifyContent: "space-around",
  },
  act: { flexDirection: "row", alignItems: "center", gap: 6 },
  actTxt: { fontSize: 13, color: colors.subtext, fontWeight: "600" },
  actLiked: { color: "#ec4899", fontWeight: "700" },
  actSaved: { color: colors.iconTint, fontWeight: "700" },
  // owner menu (measured anchoring)
  menuLayer: { flex: 1 },
  menuBackdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  menuCard: {
    position: "absolute",
    backgroundColor: colors.card,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    paddingVertical: 6,
    ...cardShadow,
  },
  menuRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  menuRowTxt: { fontSize: 14, fontWeight: "700", color: colors.heading },
});
