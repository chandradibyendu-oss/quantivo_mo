import { useEffect, useMemo, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

import { API_URL, api, ApiRequestError } from "@/api";
import { shownTargets } from "@/targets";
import type { BuyBroker, FyersBuyConfigOut, SignalCard } from "@/types";
import { colors } from "@/ui";

type OrderType = "MARKET" | "LIMIT";
type Product = "INTRADAY" | "CNC";
type Side = "BUY" | "SELL";
type SheetStep = "place" | "offerSell" | "done";
type PlacePhase = "idle" | "awaitingConfirm" | "readyForSell";

export type PlaceOrder = {
  appId: string;
  broker?: BuyBroker;
  fyersSymbol: string;
  quantity: number;
  orderType: OrderType;
  product: Product;
  price: number;
  label: string;
  ltp?: string;
  side: Side;
  sellTargetPrice?: number;
  sellTargetLabel?: string;
};

export function eligibleFyersBuy(signal: SignalCard): boolean {
  if (signal.side !== "BUY") {
    return false;
  }
  if (signal.segment !== "equity" || signal.guide === "no_symbol") {
    return false;
  }
  const qty = signal.suggested_quantity;
  return typeof qty === "number" && qty >= 1;
}

export function useFyersBuyConfig(): {
  config: FyersBuyConfigOut | null;
  error: string | null;
  reload: () => Promise<void>;
} {
  const [config, setConfig] = useState<FyersBuyConfigOut | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function reload() {
    try {
      const next = await api<FyersBuyConfigOut>("/api/v1/execution/fyers-buy");
      setConfig(next);
      setError(null);
    } catch (caught) {
      setConfig(null);
      setError(caught instanceof ApiRequestError ? caught.message : "Buy config could not be loaded.");
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  return { config, error, reload };
}

function placeUrl(order: PlaceOrder): string {
  const base = API_URL.replace(/\/$/, "");
  const query = new URLSearchParams({
    app_id: order.appId,
    fyers_symbol: order.fyersSymbol,
    quantity: String(order.quantity),
    order_type: order.orderType,
    product: order.product,
    price: String(order.price),
    label: order.label,
    side: order.side,
  });
  if (order.ltp) {
    query.set("ltp", order.ltp);
  }
  if (order.broker) {
    query.set("broker", order.broker);
  }
  return `${base}/api/v1/execution/fyers-place?${query.toString()}`;
}

function sellFromBuy(order: PlaceOrder): PlaceOrder | null {
  const target = order.sellTargetPrice;
  if (target == null || !(target > 0)) {
    return null;
  }
  return {
    ...order,
    side: "SELL",
    orderType: "LIMIT",
    price: target,
  };
}

export function FyersPlaceSheet({
  order,
  onClose,
}: {
  order: PlaceOrder | null;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [note, setNote] = useState<string | null>(null);
  const [step, setStep] = useState<SheetStep>("place");
  const [phase, setPhase] = useState<PlacePhase>("idle");
  const [active, setActive] = useState<PlaceOrder | null>(order);

  useEffect(() => {
    setNote(null);
    setStep("place");
    setPhase("idle");
    setActive(order);
  }, [order]);

  if (!order || !active) {
    return null;
  }

  const isKite = (active.broker ?? order.broker) === "kite_publisher";
  const brokerTitle = isKite ? "Zerodha Kite" : "Fyers Place";
  const brokerShort = isKite ? "Zerodha" : "Fyers";
  const sell = sellFromBuy(order);
  const titleSide = active.side === "SELL" ? "Sell" : "Buy";
  const showBuyContinue = step === "place" && active.side === "BUY" && phase === "readyForSell" && sell;
  const showSellContinue = step === "place" && active.side === "SELL" && phase === "readyForSell";

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={[styles.sheet, { paddingTop: insets.top }]}>
        <View style={styles.bar}>
          <Text style={styles.title}>
            {brokerTitle} · {titleSide} · {order.label}
          </Text>
          <Pressable onPress={onClose} hitSlop={12}>
            <Text style={styles.close}>Close</Text>
          </Pressable>
        </View>
        {note ? <Text style={styles.note}>{note}</Text> : null}
        {step === "place" ? (
          <WebView
            key={`${active.side}-${active.price}-${active.quantity}`}
            source={{ uri: placeUrl(active) }}
            style={styles.web}
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            setSupportMultipleWindows
            javaScriptEnabled
            domStorageEnabled
            startInLoadingState
            onMessage={(event) => {
              try {
                const body = JSON.parse(event.nativeEvent.data) as {
                  type?: string;
                  message?: string;
                  side?: string;
                };
                if (body.type === "fyers_place_error" && body.message) {
                  setNote(body.message);
                  setPhase("idle");
                } else if (body.type === "fyers_place_opened") {
                  // Keep the WebView open so the trader can read broker confirmation.
                  setPhase("readyForSell");
                  setNote(
                    active.side === "BUY"
                      ? `Read the ${brokerShort} confirmation above. Continue only after Buy succeeds.`
                      : `Read the ${brokerShort} confirmation above. Close when Sell is done.`,
                  );
                } else if (body.type === "fyers_place_ready") {
                  setNote(null);
                  setPhase("idle");
                }
              } catch {
                // Ignore non-JSON messages from the bridge.
              }
            }}
          />
        ) : null}
        {showBuyContinue ? (
          <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
            <Text style={styles.footerHint}>
              After {brokerShort} confirms Buy, place sell at {order.sellTargetLabel ?? "target"} {sell.price}.
            </Text>
            <Pressable
              style={styles.sellBtn}
              onPress={() => {
                setActive(sell);
                setPhase("idle");
                setNote(null);
                setStep("place");
              }}
            >
              <Text style={styles.sellBtnText}>
                Buy confirmed — Place Sell @ {sell.price}
              </Text>
            </Pressable>
            <Pressable style={styles.ghost} onPress={onClose}>
              <Text style={styles.ghostText}>Done — skip sell</Text>
            </Pressable>
          </View>
        ) : null}
        {showSellContinue ? (
          <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
            <Text style={styles.footerHint}>When {brokerShort} confirms Sell, you can close this sheet.</Text>
            <Pressable style={styles.buyBtnWide} onPress={onClose}>
              <Text style={styles.buyTextWide}>Sell confirmed — Close</Text>
            </Pressable>
          </View>
        ) : null}
        {step === "done" ? (
          <View style={styles.offer}>
            <Text style={styles.offerTitle}>Finished</Text>
            <Pressable style={styles.buyBtnWide} onPress={onClose}>
              <Text style={styles.buyTextWide}>Close</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

export function FyersBuyChip({
  signal,
  appId,
  mode,
  broker,
  onOpen,
}: {
  signal: SignalCard;
  appId: string;
  mode: "connect" | "api";
  broker?: BuyBroker;
  onOpen: (order: PlaceOrder) => void;
}) {
  const suggested = signal.suggested_quantity ?? 0;
  function productFromSignal(): Product {
    if (signal.channel_default_product === "CNC") {
      return "CNC";
    }
    if (signal.channel_default_product === "MIS") {
      return "INTRADAY";
    }
    return signal.product_hint === "CNC" ? "CNC" : "INTRADAY";
  }
  const [qtyText, setQtyText] = useState(String(suggested));
  const [orderType, setOrderType] = useState<OrderType>("MARKET");
  const [product, setProduct] = useState<Product>(() => productFromSignal());
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    setQtyText(String(suggested));
    setProduct(productFromSignal());
  }, [suggested, signal.id, signal.channel_default_product, signal.product_hint]);
  const qty = useMemo(() => {
    const value = Number(qtyText);
    if (!Number.isFinite(value) || value < 1) {
      return null;
    }
    return Math.floor(value);
  }, [qtyText]);

  const targets = shownTargets(signal.provider_values.targets);
  const firstTarget = targets[0];
  const sellTargetPrice = firstTarget ? Number(firstTarget.price) : NaN;
  const limitPrice = Number(signal.provider_values.trigger_price);
  const productLabel = product === "CNC" ? "CNC" : "MIS";
  const typeLabel = orderType === "LIMIT" ? "LMT" : "MKT";
  const disabled = qty == null || busy || !appId || mode !== "connect";

  async function openPlace() {
    if (qty == null || !appId) {
      return;
    }
    if (mode !== "connect") {
      setLocalError("Server place (api mode) is not available yet. Set mode to connect on Admin.");
      return;
    }
    setBusy(true);
    setLocalError(null);
    try {
      const mapped = await api<{ fyers_symbol: string | null }>(
        `/api/v1/execution/fyers-buy/symbol?symbol=${encodeURIComponent(signal.symbol)}&exchange=${encodeURIComponent(signal.exchange)}`,
      );
      if (!mapped.fyers_symbol) {
        setLocalError("This symbol cannot be bought on Fyers Connect.");
        return;
      }
      onOpen({
        appId,
        broker,
        fyersSymbol: mapped.fyers_symbol,
        quantity: qty,
        orderType,
        product,
        price: orderType === "LIMIT" && Number.isFinite(limitPrice) ? limitPrice : 0,
        label: signal.symbol,
        ltp: signal.last_price || undefined,
        side: "BUY",
        sellTargetPrice: Number.isFinite(sellTargetPrice) && sellTargetPrice > 0 ? sellTargetPrice : undefined,
        sellTargetLabel: firstTarget?.label,
      });
    } catch (caught) {
      setLocalError(caught instanceof ApiRequestError ? caught.message : "Fyers Place could not open.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.chip} onStartShouldSetResponder={() => true}>
      <Pressable
        style={[styles.buyBtn, disabled ? styles.buyDisabled : null]}
        disabled={disabled}
        onPress={() => void openPlace()}
        accessibilityRole="button"
        accessibilityLabel={`Buy ${signal.symbol} on Fyers as ${productLabel} ${typeLabel}`}
      >
        <Text style={styles.buyText}>{busy ? "…" : `Buy ${productLabel}`}</Text>
      </Pressable>
      <TextInput
        style={styles.qty}
        value={qtyText}
        onChangeText={setQtyText}
        keyboardType="number-pad"
        selectTextOnFocus
        accessibilityLabel={`Quantity for ${signal.symbol}`}
      />
      <Pressable
        style={styles.seg}
        onPress={() => setOrderType((prev) => (prev === "MARKET" ? "LIMIT" : "MARKET"))}
      >
        <Text style={styles.segText}>{typeLabel} ▾</Text>
      </Pressable>
      <Pressable
        style={styles.seg}
        onPress={() => setProduct((prev) => (prev === "INTRADAY" ? "CNC" : "INTRADAY"))}
      >
        <Text style={styles.segText}>{productLabel} ▾</Text>
      </Pressable>
      {localError ? <Text style={styles.chipError}>{localError}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    width: 88,
    marginLeft: 4,
    gap: 4,
  },
  buyBtn: {
    backgroundColor: colors.accent,
    borderRadius: 8,
    minHeight: 36,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
  },
  buyBtnWide: {
    backgroundColor: colors.accent,
    borderRadius: 12,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    marginTop: 12,
  },
  buyDisabled: {
    opacity: 0.45,
  },
  buyText: {
    color: colors.accentInk,
    fontSize: 13,
    fontWeight: "800",
  },
  qty: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    backgroundColor: colors.card,
    minHeight: 32,
    paddingHorizontal: 6,
    paddingVertical: 4,
    fontSize: 14,
    fontWeight: "700",
    color: colors.ink,
    textAlign: "center",
  },
  seg: {
    borderWidth: 1,
    borderColor: "#3b5bdb",
    borderRadius: 8,
    minHeight: 30,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#eef1ff",
  },
  segText: {
    color: "#3b5bdb",
    fontSize: 12,
    fontWeight: "800",
  },
  chipError: {
    color: colors.danger,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: "600",
  },
  sheet: {
    flex: 1,
    backgroundColor: colors.paper,
  },
  bar: {
    minHeight: 52,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: colors.card,
  },
  title: {
    fontSize: 16,
    fontWeight: "800",
    color: colors.ink,
    flex: 1,
    marginRight: 8,
  },
  close: {
    fontSize: 17,
    fontWeight: "700",
    color: colors.accent,
  },
  note: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    color: colors.muted,
    fontSize: 14,
  },
  web: {
    flex: 1,
    backgroundColor: colors.card,
  },
  offer: {
    flex: 1,
    paddingHorizontal: 20,
    paddingTop: 24,
  },
  offerTitle: {
    fontSize: 22,
    fontWeight: "800",
    color: colors.ink,
    marginBottom: 10,
  },
  footer: {
    borderTopWidth: 1,
    borderTopColor: colors.line,
    backgroundColor: colors.card,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 16,
  },
  footerHint: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.muted,
    marginBottom: 10,
  },
  sellBtn: {
    backgroundColor: colors.sell,
    borderRadius: 12,
    minHeight: 52,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  sellBtnText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "800",
    textAlign: "center",
  },
  buyTextWide: {
    color: colors.accentInk,
    fontSize: 16,
    fontWeight: "800",
  },
  ghost: {
    marginTop: 10,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  ghostText: {
    color: colors.ink,
    fontSize: 17,
    fontWeight: "700",
  },
});
