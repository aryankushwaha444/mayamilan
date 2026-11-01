// src/components/common/RemoteImage.tsx
//
// Safe remote image renderer, v5.
//
// - ALL hooks before any return (no "fewer hooks" crash).
// - transition={0}: no expo-image crossfade blank bug.
// - Delivery-variant chain (f_auto,q_auto -> original -> fl_strip_icc).
// - WATCHDOG: expo-image can fail SILENTLY (no onLoad, no onError) on assets
//   whose raw original iOS cannot decode. If neither callback fires within 5s,
//   we advance to the next variant instead of staying blank forever.
// - After all variants fail: fallbackSource (bundled avatar) or null.
// - DEV-only HEAD probe per active variant.

import React, {
  Component,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Image as RNImage, StyleProp, ImageStyle } from "react-native";

import * as ExpoImageModule from "expo-image";
import { deliveryVariants } from "../../utils/media";

const ExpoImageComp: any = (ExpoImageModule as any)?.Image ?? null;
const DEV = typeof __DEV__ !== "undefined" && __DEV__;

const WATCHDOG_MS = 5000;

type Source = number | string | { uri?: string } | null | undefined;
type ResizeMode = "cover" | "contain" | "stretch" | "center";

interface Props {
  source: Source;
  style?: StyleProp<ImageStyle>;
  resizeMode?: ResizeMode;
  recyclingKey?: string;
  onError?: any;
  fallbackSource?: Source;
}

class ImageErrorBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: any) {
    if (DEV) {
      console.warn(
        "[RemoteImage] expo-image threw, falling back to RN Image:",
        error?.message || error,
      );
    }
  }

  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}

function getUri(source: Source): string | null {
  if (typeof source === "string") {
    const s = source.trim();
    return s.length ? s : null;
  }
  if (source && typeof source === "object" && typeof source.uri === "string") {
    const s = source.uri.trim();
    return s.length ? s : null;
  }
  return null;
}

function contentFitFor(resizeMode: ResizeMode): string {
  if (resizeMode === "contain") return "contain";
  if (resizeMode === "stretch") return "fill";
  if (resizeMode === "center") return "none";
  return "cover";
}

export default function RemoteImage({
  source,
  style,
  resizeMode = "cover",
  recyclingKey,
  onError,
  fallbackSource = null,
}: Props) {
  // ── ALL HOOKS FIRST, UNCONDITIONAL ──
  const [failed, setFailed] = useState(false);
  const [variant, setVariant] = useState(0);
  const settledForRef = useRef<string | null>(null);

  const baseUri = getUri(source);

  const variants = useMemo(
    () => (baseUri ? deliveryVariants(baseUri) : []),
    [baseUri],
  );

  const uri = variants.length
    ? variants[Math.min(variant, variants.length - 1)]
    : null;

  useEffect(() => {
    setFailed(false);
    setVariant(0);
  }, [baseUri]);

  // DEV HEAD probe per active variant.
  useEffect(() => {
    if (!DEV || !uri) return;
    let cancelled = false;
    fetch(uri, { method: "HEAD" })
      .then((r) => {
        if (!cancelled)
          console.log("[RemoteImage] HEAD", r.status, uri.slice(0, 96));
      })
      .catch((e) => {
        if (!cancelled)
          console.warn(
            "[RemoteImage] HEAD failed",
            uri.slice(0, 96),
            e?.message || e,
          );
      });
    return () => {
      cancelled = true;
    };
  }, [uri]);

  const advance = useCallback(
    (reason: string) => {
      if (!uri) return;
      if (settledForRef.current === uri) return; // already settled this variant
      settledForRef.current = uri;

      if (DEV) console.warn(`[RemoteImage] ${reason}:`, uri.slice(0, 96));

      if (variant < variants.length - 1) {
        setVariant((v) => v + 1);
      } else {
        setFailed(true);
        onError?.();
      }
    },
    [uri, variant, variants.length, onError],
  );

  const handleLoad = useCallback(() => {
    if (!uri) return;
    settledForRef.current = uri; // cancel watchdog for this variant
    if (DEV)
      console.log(
        `[RemoteImage] loaded variant ${variant + 1}/${variants.length}:`,
        uri.slice(0, 96),
      );
  }, [uri, variant, variants.length]);

  const handleError = useCallback(() => {
    advance("error");
  }, [advance]);

  // WATCHDOG: silent decode failure => no onLoad/onError => advance anyway.
  useEffect(() => {
    if (!uri) return;
    const t = setTimeout(() => {
      if (settledForRef.current !== uri) {
        advance("watchdog timeout (silent failure)");
      }
    }, WATCHDOG_MS);
    return () => clearTimeout(t);
  }, [uri, advance]);

  // ── RENDER (after all hooks) ──

  if (typeof source === "number") {
    return <RNImage source={source} style={style} resizeMode={resizeMode} />;
  }

  const fallbackIsBundled = typeof fallbackSource === "number";
  const fallbackUri = getUri(fallbackSource);

  if (!uri || failed) {
    if (fallbackIsBundled) {
      return (
        <RNImage
          source={fallbackSource as number}
          style={style}
          resizeMode={resizeMode}
        />
      );
    }
    if (fallbackUri) {
      return (
        <RNImage
          source={{ uri: fallbackUri }}
          style={style}
          resizeMode={resizeMode}
        />
      );
    }
    return null;
  }

  const rnFallback = (
    <RNImage
      source={{ uri }}
      style={style}
      resizeMode={resizeMode}
      onError={handleError}
      onLoad={handleLoad}
    />
  );

  if (!ExpoImageComp) return rnFallback;

  return (
    <ImageErrorBoundary fallback={rnFallback}>
      <ExpoImageComp
        source={{ uri }}
        style={style}
        contentFit={contentFitFor(resizeMode)}
        transition={0}
        allowDownscaling
        recyclingKey={recyclingKey}
        onLoad={handleLoad}
        onError={handleError}
      />
    </ImageErrorBoundary>
  );
}
