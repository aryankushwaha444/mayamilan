// src/api/client.ts
import axios from "axios";
import { Platform } from "react-native";
import * as Device from "expo-device";
import * as SecureStore from "expo-secure-store";
import { getToken, clearToken } from "../lib/secureStore";

const DEVICE_ID_KEY = "maya_milan_device_id";

async function getDeviceId(): Promise<string> {
  let deviceId = await SecureStore.getItemAsync(DEVICE_ID_KEY);
  if (!deviceId) {
    const randomPart =
      Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    deviceId = `mobile-${Platform.OS}-${Date.now().toString(36)}-${randomPart}`;
    await SecureStore.setItemAsync(DEVICE_ID_KEY, deviceId);
  }
  return deviceId;
}

function getInitialBaseUrl(): string {
  const envUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
  const url = (envUrl || "https://mayamilan.onrender.com").replace(/\/+$/, "");
  if (!/^https:\/\/[^/]+$/i.test(url)) {
    throw new Error(
      "EXPO_PUBLIC_API_URL must be an HTTPS origin without a trailing path.",
    );
  }
  return url;
}

export let API_BASE_URL = getInitialBaseUrl();

export function setApiBaseUrl(newUrl: string): void {
  const url = newUrl.trim().replace(/\/+$/, "");
  if (!/^https:\/\/[^/]+$/i.test(url)) {
    throw new Error("API URL must be a valid HTTPS origin.");
  }
  API_BASE_URL = url;
  api.defaults.baseURL = url;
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

  const deviceId = await getDeviceId();
  config.headers["X-Device-Id"] = deviceId;
  // Always a STRING here; never render this object in JSX elsewhere.
  config.headers["X-Device-Info"] = `${Platform.OS} ${
    Platform.Version || ""
  } (${Device.modelName || "Device"})`;

  return config;
});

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
