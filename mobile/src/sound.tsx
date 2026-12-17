import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import * as SecureStore from "expo-secure-store";
import * as Speech from "expo-speech";
import { useEffect, useState } from "react";
import { Platform, Vibration, View } from "react-native";

import { colors } from "@/ui";

const KEY = "quantivo.sound";

export type SoundPrefs = {
  muted: boolean;
  scanners: string[];
  voice: string;
  vibrate: boolean;
};

export type DeviceVoice = {
  name: string;
  lang: string;
  preferred: boolean;
  id?: string;
};

export type SpokenCall = {
  id: string;
  symbol: string;
  side: string;
  guide?: string;
  scanner_name?: string;
};

const listeners = new Set<() => void>();
const primed = new Map<string, Set<string>>();
let audio: AudioContext | null = null;
let tone: AudioPlayer | null = null;
let deviceVoices: DeviceVoice[] = [];
let memory: SoundPrefs = { muted: false, scanners: [], voice: "", vibrate: true };
const waited = new Map<string, Set<string>>();
const entryHeard = new Map<string, Set<string>>();

function parsePrefs(raw: string | null): SoundPrefs | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<SoundPrefs>;
    return {
      muted: Boolean(parsed.muted),
      scanners: Array.isArray(parsed.scanners) ? parsed.scanners.filter((item) => typeof item === "string") : [],
      voice: typeof parsed.voice === "string" ? parsed.voice : "",
      vibrate: parsed.vibrate !== false,
    };
  } catch {
    return null;
  }
}

export function readSound(): SoundPrefs {
  if (Platform.OS !== "web") {
    return memory;
  }
  try {
    const stored = parsePrefs(localStorage.getItem(KEY));
    if (stored) {
      memory = stored;
      return stored;
    }
  } catch {
    // The browser blocked storage. The choice lasts for this page.
  }
  return memory;
}

function writeSound(prefs: SoundPrefs) {
  memory = prefs;
  if (Platform.OS === "web") {
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch {
      // The browser blocked storage. The choice lasts for this page.
    }
  } else {
    void SecureStore.setItemAsync(KEY, JSON.stringify(prefs)).catch(() => undefined);
  }
  for (const listener of listeners) {
    listener();
  }
}

export function loadStoredSound(): void {
  if (Platform.OS === "web") {
    return;
  }
  void SecureStore.getItemAsync(KEY)
    .then((raw) => {
      const stored = parsePrefs(raw);
      if (!stored) {
        return;
      }
      memory = stored;
      for (const listener of listeners) {
        listener();
      }
    })
    .catch(() => undefined);
}

