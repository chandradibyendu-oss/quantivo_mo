import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";

import { api, ApiRequestError } from "@/api";
import { useAuth } from "@/auth";
import { AppShell } from "@/shell";
import { ErrorWithSignIn } from "@/signInLink";
import type { TraderChannel } from "@/types";
import { colors, ui } from "@/ui";

type ProductChoice = "MIS" | "CNC" | null;

export default function ChannelPreferencesScreen() {
  const { userId, ready } = useAuth();
  const { channelId } = useLocalSearchParams<{ channelId: string }>();
  const [channel, setChannel] = useState<TraderChannel | null>(null);
  const [choice, setChoice] = useState<ProductChoice>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!channelId) {
      throw new Error("That channel was not found.");
    }
    const rows = await api<TraderChannel[]>("/api/v1/source-channels");
    const found = rows.find((row) => row.id === channelId) ?? null;
    if (!found) {
      throw new Error("That channel was not found.");
    }
    setChannel(found);
    setChoice(found.default_product ?? null);
  }, [channelId]);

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
          setError(caught instanceof ApiRequestError ? caught.message : "Preferences could not be loaded.");
        }
      });
      return () => {
        cancelled = true;
      };
    }, [load, ready, userId]),
  );

  async function save(next: ProductChoice) {
    if (!channelId) {
      return;
    }
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const updated = await api<TraderChannel>(`/api/v1/source-channels/${channelId}/preferences`, {
        method: "PUT",
        body: JSON.stringify({ default_product: next }),
      });
      setChannel(updated);
      setChoice(updated.default_product ?? null);
      setSaved(true);
    } catch (caught) {
      setError(caught instanceof ApiRequestError ? caught.message : "Preferences could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell title="Channel preferences" onBack={() => router.back()}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 28 }}>
        {!channel && !error ? <ActivityIndicator style={{ marginTop: 24 }} /> : null}
        {error ? <ErrorWithSignIn message={error} /> : null}
        {channel ? (
          <>
            <Text style={ui.lead}>
              {channel.name}. The ticket and Fyers Buy start from this product. Clear it to use each call's
              horizon hint (Intraday → MIS, Short/Long term → CNC).
            </Text>
            <Text style={[ui.rowTitle, { marginTop: 16 }]}>Default product</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 12 }}>
              {(
                [
                  ["MIS", "MIS"],
                  ["CNC", "CNC"],
                  [null, "Use call hint"],
                ] as const
              ).map(([value, label]) => {
                const on = choice === value;
                return (
                  <Pressable
                    key={label}
                    disabled={busy}
                    onPress={() => save(value)}
                    style={[
                      ui.chip,
                      on ? ui.chipOn : null,
                      { minHeight: 44, paddingHorizontal: 16, justifyContent: "center" },
                    ]}
                  >
                    <Text style={on ? ui.chipTextOn : ui.chipText}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
            {saved ? (
              <Text style={[ui.meta, { marginTop: 16, color: colors.accent }]}>Saved. The next ticket uses this.</Text>
            ) : null}
            {!channel.registered ? (
              <Text style={[ui.meta, { marginTop: 16 }]}>
                Register for this channel on Scanners to see its calls. Preferences still save.
              </Text>
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </AppShell>
  );
}
