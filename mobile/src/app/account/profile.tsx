import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput } from "react-native";

import { api, ApiRequestError } from "@/api";
import { useAuth } from "@/auth";
import { backToAccount } from "@/back";
import { AppShell } from "@/shell";
import { ErrorWithSignIn } from "@/signInLink";
import type { MeOut } from "@/types";
import { colors, ui } from "@/ui";

export default function ProfileScreen() {
  const { userId, ready } = useAuth();
  const [me, setMe] = useState<MeOut | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const profile = await api<MeOut>("/api/v1/me");
    setMe(profile);
    setName(profile.display_name ?? "");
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
          setError(caught instanceof ApiRequestError ? caught.message : "The profile could not be loaded.");
        }
      });
      return () => {
        cancelled = true;
      };
    }, [load, ready, userId]),
  );

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      if (name.trim()) {
        await api("/api/v1/me", { method: "PUT", body: JSON.stringify({ display_name: name.trim() }) });
      }
      setSaved(true);
    } catch (caught) {
      setError(caught instanceof ApiRequestError ? caught.message : "The profile could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell title="Profile" onBack={backToAccount}>
      <ScrollView contentContainerStyle={ui.screen}>
        {!me && !error ? <ActivityIndicator style={{ marginTop: 24 }} /> : null}
        {error ? <ErrorWithSignIn message={error} /> : null}
        {me ? (
          <>
            <Text style={ui.label}>Display name</Text>
            <TextInput
              style={ui.input}
              value={name}
              onChangeText={(value) => {
                setSaved(false);
                setName(value);
              }}
              placeholder="Optional"
              placeholderTextColor={colors.muted}
            />
            <Text style={ui.meta}>Mobile {me.phone_e164}</Text>
            <Pressable style={[ui.primary, { marginTop: 16 }]} disabled={busy} onPress={() => void save()}>
              <Text style={ui.primaryText}>{busy ? "Saving…" : saved ? "Saved" : "Save"}</Text>
            </Pressable>
          </>
        ) : null}
      </ScrollView>
    </AppShell>
  );
}
