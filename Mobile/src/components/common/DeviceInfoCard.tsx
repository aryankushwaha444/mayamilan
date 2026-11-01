// src/components/common/DeviceInfoCard.tsx
//
// Safe presentation of a device-descriptor object (the shape that crashed the
// Settings sheet: {browser,browserVersion,os,osVersion,deviceType,userAgent,label}).
// Renders label as the headline + per-field rows, ALL coerced via toDisplayString,
// so no non-primitive can ever reach a text child. No images, no network -> the
// resolveSafeMediaUrl/f_webp gate is not involved.

import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { colors, brand, radius, cardShadow } from "../../theme";
import { toDisplayString } from "../../utils/safeRender";

const FIELD_LABELS: Record<string, string> = {
  deviceType: "Device",
  os: "Operating system",
  osVersion: "OS version",
  browser: "Browser",
  browserVersion: "Browser version",
  userAgent: "User agent",
};
const ORDER = [
  "deviceType",
  "os",
  "osVersion",
  "browser",
  "browserVersion",
  "userAgent",
];

export default function DeviceInfoCard({
  info,
  title = "This device",
}: {
  info?: Record<string, unknown> | null;
  title?: string;
}) {
  if (!info || typeof info !== "object") return null;

  const headline =
    toDisplayString((info as any).label) ||
    toDisplayString((info as any).deviceType) ||
    "Device";

  const known = ORDER.filter((k) => k in (info as object));
  const extras = Object.keys(info as object).filter(
    (k) => !ORDER.includes(k) && k !== "label",
  );
  const rows = [...known, ...extras];

  return (
    <View style={st.card}>
      <View style={st.head}>
        <Ionicons name="phone-portrait-outline" size={16} color={brand.from} />
        <Text style={st.title}>{title}</Text>
      </View>

      <Text style={st.headline} numberOfLines={2}>
        {headline}
      </Text>

      {rows.map((k) => {
        const isUA = k === "userAgent";
        return (
          <View key={k} style={st.row}>
            <Text style={st.k}>{FIELD_LABELS[k] || k}</Text>
            <Text style={[st.v, isUA && st.mono]} numberOfLines={isUA ? 3 : 2}>
              {toDisplayString((info as any)[k], 0, isUA ? 240 : 120)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const st = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    padding: 16,
    gap: 8,
    ...cardShadow,
  },
  head: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { fontSize: 14, fontWeight: "800", color: colors.heading },
  headline: { fontSize: 15, fontWeight: "700", color: colors.heading },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
    paddingVertical: 4,
    borderTopWidth: 1,
    borderTopColor: colors.inputBorder,
  },
  k: {
    fontSize: 12.5,
    color: colors.subtext,
    fontWeight: "600",
    flexShrink: 0,
  },
  v: { fontSize: 13, color: colors.heading, textAlign: "right", flex: 1 },
  mono: { fontFamily: "monospace", fontSize: 11, color: colors.subtext },
});
