// src/context/AuthContext.tsx
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  login as apiLogin,
  register as apiRegister,
  getMe,
  logoutApi,
  type AuthUser,
} from "../api/auth";
import { saveToken, getToken, clearToken } from "../lib/secureStore";
import { connectSocket, disconnectSocket } from "../api/socket";
import { api } from "../api/client";
import {
  reactivateAccount,
  extractReactivationOffer,
  type ReactivateData,
} from "../auth/reactivation";

/* ------------------------------------------------------------------ *
 * SECURITY: derive the enum unions straight from the API contract.
 * Single source of truth => no drift if the backend enum changes,
 * and the public `register` contract can never lie with `string`.
 * (Fixes TS2345 at the apiRegister call.)
 * ------------------------------------------------------------------ */
type RegisterInput = Parameters<typeof apiRegister>[0];
type RegisterGender = RegisterInput["gender"];
type RegisterGoal = RegisterInput["relationshipGoal"];

/* Fields a caller must NEVER be able to inject into client state via
 * updateUserState — server is the only authority for these. Stripping
 * them blocks UI-level privilege/verification spoofing (defense in depth). */
const NON_MERGEABLE: ReadonlySet<string> = new Set([
  "role",
  "permissions",
  "plan",
  "subscription",
  "_id",
  "id",
  "userId",
  "token",
  "accessToken",
  "refreshToken",
  "jwt",
  "password",
  "hashedPassword",
  "passwordHash",
  "salt",
  "isVerified",
  "verified",
  "emailVerified",
  "isBlocked",
  "blocked",
  "createdAt",
  "updatedAt",
  "__v",
]);

function sanitizeMerge<T extends Record<string, unknown>>(
  patch: T,
): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(patch)) {
    // Structural guard, distinct from the semantic NON_MERGEABLE list above:
    // JSON.parse can materialize an OWN "__proto__"/"constructor"/"prototype"
    // key (the classic prototype-pollution vector), which Object.keys() DOES
    // return and which would otherwise reach the spread in updateUserState.
    // These are never legitimate profile fields, so skipping them is
    // non-regressive for the flat patches this app passes (e.g. { photos }).
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    if (!NON_MERGEABLE.has(k)) out[k] = patch[k];
  }
  return out as Partial<T>;
}

/* Normalized auth error shape. `reactivation` is the SINGLE allowlisted
 * structured signal restored through the enumeration-defense layer below; it is
 * present ONLY when the server explicitly authorized reactivation. Everything
 * else about the raw error stays stripped. */
type NormAuthError = Error & {
  status?: number;
  code?: string;
  /* Allowlisted reactivation offer (server-issued, single-purpose, re-validated
   * server-side on POST /auth/reactivate). Attached ONLY on 403/deactivated +
   * canReactivate===true. The raw `.response` and the server `message` remain
   * stripped, so account-enumeration via response text is still blocked. */
  reactivation?: ReactivateData;
};

/* Normalize any thrown error into a SAFE shape: a generic message + a
 * numeric status/code for branching, and crucially NO `.response` — so a
 * screen that does `err?.response?.data?.message` gets `undefined` and
 * falls back to its own generic copy instead of leaking server text
 * (account enumeration / internal detail).
 *
 * EXCEPTION (the one allowlist): when the server explicitly authorized
 * reactivation (403/deactivated + canReactivate===true), we attach ONLY the
 * sanitized offer (extractReactivationOffer) as `norm.reactivation`. This is
 * strictly narrower than the web's raw err.response.data read and matches the
 * file's own allowlist philosophy (NON_MERGEABLE / sanitizeMerge). Suppressing
 * the offer would be an availability bug, not a security win, because the token
 * is server-issued and re-validated server-side. Every OTHER flag remains
 * collapsed to the safe generic = fail-closed. */
