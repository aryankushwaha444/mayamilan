// src/api/posts.ts
import { api } from "./client";

export interface FeedPostImage {
  url: string;
  publicId?: string;
  width?: number;
  height?: number;
  aspectRatio?: number;
}

export interface FeedPost {
  _id: string;
  author: {
    _id: string;
    name: string;
    photos?: Array<{ url: string; isPrimary?: boolean }>;
    occupation?: string;
    isVerified?: boolean;
  };
  content: string;
  // SERVER TRUTH (server/models/Post.js): images are OBJECTS, not strings.
  images?: FeedPostImage[];
  likesCount?: number;
  savesCount?: number;
  commentsCount?: number;
  sharesCount?: number;
  isLiked?: boolean;
  isSaved?: boolean;
  isEdited?: boolean;
  editedAt?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface FeedComment {
  _id: string;
  // server Comment model field is `content` (web addComment posts { content })
  content: string;
  author?: { _id: string; name: string; photos?: Array<{ url: string }> };
  user?: { _id: string; name: string; photos?: Array<{ url: string }> };
  createdAt: string;
}

// GET /api/posts/:id  (server/routes/post.routes.js, under protect)
export async function fetchPostById(postId: string): Promise<any> {
  const { data } = await api.get(`/api/posts/${postId}`);
  return data;
}

// GET /api/posts/:id/comments
export async function fetchPostComments(
  postId: string,
  page = 1,
  limit = 50,
): Promise<any> {
  const { data } = await api.get(`/api/posts/${postId}/comments`, {
    params: { page, limit },
  });
  return data;
}

// web getFeed(page,limit) => parity; backend already accepts limit.
export async function fetchFeedPosts(
  page = 1,
  limit = 20,
): Promise<{ posts: FeedPost[]; total: number }> {
  const { data } = await api.get("/api/posts", { params: { page, limit } });
  return data;
}
export interface PostFilePart {
  uri: string;
  name?: string;
  type?: string;
}

export async function createFeedPost(
  content: string,
  files: { uri: string; name: string; type: string }[] = [],
): Promise<any> {
  const fd = new FormData();
  fd.append("content", typeof content === "string" ? content : "");

  for (const f of Array.isArray(files) ? files : []) {
    if (!f || typeof f.uri !== "string" || !f.uri) continue; // skip unusable asset
    const type = typeof f.type === "string" && f.type ? f.type : "image/jpeg";
    const name =
      typeof f.name === "string" && f.name ? f.name : `image-${Date.now()}.jpg`;
    // OBJECT value (not the string uri) + filename 3rd arg = a real file part.
    fd.append("images", { uri: f.uri, type, name } as any, name);
  }

  const { data } = await api.post("/api/posts", fd, {
    headers: { "Content-Type": "multipart/form-data" },
    transformRequest: [(d: any) => d], // Killer-A defense (transformRequest path)
  });

  const payload: any = data?.data ?? data;
  // "200-but-failed" API style -> convert to a thrown error so the UI shows truth.
  if (payload && payload.success === false) {
    const err: any = new Error(
      typeof payload.message === "string" ? payload.message : "Create failed",
    );
    err.response = { status: payload.status ?? 400, data: payload };
    throw err;
  }
  return payload;
}

export async function togglePostLike(postId: string) {
  const { data } = await api.post(`/api/posts/${postId}/like`);
  return data;
}

// FIX (was { text } => empty comment / 400 against the Comment model's `content` field).
// Mirrors web addComment(postId, content) => { content }. Param renamed text->content; callers
// pass positionally so FeedScreen's addPostComment(pid, text) is unaffected.
export async function addPostComment(postId: string, content: string) {
  const { data } = await api.post(`/api/posts/${postId}/comments`, { content });
  return data;
}

export async function togglePostSave(postId: string) {
  const { data } = await api.post(`/api/posts/${postId}/save`);
  return data;
}

// GET the current user's saved posts. Path follows THIS file's convention (/api/posts/...); web's
// postService.getSavedPosts() returned { posts } and the server PostSave model + {user:1,createdAt:-1}
// index order them newest-save-first. CONFIRM the exact sub-path vs server/routes/post.routes.js (it
// could be /api/posts/saved vs /api/saved vs /api/users/me/saved) — a wrong one 404s LOUDLY (the
// screen's error banner), never a silent empty list. Envelope is read defensively (data?.data ?? data)
// exactly like createFeedPost above, so {posts} or {data:{posts}} or a bare array all work.
export async function getSavedPosts(
  page = 1,
  limit = 20,
): Promise<{ posts: FeedPost[]; total: number }> {
  const { data } = await api.get("/api/posts/saved", { params: { page, limit } });
  const d: any = (data as any)?.data ?? data;
  const posts = Array.isArray(d?.posts) ? d.posts : Array.isArray(d) ? d : [];
  const total = Number(d?.total ?? posts.length) || posts.length;
  return { posts, total };
}

// NEW — shapes read verbatim off web postService (#1), not guessed.
export async function getShareTargets(): Promise<any> {
  const { data } = await api.get("/api/posts/share-targets");
  return data;
}
export async function sharePost(postId: string, userIds: string[]) {
  const { data } = await api.post(`/api/posts/${postId}/share`, { userIds });
  return data;
}

export async function editFeedPost(
  postId: string,
  content: string,
): Promise<any> {
  const { data } = await api.put(`/api/posts/${encodeURIComponent(postId)}`, {
    content,
  });
  return data?.data ?? data;
}

export async function deleteFeedPost(postId: string): Promise<any> {
  const { data } = await api.delete(`/api/posts/${encodeURIComponent(postId)}`);
  return data?.data ?? data;
}
