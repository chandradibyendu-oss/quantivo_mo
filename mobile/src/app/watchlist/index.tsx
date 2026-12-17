import { Link, router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";

import { api, ApiRequestError } from "@/api";
import { useAuth } from "@/auth";
import { GuideMark } from "@/guide";
import { quoteTone } from "@/quote";
import { AppShell } from "@/shell";
import { ErrorWithSignIn } from "@/signInLink";
import type { WatchItem, WatchListOut } from "@/types";
import { colors, ui } from "@/ui";

function reason(item: WatchItem): string {
  if (item.pinned && item.saved_today) {
    return "Pinned · Saved today";
  }
  if (item.saved_today) {
    return item.saved_side === "SELL" ? "Saved today · Sell" : "Saved today · Buy";
  }
  return "Pinned";
}

export default function WatchlistScreen() {
  const { userId, ready } = useAuth();
  const [items, setItems] = useState<WatchItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const body = await api<WatchListOut>("/api/v1/watchlist");
    setItems(body.items);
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
          setError(caught instanceof ApiRequestError ? caught.message : "The watchlist could not be loaded.");
        }
      });
      return () => {
        cancelled = true;
      };
    }, [load, ready, userId]),
  );

  async function unpin(item: WatchItem) {
    setError(null);
    try {
      await api(
        `/api/v1/watchlist?symbol=${encodeURIComponent(item.symbol)}&exchange=${encodeURIComponent(item.exchange)}`,
        { method: "DELETE" },
      );
      await load();
    } catch (caught) {
      setError(caught instanceof ApiRequestError ? caught.message : "The watchlist could not be changed.");
    }
  }

  return (
    <AppShell title="Watchlist">
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 28 }}>
        <Text style={ui.meta}>
          Stocks you pin on any scanner, and stocks with an order saved today. A saved order stays on this phone. It is not sent to a broker.
        </Text>
        {error ? <ErrorWithSignIn message={error} /> : null}
        {items == null ? <ActivityIndicator style={{ marginTop: 24 }} /> : null}
        {items != null && items.length === 0 ? (
          <Text style={[ui.lead, { marginTop: 16 }]}>No pinned stocks yet. Pin one from a scanner.</Text>
        ) : null}
        {items?.map((item) => {
          const call = item.call;
          const pdl = Boolean(call && (call.scanner_name === "Q Scanner" || call.sweep_time));
          const hideBuy = pdl && call?.side === "BUY";
          const tone = quoteTone(call?.quote_state === "ready" ? call.change_percent : null);
          const body = (
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ flexDirection: "row", flexWrap: "nowrap", alignItems: "center", gap: 6, minWidth: 0, flex: 1 }}>
                <Text
                  style={[ui.symbol, pdl ? { flexShrink: 1 } : null]}
                  numberOfLines={1}
                  adjustsFontSizeToFit={pdl}
                  minimumFontScale={pdl ? 0.62 : undefined}
                >
                  {item.symbol}
                </Text>
                {call && !hideBuy ? (
                  <Text style={[ui.side, { color: call.side === "SELL" ? colors.sell : colors.buy }]}>{call.side}</Text>
                ) : null}
                {call ? <GuideMark code={call.guide} label={call.guide_label} hint={call.guide_hint} /> : null}
              </View>
              <Text style={ui.callMeta}>
                {reason(item)}
                {item.scanners.length > 0 ? ` · ${item.scanners.join(" · ")}` : ""}
              </Text>
              {call ? (
                <Text style={ui.callPrice}>
                  {call.segment === "equity" && call.guide !== "no_symbol" ? (
                    <Text>
                      {call.quote_label ?? "Last LTP"}{" "}
                      <Text style={{ fontWeight: "700", color: tone.color }}>
                        {call.quote_state === "ready" && call.last_price ? call.last_price : "—"}
                        {call.quote_state === "ready" && call.last_price ? tone.text : ""}
                      </Text>
                      {" · "}
                    </Text>
                  ) : null}
                  Trigger {call.provider_values.trigger_price}
                </Text>
              ) : (
                <Text style={ui.callMeta}>No call is open for this stock on your scanners.</Text>
              )}
            </View>
          );
          return (
            <View key={`${item.exchange}:${item.symbol}`} style={[ui.call, { flexDirection: "row", alignItems: "flex-start" }]}>
              {call ? (
                <Link href={`/signals/${call.id}`} asChild>
                  <Pressable style={{ flex: 1, cursor: "pointer" }}>{body}</Pressable>
                </Link>
              ) : (
                <View style={{ flex: 1 }}>{body}</View>
              )}
              {item.pinned ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${item.symbol} from the watchlist`}
                  onPress={() => void unpin(item)}
                  style={ui.chartIcon}
                >
                  <Text style={{ color: colors.accent, fontSize: 13, fontWeight: "700" }}>Unpin</Text>
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
    </AppShell>
  );
}
