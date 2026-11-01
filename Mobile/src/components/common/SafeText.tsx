// src/components/common/SafeText.tsx
//
// Drop-in <Text> that can never receive an invalid child: every value is routed
// through toDisplayString (pure TS util) before render. Lives in a .tsx file
// because it returns JSX; the coercion logic itself stays in utils/safeRender.ts.
// No images, no network -> the resolveSafeMediaUrl/f_webp gate is not involved.

import React from "react";
import { Text, type TextStyle } from "react-native";

import { toDisplayString } from "../../utils/safeRender";

export default function SafeText({
  value,
  style,
  numberOfLines,
}: {
  value: unknown;
  style?: TextStyle;
  numberOfLines?: number;
}) {
  return (
    <Text style={style} numberOfLines={numberOfLines}>
      {toDisplayString(value)}
    </Text>
  );
}
