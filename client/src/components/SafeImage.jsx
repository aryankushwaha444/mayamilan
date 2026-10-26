// client/src/components/SafeImage.jsx
//
// Renders only safe media URLs.
// If URL is unsafe or fails to load, falls back to DEFAULT_AVATAR.
// This prevents attacker-controlled image hosts and blank broken-image boxes.

import { useState } from "react";
import { isSafeMediaUrl, DEFAULT_AVATAR } from "../utils/mediaSecurity";

export default function SafeImage({
  src,
  alt = "",
  fallback = DEFAULT_AVATAR,
  onError,
  ...rest
}) {
  const [failed, setFailed] = useState(false);

  const safeSrc = !failed && isSafeMediaUrl(src) ? src : fallback;

  return (
    <img
      src={safeSrc}
      alt={alt}
      onError={(e) => {
        setFailed(true);
        onError?.(e);
      }}
      {...rest}
    />
  );
}
