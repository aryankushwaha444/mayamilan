// src/components/ui/Loader.tsx
//
// Web-parity branded loader (client/src/components/Loader.jsx + loader.css), rebuilt with RN
// primitives only — no new native dependency. Mirrors the web contract:
//   variant "spinner" (gradient heart-pulse badge + 2 staggered expanding rings + 3 bouncing dots
//   + text/subtitle), "skeleton" (shimmer bars), "dots" (dots only); full vs inline; a 30s timeout
//   that flips to a "taking longer" alert with an optional Retry; and prefers-reduced-motion support
//   (rings hidden, everything static) via AccessibilityInfo.
//
// Backward-compat: the previous mobile props were { fullScreen?, size? }. They are kept as aliases
// (full ?? fullScreen; a legacy size-only caller defaults to inline, not a giant full-screen card),
// so existing imports keep compiling. The DEFAULT EXPORT name/shape is unchanged, so the ui barrel
// that re-exports this file needs no edit.
//
// NOTE on the web's timeout Retry: web did window.location.reload(). RN has no page reload, so the
// mobile stand-in is the caller-provided onRetry (re-fire the in-flight fetch). Without onRetry the
// timeout still surfaces the warning (better than a silent infinite spinner) but shows no button.
import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  Animated,
  Easing,
  TouchableOpacity,
  AccessibilityInfo,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { colors } from "../../theme";

// Exact brand hexes from the web loader.css (#ec4899 / #f43f5e) so the badge matches the web pixel-for-pixel.
const PINK = "#ec4899";
const PINK2 = "#f43f5e";

export type LoaderProps = {
  /** "spinner" (default, branded heart+dots) | "skeleton" | "dots". */
  variant?: "spinner" | "skeleton" | "dots";
  /** Centered full-screen block (default true). false => compact inline. */
  full?: boolean;
  /** Legacy alias of `full` (old mobile prop). */
  fullScreen?: boolean;
  /** Visible label (full mode) / accessibility label (always). */
  text?: string;
  /** Secondary line, full mode only. */
  subtitle?: string;
  /** Ionicons glyph for the badge (web's bi-heart-fill => "heart"; web Discover used "compass"). */
  icon?: keyof typeof Ionicons.glyphMap;
  /** Ms before the stuck-loader warning; 0 disables. Default 30000 (web parity). Only applies to full+spinner. */
  timeout?: number;
  /** Fired when the timeout trips (web parity hook). */
  onTimeout?: () => void;
  /** Mobile stand-in for web's reload on the timeout Retry button. Button hidden if omitted. */
  onRetry?: () => void;
  retryLabel?: string;
  /** Legacy prop (old ActivityIndicator size). A size-only caller defaults to inline. */
  size?: "small" | "large";
};

