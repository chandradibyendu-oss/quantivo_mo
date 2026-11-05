import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  ActivityIndicator,
  AppState,
  Linking,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";

import { api, ApiRequestError } from "@/api";
import { useAuth } from "@/auth";
import { AppShell } from "@/shell";
import type { KiteAccountOut, KiteConnectOut, MeOut } from "@/types";
import { colors, ui } from "@/ui";

type RiskProfile = {
  capital_allocation_inr: string;
  max_risk_inr: string;
  max_quantity: number | null;
  max_exposure_inr: string | null;
  allowed_products: string[];
  quantity_basis?: "risk" | "amount";
  trade_amount_inr?: string | null;
};

const ZERODHA_WAIT_MS = 120_000;
const ZERODHA_POLL_MS = 2_000;

export default function AccountScreen() {
  const { userId, ready, signOut } = useAuth();
  const [me, setMe] = useState<MeOut | null>(null);
  const [name, setName] = useState("");
  const [capital, setCapital] = useState("");
  const [maxRisk, setMaxRisk] = useState("");
  const [maxQty, setMaxQty] = useState("");
  const [exposure, setExposure] = useState("");
  const [basis, setBasis] = useState<"risk" | "amount">("risk");
  const [tradeAmount, setTradeAmount] = useState("");
  const [mis, setMis] = useState(true);
  const [cnc, setCnc] = useState(true);
  const [zerodha, setZerodha] = useState<KiteAccountOut | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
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
    const [profile, risk, kite] = await Promise.all([
      api<MeOut>("/api/v1/me"),
      api<RiskProfile>("/api/v1/me/risk-profile"),
      api<KiteAccountOut>("/api/v1/broker/zerodha"),
    ]);
    setMe(profile);
    setName(profile.display_name ?? "");
    setCapital(risk.capital_allocation_inr);
    setMaxRisk(risk.max_risk_inr);
    setMaxQty(risk.max_quantity == null ? "" : String(risk.max_quantity));
    setExposure(risk.max_exposure_inr ?? "");
    setBasis(risk.quantity_basis === "amount" ? "amount" : "risk");
    setTradeAmount(risk.trade_amount_inr ?? "");
    setMis(risk.allowed_products.includes("MIS"));
    setCnc(risk.allowed_products.includes("CNC"));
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
          setError(caught instanceof ApiRequestError ? caught.message : "The account could not be loaded.");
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

  useEffect(() => {
    if (!saved || typeof document === "undefined") {
      return;
    }
    document.getElementById("account-saved")?.scrollIntoView({ block: "nearest" });
  }, [saved]);

  function edit<T>(setter: Dispatch<SetStateAction<T>>) {
    return (value: T) => {
      setSaved(null);
      setter(value);
    };
  }

  async function saveRisk() {
    const products = [mis ? "MIS" : null, cnc ? "CNC" : null].filter((item): item is string => item != null);
    const capitalValue = Number(capital);
    const amountValue = Number(tradeAmount);
    if (basis === "amount" && !(amountValue > 0)) {
      setError("Enter the fixed amount for each trade.");
      setSaved(null);
      return;
    }
    if (basis === "amount" && amountValue > capitalValue) {
      setError("The fixed amount cannot exceed the capital set aside.");
      setSaved(null);
      return;
    }
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      if (name.trim()) {
        await api("/api/v1/me", { method: "PUT", body: JSON.stringify({ display_name: name.trim() }) });
      }
      await api("/api/v1/me/risk-profile", {
        method: "PUT",
        body: JSON.stringify({
          capital_allocation_inr: capital,
          max_risk_inr: maxRisk,
          max_quantity: maxQty.trim() ? Number(maxQty) : null,
          max_exposure_inr: exposure.trim() ? exposure : null,
          allowed_products: products,
          quantity_basis: basis,
          trade_amount_inr: tradeAmount.trim() ? tradeAmount : null,
        }),
      });
      setSaved("Saved. The next call uses this quantity.");
    } catch (caught) {
      setError(caught instanceof ApiRequestError ? caught.message : "The account could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function signInZerodha() {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      const started = await api<KiteConnectOut>("/api/v1/broker/zerodha/connect", { method: "POST" });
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
    <AppShell title="Account">
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 28 }}>
        {!me && !error ? <ActivityIndicator style={{ marginTop: 24 }} /> : null}
        {error ? <Text style={ui.error}>{error}</Text> : null}
        {me ? (
          <>
            <Text style={ui.label}>Display name</Text>
            <TextInput style={ui.input} value={name} onChangeText={edit(setName)} placeholder="Optional" placeholderTextColor={colors.muted} />
            <Text style={ui.meta}>Mobile {me.phone_e164}</Text>
            <Text style={[ui.section, { marginTop: 16 }]}>Risk</Text>
            <Text style={ui.label}>Capital set aside (₹)</Text>
            <TextInput style={ui.input} value={capital} onChangeText={edit(setCapital)} keyboardType="decimal-pad" />
            <Text style={ui.label}>Size each trade by</Text>
            <View style={{ flexDirection: "row", gap: 8, marginBottom: 12 }} accessibilityRole="radiogroup">
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ selected: basis === "risk" }}
                style={[ui.chip, basis === "risk" ? ui.chipOn : null]}
                onPress={() => edit(setBasis)("risk")}
              >
                <Text style={basis === "risk" ? ui.chipTextOn : ui.chipText}>Maximum loss</Text>
              </Pressable>
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ selected: basis === "amount" }}
                style={[ui.chip, basis === "amount" ? ui.chipOn : null]}
                onPress={() => edit(setBasis)("amount")}
              >
                <Text style={basis === "amount" ? ui.chipTextOn : ui.chipText}>Fixed amount</Text>
              </Pressable>
            </View>
            {basis === "amount" ? (
              <>
                <Text style={ui.label}>Fixed amount per trade (₹)</Text>
                <TextInput style={ui.input} value={tradeAmount} onChangeText={edit(setTradeAmount)} keyboardType="decimal-pad" />
                <Text style={ui.meta}>Each trade uses this many rupees. The share count is this amount divided by the trigger.</Text>
              </>
            ) : (
              <>
                <Text style={ui.label}>Maximum loss per trade (₹)</Text>
                <TextInput style={ui.input} value={maxRisk} onChangeText={edit(setMaxRisk)} keyboardType="decimal-pad" />
                <Text style={ui.meta}>Each trade risks this many rupees. The share count is this loss divided by the distance from the trigger to the stop.</Text>
              </>
            )}
            <Text style={ui.label}>Quantity cap</Text>
            <TextInput style={ui.input} value={maxQty} onChangeText={edit(setMaxQty)} keyboardType="number-pad" />
            <Text style={ui.label}>Exposure cap (₹)</Text>
            <TextInput style={ui.input} value={exposure} onChangeText={edit(setExposure)} keyboardType="decimal-pad" />
            <View style={{ flexDirection: "row", gap: 8, marginBottom: 12 }}>
              <Pressable style={[ui.chip, mis ? ui.chipOn : null]} onPress={() => edit(setMis)((current) => !current)}>
                <Text style={mis ? ui.chipTextOn : ui.chipText}>MIS</Text>
              </Pressable>
              <Pressable style={[ui.chip, cnc ? ui.chipOn : null]} onPress={() => edit(setCnc)((current) => !current)}>
                <Text style={cnc ? ui.chipTextOn : ui.chipText}>CNC</Text>
              </Pressable>
            </View>
            <Text style={ui.meta}>
              Choose one of those two. The figure you enter cannot exceed the capital set aside. Capital set aside is not the share count.
            </Text>
            <Pressable style={[ui.primary, { marginTop: 12 }]} disabled={busy} onPress={saveRisk}>
              <Text style={ui.primaryText}>{busy ? "Saving…" : saved ? "Saved" : "Save account"}</Text>
            </Pressable>
            {saved ? (
              <View nativeID="account-saved" accessibilityLiveRegion="polite" style={ui.note}>
                <Text style={ui.noteText}>{saved}</Text>
              </View>
            ) : null}
            <Text style={[ui.section, { marginTop: 16 }]}>Zerodha</Text>
            <Text style={ui.meta}>{zerodha?.detail ?? "Zerodha is not loaded."}</Text>
            {waitingZerodha ? (
              <Text style={[ui.meta, { color: colors.ink, marginTop: 6 }]}>
                Finish sign-in on Zerodha, then close that window. This screen updates when the session is saved.
              </Text>
            ) : null}
            {zerodha?.equity_margin ? <Text style={ui.rowTitle}>{zerodha.equity_margin}</Text> : null}
            {zerodha?.margin_detail ? <Text style={ui.meta}>{zerodha.margin_detail}</Text> : null}
            {zerodha?.app_saved && zerodha.status !== "connected" ? (
              <Pressable style={[ui.primary, { marginTop: 8 }]} disabled={busy || waitingZerodha} onPress={() => void signInZerodha()}>
                <Text style={ui.primaryText}>
                  {busy ? "Opening…" : waitingZerodha ? "Waiting for Zerodha…" : "Sign in on Zerodha"}
                </Text>
              </Pressable>
            ) : null}
            {zerodha?.status === "connected" ? (
              <Pressable style={[ui.ghost, { marginTop: 8 }]} disabled={busy} onPress={() => void disconnectZerodha()}>
                <Text style={ui.ghostText}>Disconnect Zerodha</Text>
              </Pressable>
            ) : null}
            <Pressable
              style={ui.ghost}
              onPress={async () => {
                await signOut();
                router.replace("/");
              }}
            >
              <Text style={[ui.ghostText, { color: colors.danger, fontSize: 18, fontWeight: "800" }]}>Sign out</Text>
            </Pressable>
          </>
        ) : null}
      </ScrollView>
    </AppShell>
  );
}
