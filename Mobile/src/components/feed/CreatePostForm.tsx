// src/components/feed/CreatePostForm.tsx
//
// Composer. Web parity (client/src/components/CreatePost.jsx) + the two mobile
// upload fixes:
//   * picker forced to format:'jpeg'  -> iOS HEIC is converted at pick time, so the
//     server never silent-skips a heic part (Cause 2). (Matches web, which always
//     re-encodes to JPEG via canvas; animated GIFs are flattened here too, exactly
//     like web's canvas compress.)
//   * files are handed to createFeedPost as {uri,type,name}; the multipart append
//     object-shape is enforced in api/posts.ts (Cause 1).
// Also: MAX_IMAGES raised 4 -> 5 (server + web allow 5; PostCard shows 4 + "+N"),
// and the submitted body preserves newlines (cleanPostBody) so mobile-authored
// posts store the same text web does.
//
// SECURITY / UX notes kept from the prior version:
//   * LOCAL previews render through the raw RN <Image> on purpose: isSafeMediaUrl
//     would (correctly) reject a non-https file:// uri and blank the user's own
//     picked file. The REMOTE gate lives at render time in PostCard; the upload
//     goes to OUR server (multipart), introducing no new media host.
//   * the header avatar is REMOTE and therefore goes through the same gated path
//     (authorAvatar -> avatarDeliveryUrl) as the rest of the app, with the bundled
//     fallback. No wildcard / no unsplash (KB: images.unsplash.com -> BRZ7.GAMES
//     Fortune-Tiger casino PWA), https + allowlist only.

