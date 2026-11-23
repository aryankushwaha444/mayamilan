// src/api/client.ts
import axios from "axios";
import { Platform } from "react-native";
import * as Device from "expo-device";
import { getToken, clearToken } from "../lib/secureStore";
import { getDeviceId } from "../utils/deviceId";

const IS_DEV =
  typeof (globalThis as any).__DEV__ === "boolean"
    ? (globalThis as any).__DEV__
    : false;

const PROD_FALLBACK = "https://mayamilan.onrender.com";
const DEV_FALLBACK = "http://localhost:5000";

/**
 * Mobile API base URL resolver.
 *
 * IMPORTANT:
 * Mobile API calls in this project include `/api/...`, e.g.:
 *
 *   api.get("/api/auth/sessions")
 *   api.post("/api/auth/google")
 *
 * Therefore baseURL must be the ORIGIN only:
 *
 *   https://mayamilan.onrender.com
 *   http://192.168.1.68:5000
 *
 * If someone sets:
 *
 *   EXPO_PUBLIC_API_URL=http://192.168.1.68:5000/api
 *
 * this resolver strips the trailing `/api` automatically.
 */
function normalizeBaseUrl(raw?: string): string {
  const fallback = IS_DEV ? DEV_FALLBACK : PROD_FALLBACK;

  let url = (raw?.trim() || fallback).replace(/\/+$/, "");

  // Mobile calls already include /api, so remove a trailing /api from baseURL.
  url = url.replace(/\/api$/i, "");

  try {
    const parsed = new URL(url);

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Unsupported protocol");
    }

    if (!parsed.hostname) {
      throw new Error("Missing hostname");
    }

    if (!IS_DEV && parsed.protocol !== "https:") {
      throw new Error("Production mobile API URL must use HTTPS");
    }

    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    const fb = new URL(fallback);
    return `${fb.protocol}//${fb.host}`;
  }
}

export let API_BASE_URL = normalizeBaseUrl(process.env.EXPO_PUBLIC_API_URL);

export function setApiBaseUrl(newUrl: string): void {
  API_BASE_URL = normalizeBaseUrl(newUrl);
  api.defaults.baseURL = API_BASE_URL;
}

export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 60000, // handles Render free-tier cold starts
  headers: {
    "Content-Type": "application/json",
    Accept: "application/json",
  },
});

api.interceptors.request.use(async (config) => {
  const token = await getToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  // Use the single shared device-id utility. Do not create a second device id here.
  const deviceId = await getDeviceId();
  config.headers["X-Device-Id"] = deviceId;

  /**
   * Match the web device-info contract.
   *
   * Web sends:
   *   encodeURIComponent(JSON.stringify({ b, bv, o, ov, dt }))
   *
   * Mobile previously sent plain text, which made server-side parseDevice()
   * produce "Unknown device".
   */
  const compact = {
    b: "mobile",
    bv: "",
    o: Platform.OS,
    ov: String(Platform.Version ?? ""),
    dt: Device.modelName || Device.modelId || "mobile",
  };

  config.headers["X-Device-Info"] = encodeURIComponent(
    JSON.stringify(compact),
  ).slice(0, 800);

  const attest = process.env.EXPO_PUBLIC_MOBILE_ATTEST;
  if (attest) {
    config.headers["x-mm-mobile-attest"] = attest;
  }

  return config;
});
5
// ── Single-flight 401 handling ───────────────────────────────────────────────
// AuthContext MAY register a refresher that returns a fresh access token (or null)
// and persists it via SecureStore. If none is registered, we degrade to a one-shot
// clear instead of the old per-401 clear loop.
type Refresher = () => Promise<string | null>;
let refreshFn: Refresher | null = null;
let refreshing: Promise<string | null> | null = null;
let clearedFor401 = false;

export function setTokenRefresher(fn: Refresher | null): void {
  refreshFn = fn;
}

api.interceptors.response.use(
  (response) => {
    // Any successful response means the session is alive again; re-arm the clear guard.
    clearedFor401 = false;
    return response;
  },
  async (error) => {
    const status = error?.response?.status;
    const cfg: any = error?.config;

    if (status === 401 && cfg && !cfg._isRefresh && !cfg._retry) {
      cfg._retry = true;

      if (refreshFn) {
        if (!refreshing) {
          refreshing = Promise.resolve()
            .then(() => refreshFn!())
            .finally(() => {
              refreshing = null;
            });
        }

        try {
          const newToken = await refreshing;
          if (newToken) {
            // Re-send through the instance so the request interceptor attaches the
            // freshly stored token. No manual header write, no token logging.
            return api(cfg);
          }
        } catch {
          // refresh failed -> fall through to one-shot clear
        }
      }

      // No refresher, or refresh failed: clear at most once per invalidation.
      if (!clearedFor401) {
        clearedFor401 = true;
        console.warn("🔒 401 Unauthorized: clearing session (one-shot)");
        await clearToken();
        // AuthContext detects the missing token and redirects to Login.
      }

      return Promise.reject(error);
    }

    return Promise.reject(error);
  },
);

export default api;
