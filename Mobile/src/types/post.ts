// src/types/post.ts
export interface PostAttachment {
  url: string;
  type: "image" | "video" | "gif";
  publicId?: string;
  width?: number;
  height?: number;
}

// src/types/post.ts
// Aligned VERBATIM to server/models/Post.js + web client usage.
// Old shape (text/media) never existed on the wire and caused shape drift.

export interface PostImage {
  url: string;
  publicId?: string;
  width?: number;
  height?: number;
  aspectRatio?: number;
}

export interface PostAuthor {
  _id: string;
  name: string;
  photos?: Array<{ url: string; isPrimary?: boolean }>;
  occupation?: string;
  isVerified?: boolean;
}

export interface PostComment {
  _id: string;
  content: string; // server field name (NOT text)
  author?: PostAuthor;
  user?: PostAuthor;
  createdAt: string;
  deleted?: boolean;
}

export interface Post {
  _id: string;
  author: PostAuthor;
  content: string;
  images: PostImage[];
  likesCount: number;
  savesCount: number;
  commentsCount: number;
  sharesCount: number;
  isLiked?: boolean;
  isSaved?: boolean;
  isEdited?: boolean;
  editedAt?: string | null;
  createdAt: string;
  updatedAt?: string;
  deletedFor?: string[];
}
