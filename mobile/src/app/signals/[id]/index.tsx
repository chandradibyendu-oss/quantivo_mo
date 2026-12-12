import { Link, router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";

import { api, ApiRequestError } from "@/api";
import { useAuth } from "@/auth";
import { GuideMark, StarMark } from "@/guide";
import { ChartMark } from "@/marks";
import { quoteTone } from "@/quote";
import { shownTargets } from "@/targets";
import { AppShell } from "@/shell";
import { ErrorWithSignIn } from "@/signInLink";
import type { SignalDetail } from "@/types";
import { colors, ui } from "@/ui";

import { OrderTicket } from "./ticket";

function ageLabel(publishedAt: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(publishedAt)) / 60000));
  if (minutes < 1) {
    return "just now";
  }
  if (minutes < 60) {
    return minutes === 1 ? "1 min ago" : `${minutes} min ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  }
  const days = Math.floor(hours / 24);
  if (days < 7) {
    return days === 1 ? "1 day ago" : `${days} days ago`;
  }
  return new Date(publishedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export default function SignalDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { ready, userId } = useAuth();
  const [signal, setSignal] = useState<SignalDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) {
      return;
    }
    setSignal(await api<SignalDetail>(`/api/v1/signals/${id}`));
  }, [id]);

  useEffect(() => {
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
        setError(caught instanceof ApiRequestError ? caught.message : "That call is not available.");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [load, ready, userId]);

  const pdl = signal
    ? signal.scanner_name === "Q Scanner" || Boolean(signal.sweep_time)
    : false;
  // Kept for non-PDL. On Q Scanner almost every name shares Large cap · Intraday · Equity.
  const contextLine = signal
    ? [signal.cap_label, signal.horizon_raw, signal.channel_name, signal.segment, `lot ${signal.lot_size}`]
        .filter((part): part is string => Boolean(part && String(part).trim()))
        .join(" · ")
    : "";
  const shown = signal ? shownTargets(signal.provider_values.targets) : [];
  const finalRr =
    signal && signal.provider_values.targets.length > 0
      ? signal.provider_values.targets[signal.provider_values.targets.length - 1]?.risk_reward
      : null;

  return (
    <AppShell title={signal?.symbol ?? "Call"} onBack={() => router.replace("/signals")}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 28 }}>
        {!signal && !error ? <ActivityIndicator style={{ marginTop: 24 }} /> : null}
        {error ? <ErrorWithSignIn message={error} /> : null}
        {signal ? (
          <>
            <Text style={ui.meta}>
              {signal.provider_name} · {signal.scanner_name}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", marginTop: 8, gap: 8 }}>
              <GuideMark code={signal.guide} label={signal.guide_label} hint={signal.guide_hint} />
              {signal.stars != null ? (
                <StarMark
                  count={signal.stars}
                  hint={signal.star_hint ?? "The desk's 7-day target touch rating."}
                />
              ) : null}
              {signal.hit_rate != null ? <Text style={ui.meta}>{signal.hit_rate}% in 7 days</Text> : null}
            </View>
            <Text style={ui.meta}>{signal.guide_hint}</Text>
            {pdl ? (
              <Text style={ui.meta}>
                {ageLabel(signal.published_at)}
                {signal.sweep_time ? ` · Sweep ${signal.sweep_time}` : ""}
                {signal.earlier_hit_label ? ` · ${signal.earlier_hit_label}` : ""}
              </Text>
            ) : (
              <>
                <Text style={ui.meta}>{contextLine}</Text>
                {signal.cap_hint ? <Text style={ui.meta}>{signal.cap_hint}</Text> : null}
                {signal.sweep_time ? <Text style={ui.meta}>Sweep {signal.sweep_time}</Text> : null}
                {signal.earlier_hit_label ? <Text style={ui.meta}>{signal.earlier_hit_label}</Text> : null}
              </>
            )}
            {signal.segment === "equity" && signal.guide !== "no_symbol" ? (
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <Text style={ui.ltp}>
                  {signal.quote_label ?? "Last LTP"}{" "}
                  <Text
                    style={{
                      color: quoteTone(signal.quote_state === "ready" ? signal.change_percent : null).color,
                    }}
                  >
                    {signal.quote_state === "ready" && signal.last_price ? signal.last_price : "—"}
                    {signal.quote_state === "ready" && signal.last_price
                      ? quoteTone(signal.change_percent).text
                      : ""}
                  </Text>
                  {signal.from_entry_percent ? ` · from entry ${signal.from_entry_percent}%` : ""}
                </Text>
                <Link href={`/signals/${signal.id}/chart?from=call`} push asChild>
                  <Pressable style={ui.chartIcon} accessibilityRole="link" accessibilityLabel={`Chart for ${signal.symbol}`}>
                    <ChartMark />
                  </Pressable>
                </Link>
              </View>
            ) : null}
            {signal.quote_state === "unconfigured" ? (
              <Text style={ui.meta}>
                The entry time, the exit time, and the last traded price need a Fyers app. The trigger below is the scanner's price.
              </Text>
            ) : null}
            {signal.quote_state === "unavailable" ? (
              <Text style={ui.meta}>Last traded price could not be read from Fyers.</Text>
            ) : null}

            <Text style={ui.section}>From {signal.scanner_name}</Text>
            <View style={ui.card}>
              <Text style={ui.meta}>These prices come from the scanner.</Text>
              <Text style={[ui.rowTitle, { color: signal.side === "SELL" ? colors.sell : colors.buy }]}>
                {signal.side} · Trg {signal.provider_values.trigger_price} · SL{" "}
                {signal.provider_values.stop_loss ?? "Waiting"}
                {signal.provider_values.note?.includes("Estimated stop.") ? " est" : ""}
                {shown.length === 0
                  ? " · Waiting"
                  : shown.map((target) => ` · ${target.label} ${target.price}`).join("")}
                {signal.target_gain_percent ? ` · gain ${signal.target_gain_percent}%` : ""}
                {finalRr ? ` · RR ${finalRr}` : ""}
              </Text>
              {signal.provider_values.note ? <Text style={ui.meta}>{signal.provider_values.note}</Text> : null}
            </View>

            <Text style={ui.section}>Quantivo quantity</Text>
            <View style={ui.card}>
              <OrderTicket signal={signal} />
              <Text style={ui.meta}>{signal.quantivo_values.formula}</Text>
              <Text style={ui.meta}>
                {signal.quantivo_values.quantity_basis === "amount"
                  ? `Fixed amount ₹${signal.quantivo_values.trade_amount_inr}`
                  : `Maximum loss ₹${signal.quantivo_values.max_risk_inr}`}
              </Text>
              {signal.quantivo_values.unavailable_reason ? (
                <Text style={ui.error}>{signal.quantivo_values.unavailable_reason}</Text>
              ) : null}
              <Text style={ui.meta}>{signal.quantivo_values.funds_check}</Text>
            </View>

            <Text style={ui.section}>Broker</Text>
            <View style={ui.card}>
              <Text style={ui.rowTitle}>{signal.broker.status}</Text>
              <Text style={ui.meta}>{signal.broker.message}</Text>
              {signal.broker.status !== "connected" ? (
                <Pressable style={[ui.primary, { marginTop: 14 }]} onPress={() => router.push("/account/broker")}>
                  <Text style={ui.primaryText}>Sign in on Zerodha</Text>
                </Pressable>
              ) : null}
            </View>
          </>
        ) : null}
      </ScrollView>
    </AppShell>
  );
}
