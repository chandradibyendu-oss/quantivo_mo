import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useAuth } from "@/auth";
import { useTheme } from "@/theme";
import { ui } from "@/ui";

/** Blocks the signed-in app until fingerprint / Face ID succeeds. */
export function BiometricLockGate({ children }: { children: React.ReactNode }) {
  const { ready, userId, locked, biometric, unlockWithBiometric, goToSignIn } = useAuth();
  const theme = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!ready || !userId || !locked) {
      return;
    }
    let cancelled = false;
    setBusy(true);
    setError(null);
    void unlockWithBiometric()
      .then((result) => {
        if (cancelled) {
          return;
        }
        if (result === "unavailable") {
          setError(`${biometric.label} is not available on this phone.`);
        } else if (result === "cancel") {
          setError(`Use ${biometric.label} to open Quantivo, or sign in with a phone code.`);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setBusy(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [ready, userId, locked, biometric.label, unlockWithBiometric]);

  if (!ready || !userId || !locked) {
    return children;
  }

  return (
    <SafeAreaView style={[ui.screen, { backgroundColor: theme.colors.paper }]}>
      <Text style={ui.title}>Unlock</Text>
      <Text style={ui.lead}>
        Your session is still on this phone. Use {biometric.label} to open Quantivo.
      </Text>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {busy ? <ActivityIndicator style={{ marginVertical: 16 }} color={theme.colors.accent} /> : null}
      <Pressable
        style={ui.primary}
        disabled={busy}
        onPress={() => {
          setBusy(true);
          setError(null);
          void unlockWithBiometric()
            .then((result) => {
              if (result === "unavailable") {
                setError(`${biometric.label} is not available on this phone.`);
              } else if (result === "cancel") {
                setError(`${biometric.label} was cancelled.`);
              }
            })
            .finally(() => setBusy(false));
        }}
      >
        <Text style={ui.primaryText}>{busy ? "Waiting…" : `Unlock with ${biometric.label}`}</Text>
      </Pressable>
      <Pressable
        style={ui.ghost}
        disabled={busy}
        accessibilityRole="link"
        accessibilityLabel="Sign in with a one-time code"
        onPress={() => {
          setBusy(true);
          void goToSignIn().finally(() => setBusy(false));
        }}
      >
        <Text style={ui.ghostText}>Sign in with phone code</Text>
      </Pressable>
    </SafeAreaView>
  );
}
