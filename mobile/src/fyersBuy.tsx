import { useEffect, useMemo, useRef, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

import { API_URL, api, ApiRequestError } from "@/api";
import { kiteGttInjectScript } from "@/kiteGtt";
import { shownTargets } from "@/targets";
import { useTheme } from "@/theme";
import type { BuyBroker, FyersBuyConfigOut, SignalCard } from "@/types";
import type { ColorTokens } from "@/ui";

type OrderType = "MARKET" | "LIMIT";
type Product = "INTRADAY" | "CNC";
type Side = "BUY" | "SELL";
type SellMode = "mis_limit" | "gtt_single" | "gtt_oco";
type SheetStep = "place" | "offerSell" | "done";
type PlacePhase = "idle" | "awaitingConfirm" | "readyForSell";
type GttChoice = "gtt_single" | "gtt_oco";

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
  /** Follow-up sell shape. Set on SELL tickets after Buy. */
  sellMode?: SellMode;
  sellTargetPrice?: number;
  sellTargetLabel?: string;
  stopPrice?: number;
  stopLabel?: string;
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

function placeIntent(order: PlaceOrder): "buy" | "mis_sell" | "gtt_single" | "gtt_oco" {
  if (order.side === "BUY") {
    return "buy";
  }
  if (order.sellMode === "gtt_oco") {
    return "gtt_oco";
  }
  if (order.sellMode === "gtt_single") {
    return "gtt_single";
  }
  return "mis_sell";
}

function placeUrl(order: PlaceOrder): string {
  const base = API_URL.replace(/\/$/, "");
  const intent = placeIntent(order);
  const query = new URLSearchParams({
    app_id: order.appId,
    fyers_symbol: order.fyersSymbol,
    quantity: String(order.quantity),
    order_type: order.orderType,
    product: order.product,
    price: String(order.price),
    label: order.label,
    side: order.side,
    intent,
  });
  if (order.ltp) {
    query.set("ltp", order.ltp);
  }
  if (order.broker) {
    query.set("broker", order.broker);
  }
  if (order.stopPrice != null && order.stopPrice > 0) {
    query.set("stop_price", String(order.stopPrice));
  }
  if (order.sellTargetLabel) {
    query.set("target_label", order.sellTargetLabel);
  }
  if (order.stopLabel) {
    query.set("stop_label", order.stopLabel);
  }
  return `${base}/api/v1/execution/fyers-place?${query.toString()}`;
}

/** Build the post-buy sell ticket. MIS buy → MIS limit; CNC buy → GTT single (or OCO). */
export function sellFromBuy(order: PlaceOrder, gttChoice: GttChoice = "gtt_single"): PlaceOrder | null {
  const target = order.sellTargetPrice;
  if (target == null || !(target > 0)) {
    return null;
  }
  if (order.product === "INTRADAY") {
    return {
      ...order,
      side: "SELL",
      orderType: "LIMIT",
      product: "INTRADAY",
      price: target,
      sellMode: "mis_limit",
    };
  }
  const canOco = order.stopPrice != null && order.stopPrice > 0;
  const mode: SellMode = gttChoice === "gtt_oco" && canOco ? "gtt_oco" : "gtt_single";
  return {
    ...order,
    side: "SELL",
    orderType: "LIMIT",
    product: "CNC",
    price: target,
    sellMode: mode,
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
  const { colors } = useTheme();
  const styles = useMemo(() => buyStyles(colors), [colors]);
  const [note, setNote] = useState<string | null>(null);
  const [step, setStep] = useState<SheetStep>("place");
  const [phase, setPhase] = useState<PlacePhase>("idle");
  const [active, setActive] = useState<PlaceOrder | null>(order);
  const [gttChoice, setGttChoice] = useState<GttChoice>("gtt_single");
  const webRef = useRef<WebView>(null);

  useEffect(() => {
    setNote(null);
    setStep("place");
    setPhase("idle");
    setActive(order);
    setGttChoice("gtt_single");
  }, [order]);

  if (!order || !active) {
    return null;
  }

  const isKite = (active.broker ?? order.broker) === "kite_publisher";
  const brokerTitle = isKite ? "Zerodha Kite" : "Fyers Place";
  const brokerShort = isKite ? "Zerodha" : "Fyers";
  const buyWasCnc = order.product === "CNC";
  const buyWasMis = order.product === "INTRADAY";
  const canOco = buyWasCnc && order.stopPrice != null && order.stopPrice > 0;
  const sell = sellFromBuy(order, gttChoice);
  const isGttSell = active.side === "SELL" && (active.sellMode === "gtt_single" || active.sellMode === "gtt_oco");
  const titleSide =
    active.side === "BUY"
      ? "Buy"
      : active.sellMode === "gtt_oco"
        ? "GTT OCO"
        : active.sellMode === "gtt_single"
          ? "GTT Single"
          : "MIS Sell";
  const showBuyContinue = step === "place" && active.side === "BUY" && phase === "readyForSell" && sell != null;
  const showSellContinue =
    step === "place" && active.side === "SELL" && phase === "readyForSell";

  function continueSell() {
    if (!sell) {
      return;
    }
    setActive(sell);
    setPhase("idle");
    setNote(null);
    setStep("place");
  }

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
            ref={webRef}
            key={`${active.side}-${active.sellMode ?? "buy"}-${active.price}-${active.quantity}`}
            source={{ uri: placeUrl(active) }}
            style={styles.web}
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            setSupportMultipleWindows
            javaScriptEnabled
            domStorageEnabled
            startInLoadingState
            originWhitelist={["https://*"]}
            injectedJavaScript={
              isGttSell && isKite ? kiteGttInjectScript(active) : undefined
            }
            onLoadEnd={() => {
              if (isGttSell && isKite) {
                webRef.current?.injectJavaScript(kiteGttInjectScript(active));
              }
            }}
            onError={() => {
              setPhase("readyForSell");
              setNote(
                active.side === "BUY"
                  ? `${brokerShort} finished. If Buy succeeded, place the follow-up below or close.`
                  : isGttSell
                    ? `${brokerShort} finished. Confirm the GTT on ${brokerShort}, then close.`
                    : `${brokerShort} finished. Close when MIS Sell is done.`,
              );
            }}
            onHttpError={() => {
              setPhase("readyForSell");
              setNote(
                active.side === "BUY"
                  ? `${brokerShort} finished. If Buy succeeded, place the follow-up below or close.`
                  : isGttSell
                    ? `${brokerShort} finished. Confirm the GTT on ${brokerShort}, then close.`
                    : `${brokerShort} finished. Close when MIS Sell is done.`,
              );
            }}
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
                  setPhase("readyForSell");
                  setNote(
                    active.side === "BUY"
                      ? `Read the ${brokerShort} confirmation above. Continue only after Buy succeeds.`
                      : isGttSell
                        ? `Kite opens the GTT form for ${order.label}. Change trigger, quantity, or price, then Place. Close when done.`
                        : `Read the ${brokerShort} confirmation above. Close when MIS Sell is done.`,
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
        {showBuyContinue && sell ? (
          <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
            {buyWasMis ? (
              <Text style={styles.footerHint}>
                After {brokerShort} confirms Buy, place an MIS sell at {order.sellTargetLabel ?? "target"}{" "}
                {sell.price}.
              </Text>
            ) : (
              <Text style={styles.footerHint}>
                After {brokerShort} confirms CNC Buy, place a GTT
                {gttChoice === "gtt_oco" ? " OCO" : " single"} sell at{" "}
                {order.sellTargetLabel ?? "target"} {sell.price}
                {gttChoice === "gtt_oco" && order.stopPrice
                  ? ` with stop ${order.stopPrice}`
                  : ""}
                . Publisher cannot create the GTT for you — confirm it on {brokerShort}.
              </Text>
            )}
            {canOco ? (
              <View style={styles.gttRow}>
                <Pressable
                  style={[styles.gttChip, gttChoice === "gtt_single" ? styles.gttChipOn : null]}
                  onPress={() => setGttChoice("gtt_single")}
                  accessibilityRole="button"
                  accessibilityState={{ selected: gttChoice === "gtt_single" }}
                >
                  <Text style={gttChoice === "gtt_single" ? styles.gttChipTextOn : styles.gttChipText}>
                    GTT Single
                  </Text>
                </Pressable>
                <Pressable
                  style={[styles.gttChip, gttChoice === "gtt_oco" ? styles.gttChipOn : null]}
                  onPress={() => setGttChoice("gtt_oco")}
                  accessibilityRole="button"
                  accessibilityState={{ selected: gttChoice === "gtt_oco" }}
                >
                  <Text style={gttChoice === "gtt_oco" ? styles.gttChipTextOn : styles.gttChipText}>
                    GTT OCO
                  </Text>
                </Pressable>
              </View>
            ) : null}
            <Pressable style={styles.sellBtn} onPress={continueSell}>
              <Text style={styles.sellBtnText}>
                {buyWasMis
                  ? `Buy confirmed — Place MIS Sell @ ${sell.price}`
                  : gttChoice === "gtt_oco"
                    ? `Buy confirmed — Place GTT OCO @ ${sell.price}`
                    : `Buy confirmed — Place GTT Single @ ${sell.price}`}
              </Text>
            </Pressable>
            <Pressable style={styles.ghost} onPress={onClose}>
              <Text style={styles.ghostText}>Done — skip sell</Text>
            </Pressable>
          </View>
        ) : null}
        {showSellContinue ? (
          <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
            <Text style={styles.footerHint}>
              {isGttSell
                ? `When the GTT for ${order.label} is placed on ${brokerShort}, you can close this sheet.`
                : `When ${brokerShort} confirms MIS Sell, you can close this sheet.`}
            </Text>
            <Pressable style={styles.buyBtnWide} onPress={onClose}>
              <Text style={styles.buyTextWide}>
                {isGttSell ? "GTT done — Close" : "Sell confirmed — Close"}
              </Text>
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
  const { colors } = useTheme();
  const styles = useMemo(() => buyStyles(colors), [colors]);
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
  const stopRaw = signal.provider_values.stop_loss;
  const stopPrice = stopRaw != null && stopRaw !== "" ? Number(stopRaw) : NaN;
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
        stopPrice: Number.isFinite(stopPrice) && stopPrice > 0 ? stopPrice : undefined,
        stopLabel: Number.isFinite(stopPrice) && stopPrice > 0 ? "SL" : undefined,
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

function buyStyles(colors: ColorTokens) {
  return StyleSheet.create({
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
      borderWidth: 1.5,
      borderColor: colors.secondary,
      borderRadius: 8,
      backgroundColor: colors.field,
      minHeight: 34,
      paddingHorizontal: 6,
      paddingVertical: 4,
      fontSize: 14,
      fontWeight: "700",
      fontVariant: ["tabular-nums"],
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
    gttRow: {
      flexDirection: "row",
      gap: 8,
      marginBottom: 12,
    },
    gttChip: {
      flex: 1,
      minHeight: 40,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.line,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.field,
    },
    gttChipOn: {
      borderColor: colors.accent,
      backgroundColor: colors.menu,
    },
    gttChipText: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.muted,
    },
    gttChipTextOn: {
      fontSize: 14,
      fontWeight: "800",
      color: colors.ink,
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
}
