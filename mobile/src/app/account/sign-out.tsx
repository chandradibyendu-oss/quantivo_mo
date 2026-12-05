import { router } from "expo-router";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { useAuth } from "@/auth";
import { backToAccount } from "@/back";
import { AppShell } from "@/shell";
import { colors, ui } from "@/ui";

export default function SignOutScreen() {
  const { signOut } = useAuth();
  const [busy, setBusy] = useState(false);

  return (
    <AppShell title="Sign out" onBack={backToAccount}>
      <View style={ui.screen}>
        <Text style={ui.lead}>This phone will need a code to open Quantivo again.</Text>
        <Pressable
          style={[ui.ghost, { borderWidth: 2, borderColor: colors.sell }]}
          disabled={busy}
          onPress={async () => {
            setBusy(true);
            await signOut();
            router.replace("/");
          }}
        >
          <Text style={[ui.ghostText, { color: colors.sell }]}>{busy ? "Signing out…" : "Sign out"}</Text>
        </Pressable>
      </View>
    </AppShell>
  );
}
