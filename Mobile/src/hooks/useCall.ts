// src/hooks/useCall.ts
//
// Faithful mobile port of the read backend/web call contract.
//
// SECURITY:
//  - all socket payloads are validated through callSecurity.ts
//  - ICE servers are sanitized through webrtcSecurity.ts
//  - remote SDP is fail-closed through gateSdp/assertEncryptedSdp
//  - ICE candidates are structurally validated
//  - incoming caller metadata/photo is sanitized and media-allowlisted
//  - mobile never sends duration
//  - mobile never trusts route.params for live call state
//
// NATIVE:
//  - react-native-webrtc static import is compiler-probed
//  - expo-audio is used for mic permission (+ fallback audio mode only if incall-manager is absent)
//  - react-native-incall-manager is lazily required, default-export unwrapped, and guarded
//  - expo-image-picker is lazily required for camera permission and guarded
//
// AUDIO ROUTING (earpiece vs loudspeaker):
//  - incall-manager is the SOLE authority for the route while a call is active
//  - it is started AFTER getUserMedia (libwebrtc initialises/overrides the AVAudioSession there)
//  - the route is re-asserted on a short schedule after start / remote track / connected,
//    because libwebrtc re-activates the session asynchronously and resets it to the receiver

import { useCallback, useEffect, useRef, useState } from "react";
import {
  RTCPeerConnection,
  RTCSessionDescription,
  RTCIceCandidate,
  mediaDevices,
  MediaStream,
} from "react-native-webrtc";

import {
  setAudioModeAsync,
  setIsAudioActiveAsync,
  requestRecordingPermissionsAsync,
} from "expo-audio";

import { useSocket } from "../context/SocketContext";
import { useAlert } from "../context/AlertContext";
import { isObjectId } from "../utils/media";
import { sanitizeIceServers } from "../utils/webrtcSecurity";
import { playRingtone, stopRingtone } from "../utils/callSounds";
import {
  sanitizeCallId,
  sanitizePeer,
  sanitizeErrorMessage,
  sanitizeMediaType,
  gateSdp,
  sanitizeIceCandidate,
  mapRejectedStatus,
  mapEndedStatus,
  callStatusLabel,
  type SafePeer,
  type CallUiStatus,
  type CallMediaType,
  type IceCandidateInit,
} from "../utils/callSecurity";

type Phase = "idle" | "outgoing" | "incoming" | "connecting" | "connected";

const MAX_PENDING_CANDIDATES = 100;
const OUTGOING_NO_ANSWER_MS = 30_000;

// libwebrtc re-activates / resets the audio session at several points after the call starts.
// Re-applying the desired route at these offsets (ms) beats those resets.
const ROUTE_REASSERT_DELAYS_MS = [150, 400, 900, 1800, 3500];

const SAFE_END_REASONS = new Set([
  "hangup",
  "declined",
  "missed",
  "timeout",
  "disconnected",
  "busy",
  "blocked",
  "unmatched",
  "inactive",
  "error",
]);

// ---------------------------------------------------------------------------
// incall-manager access
//
// FIX #1 (the most likely cause of "speaker ON still plays on earpiece"):
// react-native-incall-manager does `export default new InCallManager()`. With Metro/Babel,
// `require()` therefore returns `{ __esModule: true, default: instance }`. The old code treated
// that wrapper as the instance, so `icm` was truthy but `icm.start`, `icm.setSpeakerphoneOn`, etc.
// were all undefined and every call was silently swallowed by try/catch. Unwrap `.default`.
// ---------------------------------------------------------------------------
let cachedIcm: any | undefined;

const getInCallManager = (): any => {
  if (cachedIcm !== undefined) return cachedIcm;
  try {
    const mod = require("react-native-incall-manager");
    const inst = mod?.default ?? mod;
    cachedIcm = inst && typeof inst.start === "function" ? inst : null;
  } catch {
    cachedIcm = null;
  }
  if (!cachedIcm) {
    console.warn(
      "[route] react-native-incall-manager NOT available. Install it and rebuild the dev client: " +
        "`cd ios && pod install && npx expo run:ios --device`",
    );
  }
  return cachedIcm;
};

const getImagePicker = (): any => {
  try {
    return require("expo-image-picker");
  } catch {
    return null;
  }
};