import React, { useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Image,
  ActivityIndicator,
  StyleSheet,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import RemoteImage from "../common/RemoteImage";

import { colors, brand, radius, cardShadow } from "../../theme";
import { useAuth } from "../../context/AuthContext";
import { useAlert } from "../../context/AlertContext";
import { authorAvatar } from "./types";
import { avatarDeliveryUrl } from "../../utils/media";

// depth-2 (src/components/feed/) => 3 hops to Mobile/assets
const DEFAULT_AVATAR = require("../../../assets/default-avatar.png");

const MAX_CONTENT = 2000; // server Post.content maxlength
const MAX_IMAGES = 5; // server upload.array('images', 5) + web parity
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB, mirrors web
const ALLOWED_IMAGE_MIME = [
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
  "image/heif",
];

// Strip invisible/control chars but PRESERVE tab/newline/CR so multi-line posts
// store the same body web does (cleanText collapses whitespace -> wrong for body).
const BODY_CONTROL_RE =
  /[\u0000-\u0008\u000B-\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g;
export const cleanPostBody = (v: unknown, max = MAX_CONTENT): string =>
  typeof v === "string"
    ? v.replace(BODY_CONTROL_RE, "").trim().slice(0, max)
    : "";

// Crash-proof lazy picker (same pattern as the working ChatInputBar upload).
const getImagePicker = (): any => {
  try {
    return require("expo-image-picker");
  } catch {
    return null;
  }
};

export interface PickedFile {
  uri: string;
  name: string;
  type: string;
}
export interface ComposerPayload {
  content: string;
  files: PickedFile[];
}

interface Props {
  onSubmit: (payload: ComposerPayload) => void | Promise<void>;
  disabled?: boolean;
  placeholder?: string;
}

export default function CreatePostForm({
  onSubmit,
  disabled,
  placeholder,
}: Props) {
  const { user } = useAuth();
  const toast = useAlert();

  const [text, setText] = useState("");
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(false);

  const locked = !!disabled || busy;
  const body = cleanPostBody(text, MAX_CONTENT);
  const canSubmit = (body.length > 0 || files.length > 0) && !locked;
  const atMax = files.length >= MAX_IMAGES;

  const firstName = (user?.name || "").split(" ")[0] || "there";
  const ph = placeholder ?? `What's on your mind, ${firstName}?`;

  const avatarSource = (() => {
    const a = authorAvatar(user) as any;
    if (a && typeof a.uri === "string") {
      const d = avatarDeliveryUrl(a.uri);
      return d ? { uri: d } : a;
    }
    return typeof a === "number" ? a : DEFAULT_AVATAR;
  })();

  const pickImages = async () => {
    if (locked || atMax) return;
    try {
      const ImagePicker = getImagePicker();
      if (!ImagePicker) {
        toast.error(
          "Photo posts need a fresh native build. Run: npx expo run:ios",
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
        allowsMultipleSelection: true,
        // CAUSE-2 FIX: force JPEG so iOS HEIC is converted at pick time and the
        // server's fileFilter can never silent-skip a heic part. (quality applies
        // to jpeg; this also matches web, which always re-encodes to jpeg.)
        format: "jpeg",
        quality: 0.8,
      });
      if (result.canceled || !result.assets?.length) return;

      const room = MAX_IMAGES - files.length;
      const next: PickedFile[] = [];
      for (const a of result.assets) {
        if (next.length >= room) break;
        if (!a.uri) continue; // unusable asset
        const mime = (a.mimeType || "image/jpeg").toLowerCase();
        if (!ALLOWED_IMAGE_MIME.includes(mime)) {
          toast.error("Only JPG, PNG, WebP, GIF or HEIC images are allowed.");
          continue;
        }
        if (a.fileSize && a.fileSize > MAX_FILE_SIZE) {
          toast.error("Each image must be under 10 MB.");
          continue;
        }
        next.push({
          uri: a.uri,
          name: a.fileName || `image-${Date.now()}-${next.length}.jpg`,
          type: mime,
        });
      }
      if (next.length === 0) return;
      setFiles((prev) => [...prev, ...next].slice(0, MAX_IMAGES));
    } catch {
      toast.error("Could not attach the photo.");
    }
  };

  const removeFile = (uri: string) =>
    setFiles((prev) => prev.filter((f) => f.uri !== uri));

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    const snapshotText = text;
    const snapshotFiles = files;
    try {
      // send the newline-preserving body (NOT a whitespace-collapsed one)
      await onSubmit({ content: body, files });
      setText("");
      setFiles([]); // clear only on success; on error we restore the draft below
    } catch {
      setText(snapshotText);
      setFiles(snapshotFiles); // keep draft + picked images on failure
    } finally {
      setBusy(false);
    }
  };

  const showCounter = body.length > MAX_CONTENT * 0.8;
  const limitReached = body.length >= MAX_CONTENT;

  return (
    <View style={st.wrap}>
      {/* identity header (web parity: avatar + name) */}
      <View style={st.head}>
        <RemoteImage
          source={avatarSource as any}
          style={st.headAvatar}
          resizeMode="cover"
          fallbackSource={DEFAULT_AVATAR}
        />
        <View style={{ flex: 1 }}>
          <Text style={st.headName} numberOfLines={1}>
            {user?.name || "You"}
          </Text>
          <Text style={st.headSub}>Public post</Text>
        </View>
      </View>

      {/* body card with focus ring */}
      <View style={[st.bodyCard, focused && st.bodyCardFocus]}>
        <TextInput
          style={st.input}
          placeholder={ph}
          placeholderTextColor={colors.placeholder}
          value={text}
          onChangeText={(v) => setText(v.slice(0, MAX_CONTENT))}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          multiline
          maxLength={MAX_CONTENT}
          editable={!locked}
          textAlignVertical="top"
          accessibilityLabel="Post content"
        />
      </View>

      {/* image grid + inline add tile */}
      {(files.length > 0 || !atMax) && (
        <View style={st.grid}>
          {files.map((f) => (
            <View key={f.uri} style={st.thumbWrap}>
              {/* LOCAL preview rendered raw on purpose (see header note). */}
              <Image
                source={{ uri: f.uri }}
                style={st.thumb}
                resizeMode="cover"
              />
              <TouchableOpacity
                style={st.thumbRemove}
                onPress={() => removeFile(f.uri)}
                disabled={locked}
                accessibilityLabel="Remove image"
              >
                <Ionicons name="close" size={12} color="#fff" />
              </TouchableOpacity>
            </View>
          ))}
          {!atMax && (
            <TouchableOpacity
              style={st.addTile}
              onPress={pickImages}
              disabled={locked}
              accessibilityRole="button"
              accessibilityLabel="Add photo"
            >
              <Ionicons name="add" size={26} color={colors.subtext} />
              <Text style={st.addTxt}>Add</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* conditional char counter (web shows it only near the limit) */}
      {showCounter && (
        <Text style={[st.counter, limitReached && st.counterLimit]}>
          {body.length}/{MAX_CONTENT}
        </Text>
      )}

      {/* footer toolbar */}
      <View style={st.row}>
        <TouchableOpacity
          style={[st.ghostBtn, atMax && st.ghostBtnOff]}
          onPress={pickImages}
          disabled={locked || atMax}
          accessibilityRole="button"
          accessibilityLabel={
            atMax ? `Photo limit ${MAX_IMAGES} reached` : "Add photo"
          }
        >
          <Ionicons
            name="image-outline"
            size={18}
            color={atMax ? colors.placeholder : brand.from}
          />
          <Text style={[st.ghostTxt, atMax && st.ghostTxtOff]}>
            {files.length > 0
              ? `Photos ${files.length}/${MAX_IMAGES}`
              : "Photo"}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[st.postBtn, !canSubmit && st.postBtnDisabled]}
          onPress={submit}
          disabled={!canSubmit}
          accessibilityRole="button"
          accessibilityLabel="Publish post"
        >
          {busy ? (
            <>
              <ActivityIndicator size="small" color="#fff" />
              <Text style={st.postTxt}>Posting…</Text>
            </>
          ) : (
            <>
              <Text style={st.postTxt}>Post</Text>
            </>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { flex: 1, padding: 16, gap: 14 },

  head: { flexDirection: "row", alignItems: "center", gap: 12 },
  headAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.inputFill,
  },
  headName: { fontSize: 15, fontWeight: "800", color: colors.heading },
  headSub: { fontSize: 12, color: colors.subtext, marginTop: 1 },

  bodyCard: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: radius.card,
    paddingHorizontal: 14,
    paddingVertical: 12,
    ...cardShadow,
  },
  bodyCardFocus: { borderColor: brand.from },
  input: {
    minHeight: 150,
    fontSize: 15.5,
    lineHeight: 23,
    color: colors.heading,
    textAlignVertical: "top",
    padding: 0,
  },

  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  thumbWrap: {
    width: 96,
    height: 96,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: colors.inputFill,
    position: "relative",
  },
  thumb: { width: "100%", height: "100%" },
  thumbRemove: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center",
    justifyContent: "center",
  },
  addTile: {
    width: 96,
    height: 96,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: colors.inputBorder,
    backgroundColor: colors.inputFill,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  addTxt: { fontSize: 11, fontWeight: "700", color: colors.subtext },

  counter: {
    textAlign: "right",
    fontSize: 12,
    color: colors.subtext,
    marginTop: -4,
  },
  counterLimit: { color: colors.danger, fontWeight: "800" },

  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  ghostBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    backgroundColor: colors.card,
  },
  ghostBtnOff: { opacity: 0.6 },
  ghostTxt: { fontSize: 13, fontWeight: "700", color: colors.heading },
  ghostTxtOff: { color: colors.placeholder },

  postBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: brand.from,
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: radius.button,
    ...cardShadow,
  },
  postBtnDisabled: { opacity: 0.5 },
  postTxt: { color: "#fff", fontWeight: "800", fontSize: 14 },
});
