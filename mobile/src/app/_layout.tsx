import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { AuthProvider } from "@/auth";
import { loadDeviceVoices, loadStoredSound } from "@/sound";
import { ThemeProvider, loadStoredTheme, useTheme } from "@/theme";
import { BiometricLockGate } from "@/unlock";

export default function RootLayout() {
  useEffect(() => {
    loadStoredSound();
    loadDeviceVoices();
    loadStoredTheme();
  }, []);
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AuthProvider>
          <BiometricLockGate>
            <ThemedStack />
          </BiometricLockGate>
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function ThemedStack() {
  const theme = useTheme();
  return (
    <>
      <StatusBar style={theme.resolved === "dark" ? "light" : "dark"} />
      <Stack
        key={theme.resolved}
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.colors.paper },
          animation: "fade",
        }}
      />
    </>
  );
}