export function subscribeSound(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSound(): SoundPrefs {
  const [prefs, setPrefs] = useState<SoundPrefs>({ muted: false, scanners: [], voice: "", vibrate: true });
  useEffect(() => {
    setPrefs(readSound());
    return subscribeSound(() => setPrefs(readSound()));
  }, []);
  return prefs;
}

export function toggleMuted(): void {
  const current = readSound();
  const muted = !current.muted;
  writeSound({ ...current, muted });
  if (!muted) {
    return;
  }
  if (Platform.OS !== "web") {
    void Speech.stop();
    tone?.pause();
    return;
  }
  if (typeof window !== "undefined" && window.speechSynthesis) {
    window.speechSynthesis.cancel();
  }
}

export function toggleScannerMute(scannerId: string): void {
  const current = readSound();
  const scanners = current.scanners.includes(scannerId)
    ? current.scanners.filter((item) => item !== scannerId)
    : [...current.scanners, scannerId];
  writeSound({ ...current, scanners });
}

export function setVoice(name: string): void {
  writeSound({ ...readSound(), voice: name });
}

export function toggleVibrate(): void {
  writeSound({ ...readSound(), vibrate: !readSound().vibrate });
}

function rememberVoices(list: DeviceVoice[]) {
  deviceVoices = list;
}

export function loadDeviceVoices(): void {
  if (Platform.OS === "web") {
    return;
  }
  void Speech.getAvailableVoicesAsync()
    .then((list) => {
      rememberVoices(
        list.map((voice) => ({
          name: voice.name,
          lang: voice.language,
          preferred: voice.quality === "Enhanced",
          id: voice.identifier,
        })),
      );
    })
    .catch(() => undefined);
}

export function useDeviceVoices(): DeviceVoice[] {
  const [voices, setVoices] = useState<DeviceVoice[]>(deviceVoices);
  useEffect(() => {
    if (Platform.OS !== "web") {
      let live = true;
      void Speech.getAvailableVoicesAsync()
        .then((list) => {
          if (!live) {
            return;
          }
          const next = list.map((voice) => ({
            name: voice.name,
            lang: voice.language,
            preferred: voice.quality === "Enhanced",
            id: voice.identifier,
          }));
          rememberVoices(next);
          setVoices(next);
        })
        .catch(() => undefined);
      return () => {
        live = false;
      };
    }
    if (typeof window === "undefined" || !window.speechSynthesis) {
      return;
    }
    const load = () => {
      const next = window.speechSynthesis.getVoices().map((voice) => ({
        name: voice.name,
        lang: voice.lang,
        preferred: voice.default,
      }));
      rememberVoices(next);
      setVoices(next);
    };
    load();
    window.speechSynthesis.addEventListener("voiceschanged", load);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", load);
  }, []);
  return voices;
}

export function activeVoiceName(voices: DeviceVoice[], saved: string): string {
  if (saved && voices.some((voice) => voice.name === saved)) {
    return saved;
  }
  const norm = (lang: string) => lang.toLowerCase().replace(/_/g, "-");
  const indian = voices.find((voice) => norm(voice.lang).startsWith("en-in"));
  if (indian) {
    return indian.name;
  }
  const english = voices.find((voice) => norm(voice.lang).startsWith("en"));
  if (english) {
    return english.name;
  }
  // Do not fall back to the device default when it is German/Hindi/etc. — prefer first English-capable
  // name already handled; otherwise keep a stable first voice so Settings can override.
  return voices[0]?.name ?? "";
}

export function previewSound(): void {
  unlockSound();
  pulse();
  announce("Buy HDFCLIFE. Mani's Channel.");
}

export function previewVibrate(): void {
  pulse(true);
}

export function unlockSound(): void {
  if (typeof window === "undefined") {
    return;
  }
  const Ctx = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) {
    return;
  }
  if (!audio) {
    audio = new Ctx();
  }
  void audio.resume();
}

/** Remember every actionable id seen. Speak only an id that was not on an earlier list.
 *  Mani's also speaks once when a call that was Waiting becomes Entry. */
export function hearCalls(scannerId: string, scannerName: string, calls: SpokenCall[]): void {
  const prior = primed.get(scannerId);
  const seenWaiting = waited.get(scannerId) ?? new Set<string>();
  const saidEntry = entryHeard.get(scannerId) ?? new Set<string>();
  if (!prior) {
    primed.set(
      scannerId,
      new Set(calls.map((call) => call.id)),
    );
    for (const call of calls) {
      if (call.guide === "waiting") {
        seenWaiting.add(call.id);
      }
    }
    waited.set(scannerId, seenWaiting);
    entryHeard.set(scannerId, saidEntry);
    return;
  }
  const fresh = calls.filter((call) => !prior.has(call.id));
  const entries: SpokenCall[] = [];
  for (const call of calls) {
    prior.add(call.id);
    if (call.guide === "waiting") {
      seenWaiting.add(call.id);
    }
    if (call.guide === "entry" && seenWaiting.has(call.id) && !saidEntry.has(call.id)) {
      saidEntry.add(call.id);
      entries.push(call);
    }
  }
  waited.set(scannerId, seenWaiting);
  entryHeard.set(scannerId, saidEntry);
  const lines: string[] = [];
  if (fresh.length > 0) {
    lines.push(
      fresh.length > 3
        ? `${fresh.length} new calls on ${scannerName}.`
        : `${fresh.map((call) => `${call.side === "SELL" ? "Sell" : "Buy"} ${call.symbol}.`).join(" ")} ${scannerName}.`,
    );
  }
  if (entries.length > 0) {
    lines.push(
      entries.length > 3
        ? `${entries.length} Mani's entries.`
        : `${entries.map((call) => `Entry ${call.symbol}.`).join(" ")} ${scannerName}.`,
    );
  }
  if (lines.length === 0) {
    return;
  }
  const prefs = readSound();
  const silent = prefs.muted || prefs.scanners.includes(scannerId);
  pulse();
  if (silent) {
    return;
  }
  announce(lines.join(" "));
}