export default function Loader({
  variant = "spinner",
  full,
  fullScreen,
  text = "Loading",
  subtitle = "",
  icon = "heart",
  timeout = 30000,
  onTimeout,
  onRetry,
  retryLabel = "Retry",
  size,
}: LoaderProps) {
  // full ?? fullScreen ?? (legacy size-only caller => inline, else full)
  const isFull = full ?? fullScreen ?? (size ? false : true);

  const [reduced, setReduced] = useState(false);
  const [timedOut, setTimedOut] = useState(false);

  // Animated drivers (persist across renders). All animate transform/opacity => useNativeDriver.
  // Animated.Value is USED during render (interpolate/style), so per the useRef doc it belongs in
  // state, not a ref read in render. Lazy initializer => constructed exactly once on mount; the
  // reference is stable across renders and the native driver still mutates it outside React.
  const [heartScale] = useState(() => new Animated.Value(1)); // heartPulse 1 -> 1.08 -> 1 (1.4s)
  const [ringPhase] = useState(() => new Animated.Value(0)); // 0 -> 1 over 2s, drives both rings staggered
  const [dotsPhase] = useState(() => new Animated.Value(0)); // 0 -> 1 over 1.2s, drives the 3 dots
  const [shimmer] = useState(() => new Animated.Value(0.45)); // skeleton opacity pulse

  // ── prefers-reduced-motion (web matchMedia parity) ──
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => {
      if (alive) setReduced(!!v);
    });
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", (v) =>
      setReduced(!!v),
    );
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);

  // Reset a stale timeout warning when the loader is repurposed (web relied on remount; mobile may reuse).
  useEffect(() => {
    setTimedOut(false);
  }, [isFull, variant, text]);

  // ── 30s stuck-loader warning (web gated it on `full`; skeleton/dots return early so no timer) ──
  useEffect(() => {
    if (!isFull || variant !== "spinner" || timeout <= 0) return;
    const t = setTimeout(() => {
      setTimedOut(true);
      onTimeout?.();
    }, timeout);
    return () => clearTimeout(t);
  }, [isFull, variant, timeout, onTimeout]);

  // ── animation loops: each variant drives ONLY its own loops; reduced motion (and, for the
  //    spinner, the stuck-timeout) freeze everything. Computed as three INDEPENDENT booleans and
  //    dispatched via an else-if chain — NOT a single early-return guard. (The previous `moving`
  //    guard was an alias for "variant is spinner|dots", so TS narrowed `variant` after its
  //    `if (!moving) return;` and flagged the later `variant === "skeleton"` as TS2367; worse, at
  //    runtime that same guard stranded the skeleton branch so its shimmer NEVER started — a real
  //    web-parity bug the type error was exposing. This structure fixes both.) ──
  useEffect(() => {
    const heartLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(heartScale, {
          toValue: 1.08,
          duration: 700,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(heartScale, {
          toValue: 1,
          duration: 700,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    const ringLoop = Animated.loop(
      Animated.timing(ringPhase, {
        toValue: 1,
        duration: 2000,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    const dotsLoop = Animated.loop(
      Animated.timing(dotsPhase, {
        toValue: 1,
        duration: 1200,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    const shimmerLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(shimmer, {
          toValue: 0.85,
          duration: 750,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(shimmer, {
          toValue: 0.45,
          duration: 750,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );

    // Independent per-variant gates. The spinner's pulse is identical full/inline (the old
    // `(spinner && isFull) || (spinner && !isFull)` reduced to just `spinner`), so `isFull` is no
    // longer referenced here and is dropped from the deps to keep exhaustive-deps honest.
    const animateSpinner = !reduced && !timedOut && variant === "spinner";
    const animateDots = !reduced && !timedOut && variant === "dots";
    const animateSkeleton = !reduced && variant === "skeleton"; // skeleton has no timeout UI (web parity)

    const loops: { start: () => void; stop: () => void }[] = [];
    if (animateSpinner) {
      loops.push(heartLoop, ringLoop, dotsLoop);
    } else if (animateDots) {
      loops.push(dotsLoop);
    } else if (animateSkeleton) {
      loops.push(shimmerLoop);
    }

    if (loops.length === 0) {
      // Rest state: park every driver neutral so a frozen / reduced-motion loader looks static,
      // not stuck mid-frame. (Untouched drivers aren't rendered by the active variant anyway.)
      heartScale.setValue(1);
      ringPhase.setValue(0);
      dotsPhase.setValue(0);
      shimmer.setValue(0.45);
      return;
    }

    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [reduced, timedOut, variant, heartScale, ringPhase, dotsPhase, shimmer]);

  // ── derived transforms (stagger via windowed interpolate off one shared phase, like CSS animation-delay) ──
  // ring1 expands during phase [0,0.5]; ring2 during [0.5,1] => the 1s offset on a 2s cycle (web parity).
  const ring1Scale = ringPhase.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0.6, 1.7, 1.7],
  });
  const ring1Op = ringPhase.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0.55, 0, 0],
  });
  const ring2Scale = ringPhase.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0.6, 0.6, 1.7],
  });
  const ring2Op = ringPhase.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0, 0.55, 0],
  });
  // dots: each bounces in a 0.3-wide slice starting at i*0.125 (web 0.15s stagger on 1.2s).
  const dotTy = (i: number) => {
    const s = i * 0.125;
    return dotsPhase.interpolate({
      inputRange: [s, s + 0.15, s + 0.3],
      outputRange: [0, -6, 0],
    });
  };

  const iconSize = isFull ? 28 : 20;
  const badgeSize = isFull ? 56 : 40;
  const iconBox = isFull ? 80 : 56;
  const dotSize = isFull ? 6 : 5;

  // ── SKELETON variant (shimmer bars; no timeout UI, like web) ──
  if (variant === "skeleton") {
    return (
      <View
        style={[styles.skeleton, !isFull && styles.skeletonInline]}
        accessibilityRole="text"
        accessibilityLabel={text}
      >
        <Animated.View
          style={[styles.skLine, styles.skTitle, { opacity: shimmer }]}
        />
        <Animated.View
          style={[styles.skLine, styles.skText, { opacity: shimmer }]}
        />
        <Animated.View
          style={[styles.skLine, styles.skTextShort, { opacity: shimmer }]}
        />
        <Text style={styles.srOnly}>Loading…</Text>
      </View>
    );
  }

  // ── DOTS-only variant ──
  if (variant === "dots") {
    return (
      <View
        style={styles.dotsOnly}
        accessibilityRole="text"
        accessibilityLabel={text}
        accessibilityLiveRegion="polite"
      >
        <View style={styles.dotsRow}>
          {[0, 1, 2].map((i) => (
            <Animated.View
              key={i}
              style={[
                styles.dot,
                {
                  width: dotSize,
                  height: dotSize,
                  transform: [{ translateY: reduced ? 0 : dotTy(i) }],
                },
              ]}
            />
          ))}
        </View>
        <Text style={styles.srOnly}>{text}</Text>
      </View>
    );
  }

  // ── SPINNER variant: timeout alert state overrides the animation (web parity) ──
  if (timedOut) {
    return (
      <View
        style={[styles.wrap, isFull ? styles.full : styles.inline]}
        accessibilityRole="alert"
        accessibilityLiveRegion="assertive"
        accessibilityLabel={`${text}: taking longer than expected`}
      >
        <View style={styles.content}>
          <View
            style={[styles.timeoutIcon, { width: iconBox, height: iconBox }]}
          >
            <Ionicons
              name="alert-circle"
              size={iconSize + 4}
              color={colors.danger}
            />
          </View>
          <Text style={styles.text}>Taking longer than expected</Text>
          <Text style={styles.subtitle}>
            Please check your connection and try again
          </Text>
          {onRetry ? (
            <TouchableOpacity
              style={styles.retryBtn}
              onPress={onRetry}
              accessibilityRole="button"
              accessibilityLabel={retryLabel}
            >
              <Ionicons name="refresh" size={14} color={colors.iconTint} />
              <Text style={styles.retryText}>{retryLabel}</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    );
  }

  // ── SPINNER variant: normal branded state ──
  return (
    <View
      style={[styles.wrap, isFull ? styles.full : styles.inline]}
      accessibilityRole="text"
      accessibilityLiveRegion="polite"
      accessibilityLabel={text}
    >
      <View style={styles.content}>
        {/* heart badge + expanding rings (rings hidden under reduced motion, like web's opacity:0 base) */}
        <View style={[styles.iconBox, { width: iconBox, height: iconBox }]}>
          {!reduced && (
            <>
              <Animated.View
                style={[
                  styles.ring,
                  { transform: [{ scale: ring1Scale }], opacity: ring1Op },
                ]}
              />
              <Animated.View
                style={[
                  styles.ring,
                  { transform: [{ scale: ring2Scale }], opacity: ring2Op },
                ]}
              />
            </>
          )}
          <Animated.View style={{ transform: [{ scale: heartScale }] }}>
            <LinearGradient
              colors={[PINK, PINK2]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={[styles.badge, { width: badgeSize, height: badgeSize }]}
            >
              <Ionicons name={icon} size={iconSize} color="#fff" />
            </LinearGradient>
          </Animated.View>
        </View>

        {/* bouncing dots */}
        <View style={styles.dotsRow}>
          {[0, 1, 2].map((i) => (
            <Animated.View
              key={i}
              style={[
                styles.dot,
                {
                  width: dotSize,
                  height: dotSize,
                  transform: [{ translateY: reduced ? 0 : dotTy(i) }],
                },
              ]}
            />
          ))}
        </View>

        {isFull ? (
          <>
            <Text style={styles.text}>{text}</Text>
            {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
          </>
        ) : (
          <Text style={styles.srOnly}>{text}</Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: "center", justifyContent: "center" },
  full: {
    minHeight: "60%",
    width: "100%",
    backgroundColor: colors.pageBg,
    paddingVertical: 32,
  },
  inline: { paddingVertical: 20, paddingHorizontal: 16 },
  content: { alignItems: "center", gap: 12 },
  iconBox: {
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  badge: {
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: PINK,
    shadowOpacity: 0.4,
    shadowRadius: 15,
    shadowOffset: { width: 0, height: 10 },
    elevation: 8,
  },
  ring: {
    position: "absolute",
    width: 56,
    height: 56,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: PINK,
  },
  dotsRow: { flexDirection: "row", gap: 6, marginTop: 2 },
  dot: { borderRadius: 999, backgroundColor: PINK },
  text: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.heading,
    letterSpacing: -0.2,
    textAlign: "center",
  },
  subtitle: {
    fontSize: 14,
    color: colors.subtext,
    textAlign: "center",
    marginTop: -6,
  },
  timeoutIcon: { alignItems: "center", justifyContent: "center" },
  retryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 4,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.iconTint,
  },
  retryText: { color: colors.iconTint, fontWeight: "700", fontSize: 13 },
  // skeleton
  skeleton: { padding: 16, gap: 8, width: "100%" },
  skeletonInline: { paddingVertical: 12 },
  skLine: { borderRadius: 4, backgroundColor: colors.inputFill },
  skTitle: { height: 22, width: "60%" },
  skText: { height: 14, width: "100%" },
  skTextShort: { height: 14, width: "40%" },
  // dots-only
  dotsOnly: { alignItems: "center", paddingVertical: 8 },
  // screen-reader-only (rendered but visually collapsed) for inline/aux labels
  srOnly: {
    position: "absolute",
    width: 1,
    height: 1,
    overflow: "hidden",
    opacity: 0,
  },
});
