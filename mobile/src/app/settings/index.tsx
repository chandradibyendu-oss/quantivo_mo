import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Switch, Text, View } from "react-native";

import { api, ApiRequestError } from "@/api";
import { useAuth } from "@/auth";
import {
  activeVoiceName,
  previewSound,
  previewVibrate,
  setVoice,
  toggleMuted,
  toggleScannerMute,
  toggleVibrate,
  unlockSound,
  useDeviceVoices,
  useSound,
} from "@/sound";
import { backToAccount } from "@/back";
import { AppShell } from "@/shell";
import { ErrorWithSignIn } from "@/signInLink";
import { useTheme, type ThemePreference } from "@/theme";
import type { ScannerOut } from "@/types";

const choices: { id: ThemePreference; label: string; hint: string }[] = [
  { id: "system", label: "System", hint: "Follow the phone setting" },
  { id: "light", label: "Light", hint: "Cream paper" },
  { id: "dark", label: "Dark", hint: "Low-light surfaces" },
];

export default function SettingsScreen() {
  const { userId, ready, biometric, biometricEnabled, setBiometricEnabled } = useAuth();
  const sound = useSound();
  const theme = useTheme();
  const { colors, ui } = theme;
  const voices = useDeviceVoices();
  const [held, setHeld] = useState<ScannerOut[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [bioBusy, setBioBusy] = useState(false);
  const speaking = activeVoiceName(voices, sound.voice);

  const row = {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "space-between" as const,
    minHeight: 52,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  };
  const label = {
    fontSize: 17,
    fontWeight: "700" as const,
    color: colors.ink,
    flexShrink: 1,
    paddingRight: 12,
  };

  const load = useCallback(async () => {
    const catalogue = await api<ScannerOut[]>("/api/v1/scanners");
    setHeld(catalogue.filter((item) => item.entitlement_status === "active"));
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!ready) {
        return;
      }
      if (!userId) {
        router.replace("/");
        return;
      }
      let cancelled = false;
      load().catch((caught: unknown) => {
        if (!cancelled) {
          setError(caught instanceof ApiRequestError ? caught.message : "Settings could not be loaded.");
        }
      });
      return () => {
        cancelled = true;
      };
    }, [load, ready, userId]),
  );

  const ordered = [...voices].sort((a, b) => voiceRank(a.lang) - voiceRank(b.lang) || a.name.localeCompare(b.name));

  return (
    <AppShell title="Settings" onBack={backToAccount}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingTop: 16,
          paddingBottom: 48,
          backgroundColor: colors.paper,
        }}
        keyboardShouldPersistTaps="handled"
      >
        {!ready || !userId ? (
          <ActivityIndicator style={{ marginTop: 24 }} />
        ) : (
          <>
            <Text style={ui.section}>Appearance</Text>
            <Text style={ui.meta}>
              Light, dark, or match the phone. The choice stays on this device.
            </Text>
            {choices.map((choice) => {
              const selected = theme.preference === choice.id;
              return (
                <Pressable
                  key={choice.id}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  onPress={() => theme.setPreference(choice.id)}
                  style={row}
                >
                  <View style={{ flex: 1, paddingVertical: 8 }}>
                    <Text style={label}>{choice.label}</Text>
                    <Text style={ui.meta}>
                      {choice.hint}
                      {selected ? " · On" : ""}
                    </Text>
                  </View>
                </Pressable>
              );
            })}

            <Text style={[ui.section, { marginTop: 22 }]}>Unlock</Text>
            <Text style={ui.meta}>
              {biometric.available
                ? `Use ${biometric.label} when you open Quantivo from closed. Switching to another app does not ask again. The phone number code is still required the first time, and after Sign out.`
                : "This phone has no fingerprint or face unlock enrolled. Add one in the phone settings to turn this on."}
            </Text>
            <View style={row}>
              <Text style={label}>{biometric.label}</Text>
              <Switch
                accessibilityLabel={
                  biometricEnabled ? `Turn off ${biometric.label} unlock` : `Turn on ${biometric.label} unlock`
                }
                value={biometricEnabled}
                disabled={!biometric.available || bioBusy}
                onValueChange={(on) => {
                  setBioBusy(true);
                  setError(null);
                  void setBiometricEnabled(on)
                    .catch((caught: unknown) => {
                      setError(caught instanceof Error ? caught.message : "Unlock setting could not be saved.");
                    })
                    .finally(() => setBioBusy(false));
                }}
                trackColor={{ false: colors.line, true: colors.accent }}
                thumbColor={colors.card}
              />
            </View>

            <Text style={[ui.section, { marginTop: 22 }]}>Sounds</Text>
            <Text style={ui.meta}>
              A new actionable call is spoken while the list is open. On Mani's Channel, a call is also spoken when Waiting becomes Entry. The speaker at the top right turns every scanner off. The speaker beside a scanner name turns that scanner off. Vibration still runs when the voice is muted.
            </Text>
            <View style={row}>
              <Text style={label}>All scanners</Text>
              <Switch
                accessibilityLabel={sound.muted ? "Unmute all sounds" : "Mute all sounds"}
                value={!sound.muted}
                onValueChange={() => {
                  unlockSound();
                  toggleMuted();
                }}
                trackColor={{ false: colors.line, true: colors.accent }}
                thumbColor={colors.card}
              />
            </View>
            {held.length > 1
              ? held.map((item) => {
                  const scannerMuted = sound.scanners.includes(item.id);
                  return (
                    <View key={item.id} style={row}>
                      <Text style={label}>{item.name}</Text>
                      <Switch
                        accessibilityLabel={scannerMuted ? `Unmute ${item.name}` : `Mute ${item.name}`}
                        value={!scannerMuted}
                        onValueChange={() => {
                          unlockSound();
                          toggleScannerMute(item.id);
                        }}
                        trackColor={{ false: colors.line, true: colors.accent }}
                        thumbColor={colors.card}
                      />
                    </View>
                  );
                })
              : null}
            <Text style={[ui.section, { marginTop: 22 }]}>Vibration</Text>
            <Text style={ui.meta}>
              Each list notification uses a short double buzz. Turn this off to keep the voice or the silence without the buzz. The choice stays on this device.
            </Text>
            <View style={row}>
              <Text style={label}>Vibrate</Text>
              <Switch
                accessibilityLabel={sound.vibrate ? "Turn off vibration" : "Turn on vibration"}
                value={sound.vibrate}
                onValueChange={() => toggleVibrate()}
                trackColor={{ false: colors.line, true: colors.accent }}
                thumbColor={colors.card}
              />
            </View>
            <Pressable
              accessibilityRole="button"
              style={[ui.primary, { marginTop: 12 }]}
              onPress={() => previewVibrate()}
            >
              <Text style={ui.primaryText}>Try vibration</Text>
            </Pressable>
            <Text style={[ui.section, { marginTop: 22 }]}>Voice</Text>
            <Text style={ui.meta}>
              {speaking ? `This phone speaks with ${speaking}.` : "This phone has no speaking voice. The tone still plays."}{" "}
              Prefer an English (en) voice. Play sample says one line. Scroll for more voices.
            </Text>
            <Pressable
              accessibilityRole="button"
              style={[ui.primary, { marginTop: 12 }]}
              onPress={() => previewSound()}
            >
              <Text style={ui.primaryText}>Play sample</Text>
            </Pressable>
            {ordered.map((voice) => {
              const selected = voice.name === speaking;
              return (
                <Pressable
                  key={`${voice.id ?? voice.name}-${voice.lang}`}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    unlockSound();
                    setVoice(voice.name);
                    previewSound();
                  }}
                  style={row}
                >
                  <View style={{ flex: 1, paddingVertical: 8 }}>
                    <Text style={label}>{voice.name}</Text>
                    <Text style={ui.meta}>
                      {voice.lang}
                      {selected ? " · Speaking" : ""}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
            {error ? (
              <View style={{ marginTop: 12 }}>
                <ErrorWithSignIn message={error} textStyle={[ui.meta, { color: colors.danger }]} />
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </AppShell>
  );
}

function voiceRank(lang: string): number {
  const key = lang.toLowerCase().replace(/_/g, "-");
  if (key.startsWith("en-in")) {
    return 0;
  }
  if (key.startsWith("en")) {
    return 1;
  }
  return 2;
}