// ---------------------------------------------------------------------------
// FIX #2: apply BOTH primitives instead of "force, else transient".
//  - setForceSpeakerphoneOn(bool): persistent (iOS DefaultToSpeaker category option / Android force flag)
//  - setSpeakerphoneOn(bool): transient output-port override (iOS) / speakerphone flag (Android)
// Earlier code returned after the first one succeeded, so if libwebrtc wiped the category option the
// override was never there to back it up (and vice versa). Applying both is idempotent and robust.
// ---------------------------------------------------------------------------
function applySpeakerRoute(icm: any, on: boolean): void {
  if (!icm) return;

  if (typeof icm.setForceSpeakerphoneOn === "function") {
    try {
      icm.setForceSpeakerphoneOn(on);
    } catch (e) {
      console.warn("[route] setForceSpeakerphoneOn failed:", e);
    }
  }

  if (typeof icm.setSpeakerphoneOn === "function") {
    try {
      icm.setSpeakerphoneOn(on);
    } catch (e) {
      console.warn("[route] setSpeakerphoneOn failed:", e);
    }
  }

  console.log("[route] applied speaker =", on);
}

export function useCall() {
  const { socket } = useSocket();
  const toast = useAlert();

  const [phase, setPhase] = useState<Phase>("idle");
  const [status, setStatus] = useState<CallUiStatus>("idle");
  const [callId, setCallId] = useState<string | null>(null);
  const [peer, setPeer] = useState<SafePeer | null>(null);
  const [mediaType, setMediaType] = useState<CallMediaType>("audio");
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isSpeaker, setIsSpeaker] = useState(true);
  const [videoOff, setVideoOff] = useState(false);
  const [cameraUnavailable, setCameraUnavailable] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const socketRef = useRef(socket);
  const toastRef = useRef(toast);

  const phaseRef = useRef<Phase>("idle");
  const callIdRef = useRef<string | null>(null);
  const peerIdRef = useRef<string | null>(null);
  const mediaTypeRef = useRef<CallMediaType>("audio");
  const isCallerRef = useRef(false);
  const isSpeakerRef = useRef(true);
  const isMutedRef = useRef(false);
  const videoOffRef = useRef(false);
  const facingModeRef = useRef<"user" | "environment">("user");
  const peerMetaRef = useRef<{ name: string | null; photo: string | null }>({
    name: null,
    photo: null,
  });

  const pcRef = useRef<any>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pendingLocalStreamRef = useRef<MediaStream | null>(null);
  const pendingCandidatesRef = useRef<IceCandidateInit[]>([]);
  const remoteDescSetRef = useRef(false);
  const connectedEmittedRef = useRef(false);

  const secondsTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const noAnswerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const routeTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const mountedRef = useRef(true);
  const endCallRef = useRef<(reason?: string) => Promise<void> | void>(
    () => {},
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    socketRef.current = socket;
  }, [socket]);

  useEffect(() => {
    toastRef.current = toast;
  }, [toast]);

  useEffect(() => {
    isSpeakerRef.current = isSpeaker;
  }, [isSpeaker]);

  // ---------------------------------------------------------------------------
  // Route re-assertion scheduler
  // ---------------------------------------------------------------------------
  const clearRouteTimers = useCallback(() => {
    routeTimersRef.current.forEach((t) => clearTimeout(t));
    routeTimersRef.current = [];
  }, []);

  // FIX #3: apply now AND on a short schedule. libwebrtc re-activates the AVAudioSession after
  // getUserMedia, after setRemoteDescription, on the first remote track and on `connected`, each time
  // resetting the output to the receiver. A single apply (as before) loses that race.
  const reassertRoute = useCallback(() => {
    clearRouteTimers();

    const run = () => {
      if (phaseRef.current === "idle") return;
      applySpeakerRoute(getInCallManager(), isSpeakerRef.current);
    };

    run();
    ROUTE_REASSERT_DELAYS_MS.forEach((ms) => {
      routeTimersRef.current.push(setTimeout(run, ms));
    });
  }, [clearRouteTimers]);

  // RINGTONES: synchronise the native player with phase (sanctioned Effect use).
  useEffect(() => {
    if (phase === "incoming") {
      void playRingtone();
    }
    return () => {
      void stopRingtone();
    };
  }, [phase]);

  // Re-assert the route the moment the call reaches `connected` (and on the delayed schedule).
  useEffect(() => {
    if (phase === "connected" || phase === "connecting") {
      reassertRoute();
    }
  }, [phase, reassertRoute]);

  const setPhaseSafe = useCallback((p: Phase) => {
    phaseRef.current = p;
    if (mountedRef.current) setPhase(p);
  }, []);

  const setStatusSafe = useCallback((s: CallUiStatus) => {
    if (mountedRef.current) setStatus(s);
  }, []);

  const setCallIdSync = useCallback((id: string | null) => {
    callIdRef.current = id;
    if (mountedRef.current) setCallId(id);
  }, []);

  const clearSecondsTimer = useCallback(() => {
    if (secondsTimerRef.current) {
      clearInterval(secondsTimerRef.current);
      secondsTimerRef.current = null;
    }
  }, []);

  const clearNoAnswerTimer = useCallback(() => {
    if (noAnswerTimerRef.current) {
      clearTimeout(noAnswerTimerRef.current);
      noAnswerTimerRef.current = null;
    }
  }, []);

  const startSecondsTimer = useCallback(() => {
    clearSecondsTimer();
    secondsTimerRef.current = setInterval(() => {
      if (mountedRef.current) setSeconds((s) => s + 1);
    }, 1000);
  }, [clearSecondsTimer]);

  const stopStream = useCallback((stream: any) => {
    try {
      stream?.getTracks?.().forEach((t: any) => {
        try {
          t.stop();
        } catch {}
      });
    } catch {}
  }, []);

  const resetAudio = useCallback(async () => {
    const icm = getInCallManager();

    try {
      // 0 / null = back to default (un-force) so the next call starts clean
      icm?.setForceSpeakerphoneOn?.(null);
    } catch {}

    try {
      icm?.stop?.();
    } catch {}

    try {
      icm?.keepAwake?.(false);
    } catch {}

    try {
      await setIsAudioActiveAsync(false);
    } catch {}

    try {
      await setAudioModeAsync({
        allowsRecording: false,
        shouldRouteThroughEarpiece: false,
        interruptionMode: "mixWithOthers",
      } as any);
    } catch {}
  }, []);

  const configureAudio = useCallback(
    async (mt: CallMediaType, speaker: boolean) => {
      const icm = getInCallManager();
      console.log("[route] configureAudio icm=", !!icm, "speaker=", speaker);

      if (icm) {
        // SOLE-AUTHORITY PATH: incall-manager owns the audio session during the call.
        // expo-audio is deliberately NOT touched here (a second setCategory/setActive clobbers the route).
        try {
          icm.start({
            media: mt === "video" ? "video" : "audio",
            auto: false, // we manage ringtone ourselves; don't let icm play its own ringback
          });
        } catch (e) {
          console.warn("[route] icm.start failed:", e);
        }
        try {
          icm.keepAwake?.();
        } catch {}

        applySpeakerRoute(icm, speaker);
        return;
      }

      // FALLBACK (icm absent): degraded expo-audio routing.
      try {
        await setAudioModeAsync({
          allowsRecording: true,
          shouldRouteThroughEarpiece: !speaker,
          interruptionMode: "doNotMix",
        } as any);
      } catch {}
      try {
        await setIsAudioActiveAsync(true);
      } catch {}
    },
    [],
  );

  const ensurePermissions = useCallback(async (mt: CallMediaType) => {
    const mic = await requestRecordingPermissionsAsync();
    if (!mic.granted) {
      throw new Error("Microphone permission denied");
    }

    if (mt === "video") {
      const picker = getImagePicker();
      try {
        await picker?.requestCameraPermissionsAsync?.();
      } catch {}
    }
  }, []);

  const acquireLocal = useCallback(
    async (mt: CallMediaType): Promise<MediaStream> => {
      await ensurePermissions(mt);

      let stream: any = null;

      if (mt === "video") {
        try {
          stream = await mediaDevices.getUserMedia({
            audio: true,
            video: {
              facingMode: facingModeRef.current,
              frameRate: { ideal: 24, max: 30 },
              width: { ideal: 640 },
              height: { ideal: 480 },
            },
          } as any);

          if (!stream.getVideoTracks().length) {
            stopStream(stream);
            stream = await mediaDevices.getUserMedia({
              audio: true,
              video: false,
            } as any);

            mediaTypeRef.current = "audio";
            if (mountedRef.current) setMediaType("audio");
            if (mountedRef.current) setVideoOff(true);
            if (mountedRef.current) setCameraUnavailable(true);
          }
        } catch {
          stream = await mediaDevices.getUserMedia({
            audio: true,
            video: false,
          } as any);

          mediaTypeRef.current = "audio";
          if (mountedRef.current) setMediaType("audio");
          if (mountedRef.current) setVideoOff(true);
          if (mountedRef.current) setCameraUnavailable(true);
        }
      } else {
        stream = await mediaDevices.getUserMedia({
          audio: true,
          video: false,
        } as any);
      }

      if (!stream) throw new Error("No media stream");

      localStreamRef.current = stream;
      if (mountedRef.current) setLocalStream(stream);

      // FIX #4: configure the audio session AFTER getUserMedia, not before. getUserMedia makes
      // react-native-webrtc initialise its own AVAudioSession (playAndRecord / voiceChat = receiver).
      // Configuring before it meant webrtc overwrote our speaker route immediately.
      await configureAudio(mediaTypeRef.current, isSpeakerRef.current);
      reassertRoute();

      return stream;
    },
    [configureAudio, ensurePermissions, reassertRoute, stopStream],
  );

  const emit = useCallback((event: string, payload?: any) => {
    try {
      socketRef.current?.emit(event, payload);
    } catch {}
  }, []);

  const emitSignal = useCallback(
    (payload: any) => {
      emit("call:signal", payload);
    },
    [emit],
  );

  const teardown = useCallback(async () => {
    clearSecondsTimer();
    clearNoAnswerTimer();
    clearRouteTimers();

    pendingCandidatesRef.current = [];
    remoteDescSetRef.current = false;
    connectedEmittedRef.current = false;

    const pc = pcRef.current;
    pcRef.current = null;

    if (pc) {
      try {
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.onconnectionstatechange = null;
        pc.oniceconnectionstatechange = null;
        pc.onnegotiationneeded = null;
      } catch {}

      try {
        pc.close();
      } catch {}
    }

    stopStream(localStreamRef.current);
    stopStream(pendingLocalStreamRef.current);

    localStreamRef.current = null;
    pendingLocalStreamRef.current = null;

    callIdRef.current = null;
    peerIdRef.current = null;
    isCallerRef.current = false;
    isMutedRef.current = false;
    videoOffRef.current = false;

    if (mountedRef.current) {
      setLocalStream(null);
      setRemoteStream(null);
      setCallId(null);
      setPeer(null);
      setSeconds(0);
      setIsMuted(false);
      setVideoOff(false);
      setCameraUnavailable(false);
    }

    await resetAudio();

    setPhaseSafe("idle");
  }, [
    clearNoAnswerTimer,
    clearRouteTimers,
    clearSecondsTimer,
    resetAudio,
    setPhaseSafe,
    stopStream,
  ]);

  const finalize = useCallback(
    (s: CallUiStatus) => {
      setStatusSafe(s);
      setPhaseSafe("idle");

      const label = callStatusLabel(s, {
        isVideo: mediaTypeRef.current === "video",
        seconds: 0,
      });

      if (s !== "idle") {
        try {
          toastRef.current?.info?.(label);
        } catch {}
      }
    },
    [setPhaseSafe, setStatusSafe],
  );

  const endCall = useCallback(
    async (reason = "hangup") => {
      if (phaseRef.current === "idle") {
        await teardown();
        return;
      }

      const cid = callIdRef.current;
      const safeReason = SAFE_END_REASONS.has(reason) ? reason : "hangup";

      if (cid) {
        emit("call:end", { callId: cid, reason: safeReason });
      }

      const st: CallUiStatus =
        safeReason === "timeout"
          ? "no-answer"
          : safeReason === "declined"
            ? "declined"
            : safeReason === "error"
              ? "failed"
              : phaseRef.current === "outgoing" && !cid
                ? "canceled"
                : "ended";

      finalize(st);
      await teardown();
    },
    [emit, finalize, teardown],
  );

  useEffect(() => {
    endCallRef.current = endCall;
  }, [endCall]);

  const attachLocalCanonical = useCallback((pc: any, stream: any) => {
    const addTrack = (track: any) => {
      if (!track) return;

      if (typeof pc.addTransceiver === "function") {
        pc.addTransceiver(track, {
          direction: "sendrecv",
          streams: [stream],
        } as any);
      } else if (typeof pc.addTrack === "function") {
        pc.addTrack(track, stream);
      }
    };

    const audio = stream.getAudioTracks?.()[0];
    const video = stream.getVideoTracks?.()[0];

    addTrack(audio);
    addTrack(video);
  }, []);

  const attachToOfferedTransceivers = useCallback(
    async (pc: any, stream: any) => {
      const tracks = stream.getTracks?.() || [];
      const transceivers =
        typeof pc.getTransceivers === "function" ? pc.getTransceivers() : [];

      const addTrack = (track: any) => {
        if (!track) return;

        if (typeof pc.addTransceiver === "function") {
          pc.addTransceiver(track, {
            direction: "sendrecv",
            streams: [stream],
          } as any);
        } else if (typeof pc.addTrack === "function") {
          pc.addTrack(track, stream);
        }
      };

      for (const track of tracks) {
        let tr = transceivers.find(
          (t: any) =>
            t?.receiver?.track?.kind === track.kind &&
            t?.direction !== "inactive" &&
            !t?.sender?.track,
        );

        if (!tr) {
          tr = transceivers.find(
            (t: any) =>
              t?.receiver?.track?.kind === track.kind &&
              t?.direction !== "inactive",
          );
        }

        if (tr) {
          try {
            tr.direction = "sendrecv";
          } catch {}

          if (tr.sender) {
            try {
              await tr.sender.replaceTrack(track);
              continue;
            } catch {}
          }

          addTrack(track);
        } else {
          addTrack(track);
        }
      }
    },
    [],
  );

  const flushPendingCandidates = useCallback(async (pc: any) => {
    const list = pendingCandidatesRef.current.splice(0, MAX_PENDING_CANDIDATES);

    for (const c of list) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c as any));
      } catch {}
    }
  }, []);

  const buildPc = useCallback(
    (iceServers: any[]) => {
      const pc = new RTCPeerConnection({
        iceServers: sanitizeIceServers(iceServers),
      } as any);

      pc.onicecandidate = (e: any) => {
        const candidate = e?.candidate?.toJSON?.();
        if (!candidate) return;
        if (!callIdRef.current || !peerIdRef.current) return;

        emitSignal({
          callId: callIdRef.current,
          to: peerIdRef.current,
          candidate,
        });
      };

      pc.ontrack = (e: any) => {
        const stream =
          e?.streams?.[0] || (e?.track ? new MediaStream([e.track]) : null);

        if (stream && mountedRef.current) {
          setRemoteStream(stream);
        }

        // Remote audio starting is another point where libwebrtc resets the route.
        if (e?.track?.kind === "audio") {
          reassertRoute();
        }
      };

      pc.onconnectionstatechange = () => {
        const st = pc.connectionState;

        if (st === "connected") {
          if (!connectedEmittedRef.current && callIdRef.current) {
            connectedEmittedRef.current = true;
            emit("call:connected", { callId: callIdRef.current });
            startSecondsTimer();
          }

          setPhaseSafe("connected");
          setStatusSafe("connected");
          reassertRoute();
        } else if (st === "failed") {
          void endCallRef.current?.("error");
        }
      };

      return pc;
    },
    [
      emit,
      emitSignal,
      reassertRoute,
      setPhaseSafe,
      setStatusSafe,
      startSecondsTimer,
    ],
  );

  const establishCallerMedia = useCallback(
    async (pc: any, cid: string) => {
      const stream = await acquireLocal(mediaTypeRef.current);
      attachLocalCanonical(pc, stream);

      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: mediaTypeRef.current === "video",
      } as any);

      await pc.setLocalDescription(offer);

      const desc = pc.localDescription;
      if (desc && peerIdRef.current) {
        emitSignal({
          callId: cid,
          to: peerIdRef.current,
          sdp: desc,
        });
      }
    },
    [acquireLocal, attachLocalCanonical, emitSignal],
  );

  const startCall = useCallback(
    async (
      to: string,
      mt: CallMediaType,
      conversationId?: string,
      peerMeta?: { name?: string | null; photo?: string | null },
    ) => {
      if (phaseRef.current !== "idle") return;

      const safeTo = isObjectId(to) ? to : null;
      if (!safeTo) return;

      const safeMt = sanitizeMediaType(mt) || "audio";

      mediaTypeRef.current = safeMt;
      isCallerRef.current = true;
      peerIdRef.current = safeTo;

      setError(null);
      setMediaType(safeMt);
      peerMetaRef.current = {
        name: peerMeta?.name ?? null,
        photo: peerMeta?.photo ?? null,
      };
      setPeer({ _id: safeTo, ...peerMetaRef.current });
      setPhaseSafe("outgoing");
      setStatusSafe("outgoing");

      emit("call:start", {
        to: safeTo,
        mediaType: safeMt,
        conversationId:
          conversationId && isObjectId(conversationId)
            ? conversationId
            : undefined,
      });

      clearNoAnswerTimer();
      noAnswerTimerRef.current = setTimeout(() => {
        if (phaseRef.current !== "outgoing") return;
        // Single exit path: emits call:end (if we have a callId), finalizes, tears down.
        void endCallRef.current?.("timeout");
      }, OUTGOING_NO_ANSWER_MS);
    },
    [clearNoAnswerTimer, emit, setPhaseSafe, setStatusSafe],
  );

  const acceptCall = useCallback(async () => {
    if (
      phaseRef.current !== "incoming" ||
      !callIdRef.current ||
      !peerIdRef.current
    )
      return;

    setPhaseSafe("connecting");
    setStatusSafe("connecting");

    try {
      const stream = await acquireLocal(mediaTypeRef.current);
      pendingLocalStreamRef.current = stream;

      emit("call:accept", { callId: callIdRef.current });
    } catch (e: any) {
      const msg = sanitizeErrorMessage(e?.message);
      if (mountedRef.current) setError(msg);

      if (callIdRef.current) {
        emit("call:reject", {
          callId: callIdRef.current,
          reason: "declined",
        });
      }

      finalize("failed");
      await teardown();
    }
  }, [acquireLocal, emit, finalize, setPhaseSafe, setStatusSafe, teardown]);

  const rejectCall = useCallback(() => {
    if (phaseRef.current !== "incoming" || !callIdRef.current) return;

    emit("call:reject", {
      callId: callIdRef.current,
      reason: "declined",
    });

    finalize("declined");
    void teardown();
  }, [emit, finalize, teardown]);

  // Pure handlers: side effects live in the handler body, state mirrors the ref.
  const toggleMute = useCallback(() => {
    const next = !isMutedRef.current;
    isMutedRef.current = next;
    localStreamRef.current?.getAudioTracks?.().forEach((t: any) => {
      t.enabled = !next;
    });
    setIsMuted(next);
  }, []);

  const toggleVideo = useCallback(() => {
    const next = !videoOffRef.current;
    videoOffRef.current = next;
    localStreamRef.current?.getVideoTracks?.().forEach((t: any) => {
      t.enabled = !next;
    });
    setVideoOff(next);
  }, []);

  const toggleCamera = useCallback(async () => {
    if (mediaTypeRef.current !== "video" || videoOffRef.current) return;
    const stream = localStreamRef.current;
    const videoTrack = stream?.getVideoTracks?.()[0];
    if (!videoTrack) return;

    const nextFacing =
      facingModeRef.current === "user" ? "environment" : "user";
    const pc = pcRef.current;
    const videoSender =
      typeof pc?.getSenders === "function"
        ? pc.getSenders().find((s: any) => s?.track?.kind === "video")
        : null;

    if (typeof (videoSender as any)?._switchCamera === "function") {
      try {
        (videoSender as any)._switchCamera();
        facingModeRef.current = nextFacing;
        return;
      } catch {}
    }
    if (typeof (videoTrack as any)._switchCamera === "function") {
      try {
        (videoTrack as any)._switchCamera();
        facingModeRef.current = nextFacing;
        return;
      } catch {}
    }

    try {
      const fresh = await mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: nextFacing,
          frameRate: { ideal: 24, max: 30 },
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
      } as any);
      const newTrack = fresh.getVideoTracks()[0];
      if (!newTrack) return;
      if (videoSender && typeof videoSender.replaceTrack === "function") {
        await videoSender.replaceTrack(newTrack);
      }
      const audioTrack = stream.getAudioTracks?.()[0];
      const preview = audioTrack
        ? new MediaStream([audioTrack, newTrack])
        : new MediaStream([newTrack]);
      try {
        videoTrack.stop();
      } catch {}
      localStreamRef.current = preview;
      if (mountedRef.current) setLocalStream(preview);
      facingModeRef.current = nextFacing;

      // getUserMedia can reset the audio session again.
      reassertRoute();
    } catch (e) {
      console.warn("[camera] flip failed", e);
    }
  }, [reassertRoute]);

  // SPEAKER TOGGLE: pure state update + route work in the handler body.
  // incall-manager is the sole authority; the route is applied now and re-asserted on a schedule
  // so libwebrtc cannot silently revert it.
  const toggleSpeaker = useCallback(() => {
    const next = !isSpeakerRef.current;
    isSpeakerRef.current = next;
    setIsSpeaker(next);

    if (phaseRef.current === "idle") return; // nothing to route yet; applied on call start
    reassertRoute();
  }, [reassertRoute]);

  useEffect(() => {
    if (!socket) return;

    const onReady = (payload: any) => {
      const cid = sanitizeCallId(payload?.callId);
      const to = typeof payload?.to === "string" ? payload.to : null;
      const mt = sanitizeMediaType(payload?.mediaType);
      const ice = payload?.iceServers;

      if (!cid || !to || !isObjectId(to) || !mt) return;
      if (phaseRef.current !== "outgoing") return;
      if (pcRef.current) return;
      // server must echo the callee we asked for
      if (peerIdRef.current && to !== peerIdRef.current) return;

      callIdRef.current = cid;
      peerIdRef.current = to;
      mediaTypeRef.current = mt;
      isCallerRef.current = true;

      setCallIdSync(cid);
      setMediaType(mt);
      setPeer({ _id: to, ...peerMetaRef.current });

      const pc = buildPc(ice);
      pcRef.current = pc;
    };

    const onAccepted = async (payload: any) => {
      const cid = sanitizeCallId(payload?.callId);

      if (!cid || cid !== callIdRef.current) return;
      if (phaseRef.current !== "outgoing") return;

      clearNoAnswerTimer();
      setPhaseSafe("connecting");
      setStatusSafe("connecting");

      const pc = pcRef.current;
      if (!pc) return;

      try {
        await establishCallerMedia(pc, cid);
      } catch (e: any) {
        if (mountedRef.current) setError(sanitizeErrorMessage(e?.message));
        await endCallRef.current?.("error");
      }
    };

    const onRing = (payload: any) => {
      const cid = sanitizeCallId(payload?.callId);
      const from = sanitizePeer(payload?.from);
      const mt = sanitizeMediaType(payload?.mediaType);
      const ice = payload?.iceServers;

      // duplicate ring for the call we're already handling -> ignore (don't reject our own call)
      if (cid && cid === callIdRef.current) return;

      if (!cid || !from || !mt) {
        if (cid) emit("call:reject", { callId: cid, reason: "busy" });
        return;
      }

      if (phaseRef.current !== "idle") {
        emit("call:reject", { callId: cid, reason: "busy" });
        return;
      }

      callIdRef.current = cid;
      peerIdRef.current = from._id;
      mediaTypeRef.current = mt;
      isCallerRef.current = false;

      setCallIdSync(cid);
      setPeer(from);
      setMediaType(mt);
      setError(null);
      setPhaseSafe("incoming");
      setStatusSafe("incoming");

      try {
        const pc = buildPc(ice);
        pcRef.current = pc;
      } catch {
        emit("call:reject", { callId: cid, reason: "busy" });
        finalize("failed");
        void teardown();
      }
    };

    const onDismiss = (payload: any) => {
      const cid = sanitizeCallId(payload?.callId);

      if (phaseRef.current === "incoming" && cid && cid === callIdRef.current) {
        finalize("canceled");
        void teardown();
      }
    };

    const onRejected = (payload: any) => {
      const cid = sanitizeCallId(payload?.callId);
      if (!cid || cid !== callIdRef.current) return;

      finalize(mapRejectedStatus(payload?.reason));
      void teardown();
    };

    const onEnded = (payload: any) => {
      const cid = sanitizeCallId(payload?.callId);
      if (!cid || cid !== callIdRef.current) return;

      finalize(mapEndedStatus(payload));
      void teardown();
    };

    const onBusy = () => {
      if (phaseRef.current !== "outgoing") return;

      finalize("busy");
      void teardown();
    };

    const onSignal = async (payload: any) => {
      const cid = sanitizeCallId(payload?.callId);
      if (!cid || cid !== callIdRef.current) return;

      const pc = pcRef.current;
      if (!pc) return;

      const rawFrom = payload?.from;
      const fromId =
        typeof rawFrom === "string"
          ? rawFrom
          : rawFrom && typeof rawFrom === "object"
            ? rawFrom._id
            : null;

      if (!fromId || !isObjectId(fromId)) return;
      if (peerIdRef.current && String(fromId) !== peerIdRef.current) return;

      if (payload?.sdp) {
        const sdpObj = payload.sdp;

        if (
          !sdpObj ||
          typeof sdpObj !== "object" ||
          typeof sdpObj.sdp !== "string" ||
          !["offer", "answer"].includes(sdpObj.type)
        )
          return;

        if (!gateSdp(sdpObj.sdp)) return;

        try {
          await pc.setRemoteDescription(
            new RTCSessionDescription({
              type: sdpObj.type,
              sdp: sdpObj.sdp,
            } as any),
          );

          remoteDescSetRef.current = true;

          await flushPendingCandidates(pc);

          if (pendingLocalStreamRef.current) {
            await attachToOfferedTransceivers(
              pc,
              pendingLocalStreamRef.current,
            );
            pendingLocalStreamRef.current = null;
          }

          if ((pc as any).signalingState === "have-remote-offer") {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);

            const desc = pc.localDescription;
            if (desc && peerIdRef.current) {
              emitSignal({
                callId: cid,
                to: peerIdRef.current,
                sdp: desc,
              });
            }
          }

          // Negotiation is another libwebrtc session re-activation point.
          reassertRoute();
        } catch (e) {
          console.warn("setRemoteDescription failed", e);
        }
      } else if (payload?.candidate) {
        const clean = sanitizeIceCandidate(payload.candidate);
        if (!clean) return;

        if (remoteDescSetRef.current) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(clean as any));
          } catch {}
        } else if (
          pendingCandidatesRef.current.length < MAX_PENDING_CANDIDATES
        ) {
          pendingCandidatesRef.current.push(clean);
        }
      }
    };

    const onError = (payload: any) => {
      const msg = sanitizeErrorMessage(payload?.message);
      if (mountedRef.current) setError(msg);

      if (phaseRef.current !== "idle") {
        finalize("failed");
        void teardown();
      }
    };

    socket.on("call:ready", onReady);
    socket.on("call:accepted", onAccepted);
    socket.on("call:ring", onRing);
    socket.on("call:dismiss", onDismiss);
    socket.on("call:rejected", onRejected);
    socket.on("call:ended", onEnded);
    socket.on("call:busy", onBusy);
    socket.on("call:signal", onSignal);
    socket.on("call_error", onError);

    return () => {
      socket.off("call:ready", onReady);
      socket.off("call:accepted", onAccepted);
      socket.off("call:ring", onRing);
      socket.off("call:dismiss", onDismiss);
      socket.off("call:rejected", onRejected);
      socket.off("call:ended", onEnded);
      socket.off("call:busy", onBusy);
      socket.off("call:signal", onSignal);
      socket.off("call_error", onError);
    };
  }, [
    attachToOfferedTransceivers,
    buildPc,
    clearNoAnswerTimer,
    emit,
    emitSignal,
    establishCallerMedia,
    finalize,
    flushPendingCandidates,
    reassertRoute,
    setCallIdSync,
    setPhaseSafe,
    setStatusSafe,
    socket,
    teardown,
  ]);

  useEffect(() => {
    return () => {
      if (phaseRef.current !== "idle" && callIdRef.current) {
        try {
          socketRef.current?.emit("call:end", {
            callId: callIdRef.current,
            reason: "disconnected",
          });
        } catch {}
      }

      clearSecondsTimer();
      clearNoAnswerTimer();
      clearRouteTimers();

      const pc = pcRef.current;
      pcRef.current = null;

      if (pc) {
        try {
          pc.onicecandidate = null;
          pc.ontrack = null;
          pc.onconnectionstatechange = null;
          pc.oniceconnectionstatechange = null;
          pc.onnegotiationneeded = null;
        } catch {}

        try {
          pc.close();
        } catch {}
      }

      stopStream(localStreamRef.current);
      stopStream(pendingLocalStreamRef.current);

      localStreamRef.current = null;
      pendingLocalStreamRef.current = null;

      void resetAudio();
    };
  }, [
    clearNoAnswerTimer,
    clearRouteTimers,
    clearSecondsTimer,
    resetAudio,
    stopStream,
  ]);

  const statusLabel = callStatusLabel(status, {
    isVideo: mediaType === "video",
    seconds,
  });

  return {
    phase,
    status,
    statusLabel,
    callId,
    peer,
    mediaType,
    localStream,
    remoteStream,
    isMuted,
    isSpeaker,
    videoOff,
    seconds,
    error,

    startCall,
    acceptCall,
    rejectCall,
    endCall,

    toggleMute,
    toggleVideo,
    toggleSpeaker,
    toggleCamera,
    cameraUnavailable,
    supportsSpeaker: true,
    supportsScreenShare: false,
  };
}

export type UseCallReturn = ReturnType<typeof useCall>;

export default useCall;
