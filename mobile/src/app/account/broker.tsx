import * as ExpoLinking from "expo-linking";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, Linking, Platform, Pressable, ScrollView, Text, View } from "react-native";

import { api, ApiRequestError } from "@/api";
import { useAuth } from "@/auth";
import { backToAccount } from "@/back";
import { AppShell } from "@/shell";
import { ErrorWithSignIn } from "@/signInLink";
import type { KiteAccountOut, KiteConnectOut } from "@/types";
import { colors, ui } from "@/ui";

const ZERODHA_WAIT_MS = 120_000;
const ZERODHA_POLL_MS = 2_000;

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

export default function BrokerScreen() {
  const { userId, ready } = useAuth();
  const [zerodha, setZerodha] = useState<KiteAccountOut | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [waitingZerodha, setWaitingZerodha] = useState(false);
  const waitingRef = useRef(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopWaiting = useCallback(() => {
    waitingRef.current = false;
    setWaitingZerodha(false);
    if (pollRef.current != null) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const load = useCallback(async () => {
    const kite = await api<KiteAccountOut>("/api/v1/broker/zerodha");
    setZerodha(kite);
    if (kite.status === "connected") {
      stopWaiting();
    }
    return kite;
  }, [stopWaiting]);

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
          setError(caught instanceof ApiRequestError ? caught.message : "The broker could not be loaded.");
        }
      });
      return () => {
        cancelled = true;
      };
    }, [load, ready, userId]),
  );

  useEffect(() => {
    const refresh = () => {
      if (!ready || !userId) {
        return;
      }
      void load().catch(() => undefined);
    };
    const appSub = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        refresh();
      }
    });
    const onVisible = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        refresh();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisible);
    }
    return () => {
      appSub.remove();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisible);
      }
      stopWaiting();
    };
  }, [load, ready, stopWaiting, userId]);

  async function signInZerodha() {
    setBusy(true);
    setError(null);
    const returnTo =
      Platform.OS === "web" && typeof window !== "undefined"
        ? `${window.location.origin}/account/broker`
        : ExpoLinking.createURL("/account/broker");
    try {
      const started = await api<KiteConnectOut>("/api/v1/broker/zerodha/connect", {
        method: "POST",
        body: JSON.stringify({ return_to: returnTo }),
      });
      if (Platform.OS === "web") {
        window.location.assign(started.url);
        return;
      }
      await Linking.openURL(started.url);
      waitingRef.current = true;
      setWaitingZerodha(true);
      const startedAt = Date.now();
      if (pollRef.current != null) {
        clearInterval(pollRef.current);
      }
      pollRef.current = setInterval(() => {
        if (!waitingRef.current) {
          return;
        }
        if (Date.now() - startedAt > ZERODHA_WAIT_MS) {
          stopWaiting();
          setError("Zerodha did not finish signing in. Close that window and try again.");
          return;
        }
        void load().catch(() => undefined);
      }, ZERODHA_POLL_MS);
    } catch (caught) {
      stopWaiting();
      setError(caught instanceof ApiRequestError ? caught.message : "Zerodha did not open.");
    } finally {
      setBusy(false);
    }
  }

  async function disconnectZerodha() {
    setBusy(true);
    setError(null);
    try {
      setZerodha(await api<KiteAccountOut>("/api/v1/broker/zerodha/disconnect", { method: "POST" }));
    } catch (caught) {
      setError(caught instanceof ApiRequestError ? caught.message : "Zerodha could not be disconnected.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell title="Broker" onBack={backToAccount}>
      <ScrollView contentContainerStyle={{ paddingBottom: 28 }}>
        <Text style={[ui.meta, { paddingHorizontal: 20, paddingTop: 16 }]}>
          Orders and margin use the broker you choose. Zerodha is the one this build can sign in.
        </Text>
        <View accessibilityRole="radiogroup">
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ selected: true }}
            style={ui.accountRow}
          >
            <View
              style={{
                width: 22,
                height: 22,
                borderRadius: 11,
                borderWidth: 2,
                borderColor: colors.accent,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: colors.accent }} />
            </View>
            <View style={ui.accountRowBody}>
              <Text style={ui.accountRowTitle}>Zerodha</Text>
              <Text style={ui.accountRowMeta}>{zerodha ? zerodhaWord(zerodha.status) : "Loading"}</Text>
            </View>
          </Pressable>
        </View>
        <View style={{ paddingHorizontal: 20, paddingTop: 16 }}>
          {!zerodha && !error ? <ActivityIndicator style={{ marginTop: 8 }} /> : null}
          {error ? <ErrorWithSignIn message={error} /> : null}
          {zerodha ? (
            <>
              <Text style={ui.meta}>{zerodha.detail}</Text>
              {waitingZerodha ? (
                <Text style={[ui.meta, { color: colors.ink, marginTop: 6 }]}>
                  Finish sign-in on Zerodha, then close that window. This screen updates when the session is saved.
                </Text>
              ) : null}
              {zerodha.equity_margin ? <Text style={ui.rowTitle}>{zerodha.equity_margin}</Text> : null}
              {zerodha.margin_detail ? <Text style={ui.meta}>{zerodha.margin_detail}</Text> : null}
              {zerodha.app_saved && zerodha.status !== "connected" ? (
                <Pressable style={[ui.primary, { marginTop: 8 }]} disabled={busy || waitingZerodha} onPress={() => void signInZerodha()}>
                  <Text style={ui.primaryText}>
                    {busy ? "Opening…" : waitingZerodha ? "Waiting for Zerodha…" : "Sign in on Zerodha"}
                  </Text>
                </Pressable>
              ) : null}
              {zerodha.status === "connected" ? (
                <Pressable style={[ui.ghost, { marginTop: 8 }]} disabled={busy} onPress={() => void disconnectZerodha()}>
                  <Text style={ui.ghostText}>Disconnect Zerodha</Text>
                </Pressable>
              ) : null}
            </>
          ) : null}
        </View>
      </ScrollView>
    </AppShell>
  );
}
