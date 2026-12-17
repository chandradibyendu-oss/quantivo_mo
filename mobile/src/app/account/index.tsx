import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";

import { api, ApiRequestError } from "@/api";
import { useAuth } from "@/auth";
import { AppShell } from "@/shell";
import { ErrorWithSignIn } from "@/signInLink";
import type { KiteAccountOut, MeOut } from "@/types";
import { colors, ui } from "@/ui";

type RiskProfile = {
  quantity_basis?: "risk" | "amount";
};

function zerodhaWord(status: KiteAccountOut["status"] | undefined) {
  if (status === "connected") {
    return "Signed in";
  }
  if (status === "expired") {
    return "Session ended";
  }
  if (status === "disconnected") {
    return "Not signed in";
  }
  return "Not set up";
}

export default function AccountScreen() {
  const { userId, ready } = useAuth();
  const [me, setMe] = useState<MeOut | null>(null);
  const [riskWord, setRiskWord] = useState("Risk");
  const [brokerWord, setBrokerWord] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [profile, risk, kite] = await Promise.all([
      api<MeOut>("/api/v1/me"),
      api<RiskProfile>("/api/v1/me/risk-profile"),
      api<KiteAccountOut>("/api/v1/broker/zerodha"),
    ]);
    setMe(profile);
    setRiskWord(risk.quantity_basis === "amount" ? "Fixed amount" : "Maximum loss");
    setBrokerWord(zerodhaWord(kite.status));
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
          setError(caught instanceof ApiRequestError ? caught.message : "The account could not be loaded.");
        }
      });
      return () => {
        cancelled = true;
      };
    }, [load, ready, userId]),
  );

  const admin = me?.roles.includes("admin") ?? false;

  return (
    <AppShell title="Account">
      <ScrollView contentContainerStyle={{ paddingBottom: 28 }}>
        {!me && !error ? <ActivityIndicator style={{ marginTop: 24 }} /> : null}
        {error ? <ErrorWithSignIn message={error} textStyle={{ marginHorizontal: 20 }} /> : null}
        {me ? (
          <>
            <Row
              title="Profile"
              meta={me.display_name?.trim() || me.phone_e164}
              onPress={() => router.push("/account/profile")}
            />
            <Row title="Risk" meta={riskWord} onPress={() => router.push("/account/risk")} />
            <Row
              title="Broker"
              meta={brokerWord ? `Zerodha · ${brokerWord}` : "Zerodha"}
              onPress={() => router.push("/account/broker")}
            />
            <Row title="Settings" meta="Appearance, unlock, sounds, vibration, and voice" onPress={() => router.push("/settings")} />
            {admin ? <Row title="Admin" meta="Feeds and scanners" onPress={() => router.push("/admin")} /> : null}
            <View style={{ marginTop: 18, borderTopWidth: 1, borderTopColor: colors.line }}>
              <Row title="Sign out" danger onPress={() => router.push("/account/sign-out")} />
            </View>
          </>
        ) : null}
      </ScrollView>
    </AppShell>
  );
}

function Row({
  title,
  meta,
  danger,
  onPress,
}: {
  title: string;
  meta?: string;
  danger?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" style={ui.accountRow} onPress={onPress}>
      <View style={ui.accountRowBody}>
        <Text style={[ui.accountRowTitle, danger ? { color: colors.sell } : null]}>{title}</Text>
        {meta ? <Text style={ui.accountRowMeta}>{meta}</Text> : null}
      </View>
      <View
        style={{
          width: 8,
          height: 8,
          borderTopWidth: 2,
          borderRightWidth: 2,
          borderColor: colors.secondary,
          transform: [{ rotate: "45deg" }],
          marginRight: 4,
        }}
      />
    </Pressable>
  );
}
