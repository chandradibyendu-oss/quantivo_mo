import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
} from "react-native";

import { api, ApiRequestError } from "@/api";
import { useAuth } from "@/auth";
import { backToAccount } from "@/back";
import { AppShell } from "@/shell";
import { ErrorWithSignIn } from "@/signInLink";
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

export default function RiskScreen() {
  const { userId, ready } = useAuth();
  const [readyProfile, setReadyProfile] = useState(false);
  const [capital, setCapital] = useState("");
  const [maxRisk, setMaxRisk] = useState("");
  const [maxQty, setMaxQty] = useState("");
  const [exposure, setExposure] = useState("");
  const [basis, setBasis] = useState<"risk" | "amount">("risk");
  const [tradeAmount, setTradeAmount] = useState("");
  const [mis, setMis] = useState(true);
  const [cnc, setCnc] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const scroller = useRef<ScrollViewInstance>(null);

  const load = useCallback(async () => {
    const risk = await api<RiskProfile>("/api/v1/me/risk-profile");
    setCapital(risk.capital_allocation_inr);
    setMaxRisk(risk.max_risk_inr);
    setMaxQty(risk.max_quantity == null ? "" : String(risk.max_quantity));
    setExposure(risk.max_exposure_inr ?? "");
    setBasis(risk.quantity_basis === "amount" ? "amount" : "risk");
    setTradeAmount(risk.trade_amount_inr ?? "");
    setMis(risk.allowed_products.includes("MIS"));
    setCnc(risk.allowed_products.includes("CNC"));
    setReadyProfile(true);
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
          setError(caught instanceof ApiRequestError ? caught.message : "The risk profile could not be loaded.");
        }
      });
      return () => {
        cancelled = true;
      };
    }, [load, ready, userId]),
  );

  useEffect(() => {
    if (!saved) {
      return;
    }
    scroller.current?.scrollToEnd({ animated: true });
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
      setError(caught instanceof ApiRequestError ? caught.message : "The risk profile could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell title="Risk" onBack={backToAccount}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={Platform.OS === "ios" ? 8 : 0}
      >
        <ScrollView
          ref={scroller}
          style={{ flex: 1 }}
          contentContainerStyle={{
            backgroundColor: colors.paper,
            paddingHorizontal: 20,
            paddingTop: 16,
            paddingBottom: 48,
          }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          {!readyProfile && !error ? <ActivityIndicator style={{ marginTop: 24 }} /> : null}
          {error ? <ErrorWithSignIn message={error} /> : null}
          {readyProfile ? (
            <>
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
                <Pressable
                  style={[ui.chip, mis ? ui.chipOn : null]}
                  onPress={() => {
                    setSaved(null);
                    setMis((current) => !current);
                  }}
                >
                  <Text style={mis ? ui.chipTextOn : ui.chipText}>MIS</Text>
                </Pressable>
                <Pressable
                  style={[ui.chip, cnc ? ui.chipOn : null]}
                  onPress={() => {
                    setSaved(null);
                    setCnc((current) => !current);
                  }}
                >
                  <Text style={cnc ? ui.chipTextOn : ui.chipText}>CNC</Text>
                </Pressable>
              </View>
              <Text style={ui.meta}>
                Choose one of those two. The figure you enter cannot exceed the capital set aside. Capital set aside is not the share count.
              </Text>
              <Pressable style={[ui.primary, { marginTop: 12 }]} disabled={busy} onPress={() => void saveRisk()}>
                <Text style={ui.primaryText}>{busy ? "Saving…" : saved ? "Saved" : "Save"}</Text>
              </Pressable>
              {saved ? (
                <View nativeID="account-saved" accessibilityLiveRegion="polite" style={ui.note}>
                  <Text style={ui.noteText}>{saved}</Text>
                </View>
              ) : null}
            </>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </AppShell>
  );
}
