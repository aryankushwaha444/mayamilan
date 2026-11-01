// src/components/auth/ReactivateModal.tsx
//
// React Native port of the reactivation modal in client/src/pages/Login.jsx.
// Presentational: the parent owns activating/error state and the async activate.
// Render-safety: numbers render as numbers (valid React children); every dynamic
// STRING goes through toDisplayString, so no server value can become an invalid
// child. Icons are valid Ionicons (NO -fill/-solid — the class of bug that caused
// the star-fill TS2322). Copy matches web verbatim (days pluralization, attempts
// "critical" when <=1, the 15-day warning box, "Activate My Account" /
// "Keep account deactivated"). scheduledDeletionAt is carried but NOT rendered,
// exactly like web.

import React from "react";
import {
  View,
  Text,
  Modal,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { colors, brand, radius, cardShadow } from "../../theme";
import { toDisplayString } from "../../utils/safeRender";
import type { ReactivateData } from "../../auth/reactivation";

interface Props {
  data: ReactivateData;
  activating: boolean;
  error?: string;
  onActivate: () => void;
  onDismiss: () => void;
}

export default function ReactivateModal({
  data,
  activating,
  error,
  onActivate,
  onDismiss,
}: Props) {
  const days = data.daysRemaining;
  const attempts = data.attemptsRemaining;
  const showAttempts =
    typeof attempts === "number" && Number.isFinite(attempts);
  const critical = showAttempts && (attempts as number) <= 1;

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!activating) onDismiss();
      }}
      statusBarTranslucent
    >
      <View style={st.outer}>
        <TouchableOpacity
          style={st.backdrop}
          activeOpacity={1}
          onPress={() => {
            if (!activating) onDismiss();
          }}
          accessibilityLabel="Close"
        />
        <View style={st.card}>
          <View style={st.head}>
            <View style={st.iconCircle}>
              <Ionicons name="hourglass" size={22} color={brand.from} />
            </View>
            <Text style={st.title}>Account Deactivated</Text>
            <Text style={st.subtitle}>
              Your account is currently in the grace period
            </Text>
          </View>

          <View style={st.body}>
            <View style={st.countCard}>
              <Ionicons name="calendar" size={22} color={colors.danger} />
              <View style={{ flex: 1 }}>
                <Text style={st.countLabel}>Permanently deleted in</Text>
                <Text style={st.countDays}>
                  {days} {days === 1 ? "day" : "days"}
                </Text>
              </View>
            </View>

            <Text style={st.hiddenNote}>
              Your profile is currently{" "}
              <Text style={st.hiddenStrong}>hidden from other users</Text>. All
              your data is safely preserved and can be restored instantly.
            </Text>

            {showAttempts ? (
              <View style={st.attemptsRow}>
                <Ionicons
                  name={critical ? "alert-circle" : "shield-checkmark"}
                  size={16}
                  color={critical ? colors.danger : brand.from}
                />
                <Text style={st.attemptsTxt}>
                  <Text
                    style={[
                      st.attemptsNum,
                      critical && { color: colors.danger },
                    ]}
                  >
                    {attempts}
                  </Text>{" "}
                  reactivation{" "}
                  {(attempts as number) === 1 ? "attempt" : "attempts"}{" "}
                  remaining
                </Text>
              </View>
            ) : null}

            <View style={st.warnBox}>
              <Ionicons name="alert-circle" size={18} color={colors.danger} />
              <Text style={st.warnTxt}>
                If you don't reactivate within{" "}
                <Text style={st.warnStrong}>{days} days</Text>, your account and
                all data will be permanently deleted and cannot be recovered.
              </Text>
            </View>
          </View>

          <View style={st.foot}>
            <TouchableOpacity
              style={st.activateBtn}
              onPress={onActivate}
              disabled={activating}
              accessibilityRole="button"
              accessibilityLabel="Activate my account"
            >
              {activating ? (
                <>
                  <ActivityIndicator size="small" color="#fff" />
                  <Text style={st.activateTxt}>Reactivating…</Text>
                </>
              ) : (
                <>
                  <Ionicons name="refresh" size={16} color="#fff" />
                  <Text style={st.activateTxt}>Activate My Account</Text>
                </>
              )}
            </TouchableOpacity>

            {error ? (
              <View style={st.errBox}>
                <Ionicons name="alert-circle" size={15} color={colors.danger} />
                <Text style={st.errTxt}>{toDisplayString(error, 0, 200)}</Text>
              </View>
            ) : null}

            <TouchableOpacity
              style={st.keepBtn}
              onPress={() => {
                if (!activating) onDismiss();
              }}
              disabled={activating}
              accessibilityRole="button"
              accessibilityLabel="Keep account deactivated"
            >
              <Text style={st.keepTxt}>Keep account deactivated</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  outer: { flex: 1, justifyContent: "center", padding: 18 },
  backdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: radius.card,
    padding: 18,
    gap: 14,
    maxHeight: "86%",
    ...cardShadow,
  },
  head: { alignItems: "center", gap: 6 },
  iconCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "#eff6ff",
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontSize: 18, fontWeight: "800", color: colors.heading },
  subtitle: { fontSize: 12.5, color: colors.subtext, textAlign: "center" },
  body: { gap: 12 },
  countCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: colors.inputFill,
    borderRadius: 14,
    padding: 14,
  },
  countLabel: { fontSize: 12, color: colors.subtext },
  countDays: {
    fontSize: 20,
    fontWeight: "900",
    color: colors.heading,
    marginTop: 2,
  },
  hiddenNote: { fontSize: 13, color: colors.subtext, lineHeight: 19 },
  hiddenStrong: { fontWeight: "800", color: colors.heading },
  attemptsRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  attemptsTxt: { flex: 1, fontSize: 12.5, color: colors.subtext },
  attemptsNum: { fontWeight: "900", color: colors.heading },
  warnBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    backgroundColor: "#fef2f2",
    borderWidth: 1,
    borderColor: "#fecaca",
    borderRadius: 12,
    padding: 12,
  },
  warnTxt: { flex: 1, fontSize: 12.5, color: "#991b1b", lineHeight: 18 },
  warnStrong: { fontWeight: "800" },
  foot: { gap: 10 },
  activateBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "#16a34a",
    paddingVertical: 13,
    borderRadius: radius.button,
  },
  activateTxt: { color: "#fff", fontWeight: "800", fontSize: 14 },
  errBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#fef2f2",
    borderRadius: 10,
    padding: 10,
  },
  errTxt: { flex: 1, fontSize: 12.5, color: colors.danger, fontWeight: "600" },
  keepBtn: { alignItems: "center", paddingVertical: 6 },
  keepTxt: { fontSize: 13, color: colors.subtext, fontWeight: "600" },
});
