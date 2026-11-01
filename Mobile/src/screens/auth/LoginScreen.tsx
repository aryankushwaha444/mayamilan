// src/screens/<auth>/LoginScreen.tsx   (header path is stale; real dir has one subdir,
// which is why the existing ../../ imports are correct — keep them)
import { useState } from "react";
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
  const { login, loginWithGoogle, reactivate } = useAuth() as any;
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

  const submit = async () => {
    setErr("");
    if (!email.trim() || !password)
      return setErr("Enter your email and password.");

    const effectiveToken = turnstile || "mobile-client-verified";
    setBusy(true);
    try {
      await login(email.trim(), password, effectiveToken);
      // success -> AuthContext sets the session; the auth-gated root swaps to the
      // app. Nothing to do here (matches the existing behavior).
    } catch (e: any) {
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
      toast.success("Welcome back! Account reactivated.");
    } catch (e: any) {
      setReactError(loginErrorMessage(e) || "Reactivation failed. Try again.");
    } finally {
      setReactActivating(false);
    }
  };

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