function announce(line: string) {
  playTone();
  if (Platform.OS !== "web") {
    const chosen = deviceVoices.find((voice) => voice.name === activeVoiceName(deviceVoices, readSound().voice));
    void Speech.stop().then(() => {
      Speech.speak(line, {
        language: chosen?.lang || "en-IN",
        voice: chosen?.id,
        rate: 1,
      });
    });
    return;
  }
  if (typeof window === "undefined" || !window.speechSynthesis) {
    return;
  }
  const uttered = new SpeechSynthesisUtterance(line);
  const chosen = window.speechSynthesis
    .getVoices()
    .find((voice) => voice.name === activeVoiceName(readSoundVoices(), readSound().voice));
  uttered.lang = chosen?.lang || "en-IN";
  if (chosen) {
    uttered.voice = chosen;
  }
  uttered.rate = 1;
  window.speechSynthesis.speak(uttered);
}

function pulse(force = false) {
  if (!force && !readSound().vibrate) {
    return;
  }
  if (Platform.OS === "web") {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate([90, 50, 90, 50, 220]);
    }
    return;
  }
  Vibration.vibrate([0, 90, 50, 90, 50, 220]);
}

function playTone() {
  if (Platform.OS === "web") {
    chime();
    return;
  }
  try {
    if (!tone) {
      void setAudioModeAsync({ playsInSilentMode: true, interruptionMode: "mixWithOthers" }).catch(() => undefined);
      tone = createAudioPlayer(require("../assets/chime.wav"));
    }
    void tone.seekTo(0).then(() => tone?.play());
  } catch {
    // The spoken line still plays when the tone file cannot be opened.
  }
}

function readSoundVoices(): DeviceVoice[] {
  return window.speechSynthesis.getVoices().map((voice) => ({
    name: voice.name,
    lang: voice.lang,
    preferred: voice.default,
  }));
}

function chime() {
  if (!audio) {
    return;
  }
  const start = audio.currentTime;
  const gain = audio.createGain();
  gain.connect(audio.destination);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.08, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.28);
  const tone = audio.createOscillator();
  tone.type = "sine";
  tone.frequency.setValueAtTime(880, start);
  tone.connect(gain);
  tone.start(start);
  tone.stop(start + 0.3);
}

export function SoundMark({ muted, size = 22 }: { muted: boolean; size?: number }) {
  const scale = size / 22;
  const ink = colors.ink;
  return (
    <View style={{ width: size, height: size }} accessibilityElementsHidden importantForAccessibility="no">
      <View
        style={{
          position: "absolute",
          left: 1 * scale,
          top: 7 * scale,
          width: 5 * scale,
          height: 8 * scale,
          backgroundColor: ink,
          borderRadius: 1,
        }}
      />
      <View
        style={{
          position: "absolute",
          left: 6 * scale,
          top: 4 * scale,
          width: 0,
          height: 0,
          borderTopWidth: 7 * scale,
          borderBottomWidth: 7 * scale,
          borderLeftWidth: 6 * scale,
          borderTopColor: "transparent",
          borderBottomColor: "transparent",
          borderLeftColor: ink,
        }}
      />
      {muted ? (
        <>
          <View
            style={{
              position: "absolute",
              left: 13 * scale,
              top: 10 * scale,
              width: 8 * scale,
              height: Math.max(2, 1.6 * scale),
              backgroundColor: ink,
              borderRadius: 1,
              transform: [{ rotate: "45deg" }],
            }}
          />
          <View
            style={{
              position: "absolute",
              left: 13 * scale,
              top: 10 * scale,
              width: 8 * scale,
              height: Math.max(2, 1.6 * scale),
              backgroundColor: ink,
              borderRadius: 1,
              transform: [{ rotate: "-45deg" }],
            }}
          />
        </>
      ) : (
        <>
          <View
            style={{
              position: "absolute",
              left: 13 * scale,
              top: 7 * scale,
              width: 4 * scale,
              height: 8 * scale,
              borderTopWidth: Math.max(1.5, 1.5 * scale),
              borderRightWidth: Math.max(1.5, 1.5 * scale),
              borderBottomWidth: Math.max(1.5, 1.5 * scale),
              borderColor: ink,
              borderTopRightRadius: 6 * scale,
              borderBottomRightRadius: 6 * scale,
            }}
          />
          <View
            style={{
              position: "absolute",
              left: 16 * scale,
              top: 4 * scale,
              width: 5 * scale,
              height: 14 * scale,
              borderTopWidth: Math.max(1.5, 1.5 * scale),
              borderRightWidth: Math.max(1.5, 1.5 * scale),
              borderBottomWidth: Math.max(1.5, 1.5 * scale),
              borderColor: ink,
              borderTopRightRadius: 8 * scale,
              borderBottomRightRadius: 8 * scale,
            }}
          />
        </>
      )}
    </View>
  );
}
