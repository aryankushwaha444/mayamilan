// src/utils/callSounds.ts
// Ringtone via LAZY expo-audio so a stale/unlinked native build degrades to silence
// instead of crashing the bundle (the original ExponentAV lesson — that intent is kept).
//
// WHAT WAS WRONG: the body required expo-audio but called the expo-av API surface —
// `new Audio.Sound()`, `loadAsync`, `setIsLoopingAsync`, `playAsync`, `stopAsync`,
// `unloadAsync`, `player.remove()`. expo-audio has NO `Audio.Sound` class and none of
// those `*Async` methods, so the FIRST line in the try threw and the bare `catch {}`
// swallowed it -> playRingtone() did nothing, every time -> the ringtone was
// structurally dead. That is the "no sound on incoming call" symptom, and the silent
// catch is why it never surfaced. (Same meta-lesson as the silent gateSdp /
// sanitizeIceServers returns earlier in this thread: a swallowed failure hides the bug.)
//
// THE FIX: real expo-audio API — setAudioModeAsync({ playsInSilentModeIOS: true }) (the
// flag that lets a ringtone bypass iOS's silent/ringer switch, a top "silent" cause),
// createAudioPlayer(source), player.loop = true, player.play(), player.pause()/seekTo(0)/
// remove(). The catch now LOGS so any future breakage is diagnosable, not invisible.
//
// SCOPE HONESTY: this file is the RINGTONE only. It does NOT play message or notification
// sounds — those live in a separate module I haven't seen. Fixing this restores the call
// ringtone but NOT, by itself, the message/notification chime. If all three were silent
// from ONE cause it's the iOS silent switch / audio mode (playsInSilentModeIOS handles
// that for the ringtone); the message/notification player needs its own check + the same
// mode flag. Paste that module (grep: notification.wav / playAsync / createAudioPlayer /
// new Audio() in Mobile/src) and I'll fix it the same way.

const RING = require("../../assets/sounds/incoming-ringtone.mp3");

let player: any = null;
let modeSet = false;

export async function playRingtone(): Promise<void> {
  try {
    const { createAudioPlayer, setAudioModeAsync } = require("expo-audio");

    // Allow playback through the iOS silent/ringer switch. Once per process; the native
    // audio mode persists, so re-setting on every ring is unnecessary.
    if (!modeSet) {
      await setAudioModeAsync({
        playsInSilentModeIOS: true,
        allowsRecording: false,
      });
      modeSet = true;
    }

    // Tear down any lingering player before making a fresh one (a looping ringtone must
    // not stack multiple native players).
    if (player) {
      try {
        player.remove();
      } catch {}
      player = null;
    }

    player = createAudioPlayer(RING); // expo-audio factory, not `new Audio.Sound()`
    player.loop = true; // expo-audio boolean property, not setIsLoopingAsync
    player.play(); // expo-audio play(), not playAsync()
  } catch (e) {
    // Log, don't swallow — a silent catch is exactly what hid the API mismatch.
    console.warn("callSounds/playRingtone failed:", e);
  }
}

export async function stopRingtone(): Promise<void> {
  try {
    if (player) {
      player.pause(); // expo-audio pause(), not stopAsync()
      player.seekTo(0); // rewind so the next incoming ring starts at 0
      player.remove(); // expo-audio remove() frees the native player (not unloadAsync)
    }
  } catch (e) {
    console.warn("callSounds/stopRingtone failed:", e);
  } finally {
    player = null;
  }
}
