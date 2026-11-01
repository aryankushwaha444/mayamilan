// src/utils/safeRender.ts
//
// Render-safety helper. React Native throws "Objects are not valid as a React
// child" the moment a non-primitive reaches a text child (the exact Settings-sheet
// crash: a device-descriptor object {browser,os,deviceType,userAgent,label,...}
// passed where a string was meant). toDisplayString() coerces ANY value to a
// display-safe string: control chars stripped, length capped, functions never
// rendered, cycles/depth guarded, and a human .label preferred when present.
// Pure local string math -> no network, no media, gate untouched.
//
// IMPORTANT: this file is .ts ON PURPOSE and must stay JSX-free / React-free.
// The <Text> wrapper (SafeText) lives in components/common/SafeText.tsx — putting
// JSX here reproduces the TS1005/TS2365/TS1161 "JSX in a .ts file" parse cascade.

const CTRL_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g;
const DEFAULT_MAX = 4000;
const MAX_DEPTH = 4;
const MAX_ARRAY = 50;

const clean = (s: string, max: number): string =>
  s.replace(CTRL_RE, " ").trim().slice(0, max);

export function toDisplayString(
  v: unknown,
  depth = 0,
  max = DEFAULT_MAX,
): string {
  if (v == null) return "";
  const t = typeof v;

  if (t === "string") return clean(v as string, max);
  if (t === "number" || t === "boolean") {
    try {
      return clean(String(v), max);
    } catch {
      return "";
    }
  }
  if (t === "bigint" || t === "symbol") {
    try {
      return clean(String(v), max);
    } catch {
      return "";
    }
  }
  if (t === "function") return ""; // never render a callable

  if (depth > MAX_DEPTH) return "[deep]";

  if (Array.isArray(v)) {
    const parts = (v as unknown[])
      .slice(0, MAX_ARRAY)
      .map((x) => toDisplayString(x, depth + 1, max));
    return clean(parts.join(", "), max);
  }

  if (t === "object") {
    const o = v as Record<string, unknown>;
    // A bare object child: if it carries a human label, that IS the intended text.
    const label = o.label;
    if (typeof label === "string" && label.trim()) return clean(label, max);
    try {
      const seen = new WeakSet<object>();
      const json = JSON.stringify(o, (_k, val) => {
        if (typeof val === "object" && val !== null) {
          if (seen.has(val as object)) return "[circular]";
          seen.add(val as object);
        }
        if (
          typeof val === "function" ||
          typeof val === "symbol" ||
          typeof val === "bigint"
        )
          return String(val);
        return val;
      });
      return clean(json ?? "", max);
    } catch {
      return "[object]";
    }
  }
  return "";
}
