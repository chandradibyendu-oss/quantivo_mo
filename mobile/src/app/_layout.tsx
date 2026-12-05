import { Stack } from "expo-router";
import { useEffect } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { AuthProvider } from "@/auth";
import { loadDeviceVoices, loadStoredSound } from "@/sound";
import { colors } from "@/ui";

export default function RootLayout() {
  useEffect(() => {
    loadStoredSound();
    loadDeviceVoices();
  }, []);
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.paper },
          }}
        />
      </AuthProvider>
    </SafeAreaProvider>
  );
}
