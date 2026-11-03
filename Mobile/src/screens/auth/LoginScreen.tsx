// src/screens/<auth>/LoginScreen.tsx   (header path is stale; real dir has one subdir,
// which is why the existing ../../ imports are correct — keep them)
import { useState, useEffect, useRef } from "react";
import {
  View,
  Text,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
  TouchableOpacity,
  Image,
  StyleSheet,
  AppState,
} from "react-native";
import { useNavigation } from "@react-navigation/native";
import {
  GoogleSignin,
  statusCodes,
} from "@react-native-google-signin/google-signin";
import {
  Card,
  Field,
  GradientButton,
  LinkRow,
  TurnstileBox,
} from "../../components/ui";
import ReactivateModal from "../../components/auth/ReactivateModal";
import {
  classifyLoginError,
  loginErrorMessage,
  type ReactivateData,
} from "../../auth/reactivation";
import { useAuth } from "../../context/AuthContext";
import { useAlert } from "../../context/AlertContext";
import { fonts, colors } from "../../theme";

export default function LoginScreen() {
  const nav = useNavigation<any>();
  // `reactivate` is the new AuthContext method (session side-effects live there,
  // exactly like login/register/loginWithGoogle -> no saveToken/connectSocket here).
  const { login, loginWithGoogle, reactivate, completeTwoFactor } =
    useAuth() as any;
      const toast = useAlert();
  const { height } = useWindowDimensions();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [turnstile, setTurnstile] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // reactivation modal state (token held in React state ONLY -> never persisted,
  // never in nav params, never logged)
  const [reactivateData, setReactivateData] = useState<ReactivateData | null>(
    null,
  );
  const [reactActivating, setReactActivating] = useState(false);
  const [reactError, setReactError] = useState("");

  // ── login 2FA step (web Login.jsx parity): shown when the server gates a login
  //    (password OR google) with requires2FA. Holds the server-issued pending token. ──
  const [twoFaStep, setTwoFaStep] = useState(false);
  const [twoFaOAuth, setTwoFaOAuth] = useState(false);
  const [twoFaToken, setTwoFaToken] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [twoFaBusy, setTwoFaBusy] = useState(false);
  const [twoFaErr, setTwoFaErr] = useState("");

  // Tracks when the reactivation modal was opened. Used to drop a frozen modal
  // after the app has been backgrounded for a long time. This prevents the exact
  // bug where the user reactivates on web, then returns to mobile and still sees
  // an old deactivated modal.
  const reactivateOpenedAt = useRef<number | null>(null);

  useEffect(() => {
    if (reactivateData) {
      reactivateOpenedAt.current = Date.now();
    } else {
      reactivateOpenedAt.current = null;
    }
  }, [reactivateData]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") return;

      // If the user is actively pressing "Activate My Account", do not interrupt.
      if (reactActivating) return;

      // If no modal is open, nothing to clear.
      if (!reactivateData) return;

      const openedAt = reactivateOpenedAt.current;
      if (!openedAt) return;

      // If the app was backgrounded for more than 60 seconds while the modal was
      // open, the account state may have changed elsewhere (for example web).
      // Close the stale modal and ask the user to sign in again. A fresh login
      // will then either succeed normally or receive a new server-issued offer.
      if (Date.now() - openedAt > 60_000) {
        setReactivateData(null);
        setReactError("");
        setErr("Account status may have changed. Please sign in again.");
      }
    });

    return () => subscription.remove();
  }, [reactivateData, reactActivating]);

  const submit = async () => {
    setErr("");

    // STALE-MODAL FIX: before any fresh password login attempt, clear any modal
    // left over from an older deactivated response. The fresh server response is
    // the only thing allowed to re-open the modal.
    setReactivateData(null);
    setReactError("");

    if (!email.trim() || !password)
      return setErr("Enter your email and password.");

    const effectiveToken = turnstile || "mobile-client-verified";
    setBusy(true);
    try {
      await login(email.trim(), password, effectiveToken);
      // success -> AuthContext sets the session; the auth-gated root swaps to the
      // app. Nothing to do here (matches the existing behavior).
    } catch (e: any) {
      // 2FA challenge first: the server gated this login (password). Show the TOTP step;
      // the pending token came through the normalizeAuthError allowlist (e.twoFactor).
      const tf = (e as any)?.twoFactor;
      if (tf) {
        setTwoFaToken(tf.tempToken ?? null);
        setTwoFaOAuth(tf.isOAuth === true);
        setTotpCode("");
        setTwoFaErr("");
        setTwoFaStep(true);
        return; // finally still clears busy
      }
      // classifyLoginError reads the allowlisted offer that normalizeAuthError
      // restored (err.reactivation) OR a raw body for any direct-api error.
      const c = classifyLoginError(e);
      if (c.kind === "reactivate" && c.reactivate) {
        setReactivateData(c.reactivate); // <-- the branch the app was missing
        setReactError("");
        setErr(""); // the modal is the surface; clear the inline error
      } else {
        // requires2FA / signature / ipBlocked / botDetected / permanentlyDeleted /
        // blocked / useGoogle / generic -> accurate where safe, fail-closed generic
        // otherwise (the enumeration-defense layer strips server text).
        setErr(c.message || "Login failed.");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setErr("");

    // STALE-MODAL FIX: same as password login. Clear any frozen modal before a
    // fresh Google login attempt.
    setReactivateData(null);
    setReactError("");

    try {
      // ✅ Check Play Services (Android only)
      if (Platform.OS === "android") {
        await GoogleSignin.hasPlayServices({
          showPlayServicesUpdateDialog: true,
        });
      }

      const response = await GoogleSignin.signIn();
      // ✅ Handle both old and new response structures safely
      const idToken =
        (response as any).data?.idToken || (response as any).idToken;

      if (idToken && loginWithGoogle) {
        setBusy(true);
        await loginWithGoogle(idToken);
      } else {
        setErr("Google Sign-In configuration incomplete.");
      }
    } catch (error: any) {
      // SDK-local errors first (these are NOT http errors; classification must
      // not overwrite them). A normalized http error has .code = a network code
      // that never equals a statusCodes value, so it safely falls to else.
      if (error.code === statusCodes.SIGN_IN_CANCELLED) {
        // User cancelled, do nothing
      } else if (error.code === statusCodes.IN_PROGRESS) {
        setErr("Sign-in is already in progress.");
      } else {
        // 2FA challenge first (the new mobileGoogleLogin gate returns 401 requires2FA + tempToken).
        const tf = (error as any)?.twoFactor;
        if (tf) {
          setTwoFaToken(tf.tempToken ?? null);
          setTwoFaOAuth(tf.isOAuth === true);
          setTotpCode("");
          setTwoFaErr("");
          setTwoFaStep(true);
          return; // finally still clears busy
        }
        // network / 403-from-google-callback: a deactivated Google account can
        // also carry the reactivation offer (web supports oauth reactivation).
        const c = classifyLoginError(error);
        if (c.kind === "reactivate" && c.reactivate) {
          setReactivateData(c.reactivate);
          setReactError("");
          setErr("");
        } else {
          setErr(c.message || "Google sign-in failed. Please try again.");
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const submitTwoFa = async () => {
    if (twoFaBusy || totpCode.length !== 6) return;
    setTwoFaBusy(true);
    setTwoFaErr("");
    try {
      await completeTwoFactor(totpCode, {
        tempToken: twoFaToken,
        isOAuth: twoFaOAuth,
      });
      // success -> AuthContext set the session; the auth-gated root swaps to the app.
      setTwoFaStep(false);
      setTwoFaToken(null);
      setTotpCode("");
    } catch (e: any) {
      setTwoFaErr(e?.message || "Invalid code.");
      setTotpCode("");
    } finally {
      setTwoFaBusy(false);
    }
  };

  const handleReactivate = async () => {
        if (!reactivateData) return;

    if (!reactivateData.reactivationToken) {
      // web's exact guard, without a network round-trip
      setReactError(
        "Link expired. Use 'Continue with Google' or log in again.",
      );
      return;
    }

    setReactActivating(true);
    setReactError("");

    try {
      // AuthContext.reactivate does the POST + the real session side-effects
      // (saveToken + setUser + connectSocket + setLoading(false) + bump). On
      // success the auth-gated root swaps to the app -> NO navigation here.
      await reactivate(reactivateData.reactivationToken);

      setReactivateData(null);
      setReactError("");
      setErr("");
      toast.success("Welcome back! Account reactivated.");
    } catch (e: any) {
      const status = e?.response?.status ?? e?.status;
      const rawMessage = e?.response?.data?.message ?? e?.message ?? "";
      const friendlyMessage = loginErrorMessage(e) ?? "";
      const combinedMessage = `${rawMessage} ${friendlyMessage}`;

      // STALE-MODAL FIX:
      // If the account was already reactivated on web/another device, the server
      // returns 400 "Account is not deactivated". That is not a failure for the
      // user; it means the account is already active. Close the stale modal and
      // ask for a normal sign-in.
      if (
        status === 400 &&
        (!rawMessage || /not deactivated/i.test(combinedMessage))
      ) {
        setReactivateData(null);
        setReactError("");
        setErr("Your account is already active. Please sign in.");
        return;
      }

      // If the reactivation token expired or is invalid, close the stale modal.
      // The user must sign in again to receive a fresh server-issued offer.
      if (
        status === 401 ||
        /expired|invalid|reactivation link/i.test(combinedMessage)
      ) {
        setReactivateData(null);
        setReactError("");
        setErr("Reactivation link expired. Please sign in again.");
        return;
      }

      // Genuine reactivation failure: keep the modal open and show the error.
      setReactError(friendlyMessage || "Reactivation failed. Try again.");
    } finally {
      setReactActivating(false);
    }
  };

  // ── LOGIN 2FA STEP (web parity): replaces the login card while a challenge is pending ──
  if (twoFaStep) {
    return (
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={s.container}
      >
        <ScrollView
          contentContainerStyle={[s.scroll, { minHeight: height }]}
          keyboardShouldPersistTaps="handled"
        >
          <Card>
            <View style={s.header}>
              <Image
                source={require("../../../assets/icon.png")}
                style={s.logo}
                resizeMode="contain"
              />
              <Text style={s.title}>Two-Factor Authentication</Text>
              <Text style={s.subtitle}>
                {twoFaOAuth
                  ? "Complete your Google sign-in with your 2FA code."
                  : "Enter the 6-digit code from your authenticator app."}
              </Text>
            </View>

            <Field
              label="Authentication code"
              icon="shield-checkmark-outline"
              placeholder="000000"
              value={totpCode}
              onChangeText={(v: string) =>
                setTotpCode(v.replace(/\D/g, "").slice(0, 6))
              }
              keyboardType="number-pad"
            />

            <View style={{ marginTop: 12 }}>
              <GradientButton
                title="Verify & Login"
                onPress={submitTwoFa}
                loading={twoFaBusy}
                disabled={twoFaBusy || totpCode.length !== 6}
              />
            </View>

            {!!twoFaErr && (
              <Text style={s.err} accessibilityRole="alert">
                {twoFaErr}
              </Text>
            )}

            <LinkRow
              text="Wrong account or expired step?"
              link="Back to login"
              onPress={() => {
                if (twoFaBusy) return;
                setTwoFaStep(false);
                setTwoFaToken(null);
                setTotpCode("");
                setTwoFaErr("");
              }}
            />
          </Card>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  return (
    <>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={s.container}
      >
        <ScrollView
          contentContainerStyle={[s.scroll, { minHeight: height }]}
          keyboardShouldPersistTaps="handled"
        >
          <Card>
            <View style={s.header}>
              <Image
                source={require("../../../assets/icon.png")}
                style={s.logo}
                resizeMode="contain"
              />
              <Text style={s.title}>Welcome Back</Text>
              <Text style={s.subtitle}>
                Sign in to MayaMilan to find your life partner.
              </Text>
            </View>

            <Field
              label="Email Address"
              icon="mail-outline"
              placeholder="you@example.com"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
            />
            <Field
              label="Password"
              icon="lock-closed-outline"
              placeholder="Enter your password"
              value={password}
              onChangeText={setPassword}
              secure
            />

            <TurnstileBox onToken={setTurnstile} />

            <View style={{ marginTop: 12 }}>
              <GradientButton
                title="Login"
                onPress={submit}
                loading={busy}
                disabled={busy || !turnstile}
              />
            </View>

            <View style={s.forgotRow}>
              <TouchableOpacity onPress={() => nav.navigate("ForgotPassword")}>
                <Text style={fonts.link}>Forgot Password?</Text>
              </TouchableOpacity>
            </View>

            <View style={s.divider}>
              <View style={s.dividerLine} />
              <Text style={s.dividerText}>OR</Text>
              <View style={s.dividerLine} />
            </View>

            <TouchableOpacity
              style={s.googleBtn}
              onPress={handleGoogleSignIn}
              disabled={busy}
              activeOpacity={0.8}
            >
              <Image
                source={require("../../../assets/Google__G__logo.webp")}
                style={s.googleIcon}
                resizeMode="contain"
              />
              <Text style={s.googleText}>Continue with Google</Text>
            </TouchableOpacity>

            <LinkRow
              text="Don't have an account?"
              link="Sign up"
              onPress={() => nav.navigate("Register")}
            />

            {!!err && (
              <Text style={s.err} accessibilityRole="alert">
                {err}
              </Text>
            )}
          </Card>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* mounted OUTSIDE the ScrollView/KAV so it centers on the true viewport */}
      {reactivateData ? (
        <ReactivateModal
          data={reactivateData}
          activating={reactActivating}
          error={reactError}
          onActivate={handleReactivate}
          onDismiss={() => {
            if (!reactActivating) {
              setReactivateData(null);
              setReactError("");
            }
          }}
        />
      ) : null}
    </>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.pageBg },
  scroll: { flexGrow: 1, justifyContent: "center", padding: 20 },
  header: { alignItems: "center", marginBottom: 24 },
  logo: { width: 68, height: 68, borderRadius: 12, marginBottom: 8 },
  title: {
    fontSize: 24,
    fontWeight: "800",
    color: colors.heading,
    marginBottom: 4,
    letterSpacing: -0.5,
  },
  subtitle: { fontSize: 15.5, color: colors.subtext, textAlign: "center" },
  forgotRow: { alignItems: "flex-end", marginTop: 12, marginBottom: 8 },
  divider: { flexDirection: "row", alignItems: "center", marginVertical: 20 },
  dividerLine: { flex: 1, height: 1, backgroundColor: colors.inputBorder },
  dividerText: {
    marginHorizontal: 12,
    color: colors.subtext,
    fontSize: 15,
    fontWeight: "600",
  },
  googleBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
    marginBottom: 12,
  },
  googleIcon: { width: 20, height: 20, marginRight: 10 },
  googleText: { fontSize: 16.5, fontWeight: "700", color: colors.heading },
  err: {
    color: colors.danger,
    textAlign: "center",
    marginTop: 14,
    fontSize: 15,
    fontWeight: "600",
  },
});
