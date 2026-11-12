// src/utils/webrtcSecurity.ts — validate ICE servers & SDP so an attacker who controls
// signaling can't inject rogue stun:/turn: hosts (traffic exfiltration / SSRF) or strip encryption.
//
// TWO BUGS FIXED HERE (both were mobile-only killers; the web client skips these gates entirely,
// which is exactly why "web works, mobile doesn't"):
//  1) sanitizeIceServers parsed ICE URIs with new URL(...).hostname. `turn:`/`stun:`/`turns:` URIs
//     have NO "//", so that returned "" and EVERY server url (Google STUN + Cloudflare TURN) was
//     stripped -> buildPc got iceServers:[] -> no STUN/TURN/relay -> mobile hung on NAT/mobile while
//     web connected. Now a manual iceHost() parser + an allowlist that actually contains the hosts
//     server/sockets/call.socket.js buildIceServers() emits.
//  2) assertEncryptedSdp tested for the literal "dtls" and a space-separated "udp tlsv1.2 rtp/saf"
//     m-line, neither of which appears in real WebRTC SDP (DTLS-SRTP is signaled by a=fingerprint +
//     a=setup; the m-line is "UDP/TLS/RTP/SAVPF"). It returned false for 100% of valid offers/answers
//     -> gateSdp dropped every incoming SDP -> no negotiation, stuck "connecting". Now tests
//     a=fingerprint && a=setup && not SDES-only.
import { isObjectId } from "./media";

// Local structural type. The original referenced RTCIceServer with NO import (a latent TS hole);
// this is structurally compatible with the WebRTC RTCIceServer the RTCPeerConnection config expects,
// so buildPc's `iceServers: sanitizeIceServers(...)` still type-checks without a fragile import.
interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

const ALLOWED_ICE_SCHEMES = ["stun:", "stuns:", "turn:", "turns:"];

// Must cover what buildIceServers() ACTUALLY emits:
//   stunServers()            -> stun.l.google.com / stun1.l.google.com
//   Cloudflare Route 1 TURN  -> *.cloudflare.com / *.cloudflare.net (deploy log proved Route 1 live)
//   optional self-hosted     -> *.mayamilan.*      |   public fallback -> openrelay.metaproxy.net
const TRUSTED_ICE_HOSTS = [
  /(^|\.)google\.com$/i,
  /(^|\.)cloudflare\.(com|net)$/i,
  /(^|\.)mayamilan\./i,
  /(^|\.)openrelay\.metaproxy\.net$/i,
];

// ICE URIs are NOT hierarchical URLs: `turn:host:port?transport=`, `stun:host:port`,
// `turns:host:443`, and `turn:user:pass@host:port?transport=udp` have no "//", so
// new URL(...).hostname returns "" and silently strips everything. Parse the host manually:
// drop scheme (with or without "//"), optional userinfo, ?query/path, and trailing :port.
// (An IPv6-literal host keeps its brackets and will NOT match the hostname allowlist -> it is
// fail-closed/stripped; if you self-host TURN on an IPv6 literal, add a bracket-aware rule.)
const iceHost = (u: string): string => {
  let h = u.trim();
  h = h.replace(/^[a-z][a-z0-9+.-]*:\/\/?/i, ""); // scheme + optional "//"
  h = h.replace(/^[^@/?]*@/, ""); // optional userinfo user:pass@
  h = h.split(/[?/]/)[0]; // drop ?query and any trailing path
  h = h.replace(/:\d+$/, ""); // drop trailing :port (IPv6 [::1] brackets preserved)
  return h.toLowerCase();
};

export function sanitizeIceServers(list: unknown): IceServer[] {
  if (!Array.isArray(list)) return [];
  const out: IceServer[] = [];
  for (const s of list) {
    const urls = (s as any)?.urls;
    const arr =
      typeof urls === "string" ? [urls] : Array.isArray(urls) ? urls : [];
    const clean = arr.filter(
      (u: unknown) =>
        typeof u === "string" &&
        ALLOWED_ICE_SCHEMES.some((p) => u.startsWith(p)) &&
        TRUSTED_ICE_SCHEMES_GUARD(u) &&
        TRUSTED_ICE_HOSTS.some((re) => re.test(iceHost(u))),
    );
    if (clean.length)
      out.push({
        urls: clean,
        username: (s as any)?.username,
        credential: (s as any)?.credential,
      });
  }
  return out;
}

// scheme allowlist kept as a named guard so a rogue http:/file:/javascript: url is rejected before
// the host check (defense-in-depth against a compromised/MITM socket, same intent as the original).
const TRUSTED_ICE_SCHEMES_GUARD = (u: string): boolean =>
  ALLOWED_ICE_SCHEMES.some((p) => u.startsWith(p));

export function assertEncryptedSdp(sdp: string): boolean {
  if (typeof sdp !== "string" || !sdp) return false;
  // DTLS-SRTP (RFC 8826/8827): a=fingerprint (the DTLS cert hash) + a=setup (role). The literal
  // string "dtls" never appears, and the m-line is "UDP/TLS/RTP/SAVPF" (slash-separated, SAVPF),
  // so the old /dtls/ and /udp tlsv1.2 rtp/saf/ tests rejected every valid SDP.
  const hasFingerprint = /a=fingerprint:/i.test(sdp);
  const hasSetup = /a=setup:(active|passive|actpass)/i.test(sdp);
  // Legacy SDES a=crypto with NO DTLS fingerprint = plaintext media -> fail closed.
  const sdesOnly = /a=crypto:/i.test(sdp) && !hasFingerprint;
  return hasFingerprint && hasSetup && !sdesOnly;
}

export const validPeerId = (id: unknown): id is string => isObjectId(id);
