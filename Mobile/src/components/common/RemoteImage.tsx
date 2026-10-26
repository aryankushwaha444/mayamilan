// src/components/common/RemoteImage.tsx
//
// Safe remote image renderer.
//
// WHY THIS EXISTS:
// - React Native <Image> can silently fail on some iOS PNG/ICC images.
// - expo-image has a stronger native image pipeline.
// - If expo-image native module is missing or throws, this falls back safely.
// - It never renders raw strings outside <Text>.

import React, { Component, ReactNode } from "react";
import { Image as RNImage, StyleProp, ImageStyle } from "react-native";

import * as ExpoImageModule from "expo-image";

const ExpoImageComp: any = (ExpoImageModule as any)?.Image ?? null;

type Source = number | string | { uri?: string } | null | undefined;

type ResizeMode = "cover" | "contain" | "stretch" | "center";

interface Props {
  source: Source;
  style?: StyleProp<ImageStyle>;
  resizeMode?: ResizeMode;
  recyclingKey?: string;
  transition?: number;
  onError?: any;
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
    if (typeof __DEV__ !== "undefined" && __DEV__) {
      console.warn(
        "[RemoteImage] expo-image failed, falling back to RN Image:",
        error?.message || error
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
  transition = 120,
  onError,
}: Props) {
  // Bundled require() images must use RN Image.
  if (typeof source === "number") {
    return (
      <RNImage
        source={source}
        style={style}
        resizeMode={resizeMode}
        onError={onError}
      />
    );
  }

  const uri = getUri(source);

  if (!uri) return null;

  const rnFallback = (
    <RNImage
      source={{ uri }}
      style={style}
      resizeMode={resizeMode}
      onError={onError}
    />
  );

  if (!ExpoImageComp) return rnFallback;

  return (
    <ImageErrorBoundary fallback={rnFallback}>
      <ExpoImageComp
        source={{ uri }}
        style={style}
        contentFit={contentFitFor(resizeMode)}
        transition={transition}
        recyclingKey={recyclingKey}
        onError={onError}
      />
    </ImageErrorBoundary>
  );
}