function normalizeAuthError(err: unknown): NormAuthError {
  const e = err as any;
  const status: number | undefined = e?.response?.status;
  const safe =
    status === 401
      ? "Session expired. Please sign in again."
      : status === 409
        ? "That account already exists."
        : status === 429
          ? "Too many attempts. Please try again later."
          : status === 400
            ? "Invalid details. Please check and try again."
            : "Something went wrong. Please try again.";
  const norm = new Error(safe) as NormAuthError;
  norm.status = status;
  norm.code = e?.code; // network/timeout codes are non-sensitive
  // Restore ONLY the reactivation offer through the allowlist (see type above).
  // The raw body / server message stay stripped -> enumeration defense intact.
  const rd = e?.response?.data;
  if (
    (e?.response?.status === 403 || rd?.deactivated === true) &&
    rd?.canReactivate === true
  ) {
    const offer = extractReactivationOffer(rd);
    if (offer) norm.reactivation = offer;
  }
  return norm;
}

type AuthState = {
  user: AuthUser | null;
  loading: boolean;
  isAuthenticated: boolean;
  login: (
    email: string,
    password: string,
    turnstileToken?: string,
  ) => Promise<void>;
  register: (payload: {
    name: string;
    email: string;
    password: string;
    gender: RegisterGender; // was `string` -> TS2345 source
    dateOfBirth: string;
    relationshipGoal: RegisterGoal; // was `string`
    turnstileToken?: string;
    website?: string;
    _formLoadTime?: number;
  }) => Promise<void>;
  loginWithGoogle: (idToken: string) => Promise<void>;
  /* Reactivate a deactivated account inside the grace window using the
   * server-issued token from the login 403. Performs the SAME session
   * side-effects as login()/register()/loginWithGoogle() (saveToken + setUser +
   * connectSocket + setLoading(false) + generation bump) so the auth-gated root
   * swaps to the app with NO navigation from the caller. The reactivationToken
   * is consumed once for the POST and dropped (never persisted, never logged).
   * Throws normalizeAuthError on failure (safe copy; the screen shows it inside
   * the reactivation modal). */
  reactivate: (reactivationToken: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  refresh: () => Promise<void>;
  updateUserState: (updated: Partial<AuthUser>) => void;
};

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  /* Generation guard: a slow `getMe()` from bootstrap must not clobber a
   * login/register that completed while it was in flight (and vice-versa). */
  const genRef = useRef(0);
  const bump = useCallback(() => ++genRef.current, []);

  const bootstrap = useCallback(async () => {
    const myGen = bump();
    try {
      const token = await getToken();
      if (!token) {
        if (myGen === genRef.current) setUser(null);
        return;
      }
      const me = await getMe();
      if (myGen !== genRef.current) return; // superseded by login/logout
      setUser(me?.user ?? me);
      await connectSocket();
    } catch {
      if (myGen !== genRef.current) return;
      await clearToken(); // invalid/expired token on device -> drop it
      setUser(null);
    } finally {
      if (myGen === genRef.current) setLoading(false);
    }
  }, [bump]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  /* Wire the client interceptor's global logout hook so a 401 from ANY
   * request tears down in-memory session + socket, not just the stored
   * token. Without this, a revoked token leaves a "logged-in" UI. */
  useEffect(() => {
    const onForcedLogout = async () => {
      bump();
      try {
        await disconnectSocket();
      } catch {}
      try {
        await clearToken();
      } catch {}
      setUser(null);
    };
    (globalThis as any).__mmLogout = onForcedLogout;
    return () => {
      if ((globalThis as any).__mmLogout === onForcedLogout) {
        delete (globalThis as any).__mmLogout;
      }
    };
  }, [bump]);

  const login = useCallback(
    async (email: string, password: string, turnstileToken: string = "") => {
      bump();
      try {
        const res = await apiLogin(email, password, turnstileToken);
        const token: string | undefined = res?.token ?? res?.accessToken;
        const u: AuthUser | undefined = res?.user;
        if (!token) throw new Error("Login response missing token");
        await saveToken(token);
        setUser(u ?? null);
        setLoading(false);
        await connectSocket();
      } catch (err) {
        throw normalizeAuthError(err);
      }
    },
    [bump],
  );

  const register = useCallback(
    async (payload: {
      name: string;
      email: string;
      password: string;
      gender: RegisterGender;
      dateOfBirth: string;
      relationshipGoal: RegisterGoal;
      turnstileToken?: string;
      website?: string;
      _formLoadTime?: number;
    }) => {
      bump();
      try {
        // payload.gender / relationshipGoal are now the exact unions -> no TS2345
        const res = await apiRegister(payload);
        const token: string | undefined = res?.token ?? res?.accessToken;
        const u: AuthUser | undefined = res?.user;
        if (token) {
          await saveToken(token);
          setUser(u ?? null);
          setLoading(false);
          await connectSocket();
        }
      } catch (err) {
        throw normalizeAuthError(err);
      }
    },
    [bump],
  );

  const loginWithGoogle = useCallback(
    async (idToken: string) => {
      if (typeof idToken !== "string" || idToken.length === 0) {
        throw new Error("Google sign-in incomplete."); // never post an empty token
      }
      bump();
      try {
        const res = await api.post("/api/auth/google", { idToken });
        const token: string | undefined =
          res?.data?.token ?? res?.data?.accessToken;
        const u: AuthUser | undefined = res?.data?.user;
        if (!token) throw new Error("Google login response missing token");
        await saveToken(token);
        setUser(u ?? null);
        setLoading(false);
        await connectSocket();
      } catch (err) {
        throw normalizeAuthError(err);
      }
    },
    [bump],
  );

  const reactivate = useCallback(
    async (reactivationToken: string) => {
      // Fail closed on an empty/!string token: web's exact copy, NO network.
      // Thrown as a NormAuthError (status 410) so the screen's loginErrorMessage
      // surfaces it verbatim inside the modal. Never persisted, never logged.
      if (
        typeof reactivationToken !== "string" ||
        reactivationToken.length === 0
      ) {
        const e = new Error(
          "Link expired. Use 'Continue with Google' or log in again.",
        ) as NormAuthError;
        e.status = 410;
        throw e;
      }
      bump();
      try {
        // Validated transport (auth/reactivation.ts): POST /api/auth/reactivate,
        // response shape checked -> {accessToken, user} or throws. The
        // reactivationToken is consumed here and dropped; it is NEVER saved.
        const { accessToken, user } =
          await reactivateAccount(reactivationToken);
        // Same session side-effects as login()/register()/loginWithGoogle():
        // the server is authoritative for the full user object on a successful
        // auth, so setUser is DIRECT (NOT sanitizeMerge, which guards LOCAL
        // patches only). Only the resulting session accessToken is persisted.
        await saveToken(accessToken);
        setUser(user ?? null);
        setLoading(false);
        await connectSocket();
      } catch (err) {
        // Fail closed: strip .response + server message (enumeration defense);
        // attach NO reactivation offer (a reactivate error is never a 403 offer).
        throw normalizeAuthError(err);
      }
    },
    [bump],
  );

  const logout = useCallback(async () => {
    bump();
    try {
      await disconnectSocket();
    } catch {}
    try {
      await logoutApi();
    } catch {} // best-effort server-side revoke
    try {
      await clearToken();
    } catch {}
    setUser(null);
    setLoading(false);
  }, [bump]);

  const refreshProfile = useCallback(async () => {
    try {
      const me = await getMe();
      setUser(me?.user ?? me);
    } catch {
      /* keep last-known state; interceptor handles 401 via __mmLogout */
    }
  }, []);

  const updateUserState = useCallback((updated: Partial<AuthUser>) => {
    // Strip privilege/verification/secret fields (and proto-pollution own-keys)
    // before merging into state.
    setUser((prev) =>
      prev ? { ...prev, ...sanitizeMerge(updated as any) } : null,
    );
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      isAuthenticated: !!user,
      login,
      register,
      loginWithGoogle,
      reactivate,
      logout,
      refreshProfile,
      refresh: refreshProfile,
      updateUserState,
    }),
    [
      user,
      loading,
      login,
      register,
      loginWithGoogle,
      reactivate,
      logout,
      refreshProfile,
      updateUserState,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth must be inside <AuthProvider>");
  return c;
}
