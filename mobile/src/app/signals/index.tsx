import * as SecureStore from "expo-secure-store";
import { Link, router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  ScrollView,
  SectionList,
  Text,
  View,
} from "react-native";

import { api, ApiRequestError } from "@/api";
import { quoteTone } from "@/quote";
import { shownTargets } from "@/targets";
import { useAuth } from "@/auth";
import {
  eligibleFyersBuy,
  FyersBuyChip,
  FyersPlaceSheet,
  type PlaceOrder,
  useFyersBuyConfig,
} from "@/fyersBuy";
import { GuideMark, StarMark } from "@/guide";
import { ChartMark } from "@/marks";
import { hearCalls, SoundMark, toggleScannerMute, unlockSound, useSound } from "@/sound";
import { AppShell } from "@/shell";
import { ErrorWithSignIn } from "@/signInLink";
import { useTheme } from "@/theme";
import type { BuyBroker, ScannerOut, SignalCard, SignalListOut, TraderChannel, WatchPin } from "@/types";
import { colors, ui } from "@/ui";

type DaySection = {
  key: "today" | "earlier";
  title: string;
  hint: string;
  data: SignalCard[];
  total?: number;
};

function istDayKey(iso: string, nowMs: number = Date.now()): string {
  const value = Date.parse(iso);
  const stamp = Number.isFinite(value) ? value : nowMs;
  return new Date(stamp).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function todayIstKey(nowMs: number = Date.now()): string {
  return new Date(nowMs).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function splitByIstDay(signals: SignalCard[], nowMs: number = Date.now()): {
  today: SignalCard[];
  earlier: SignalCard[];
} {
  const todayKey = todayIstKey(nowMs);
  const today: SignalCard[] = [];
  const earlier: SignalCard[] = [];
  for (const signal of signals) {
    if (istDayKey(signal.published_at, nowMs) === todayKey) {
      today.push(signal);
    } else {
      earlier.push(signal);
    }
  }
  return { today, earlier };
}

function actionableSections(signals: SignalCard[], nowMs: number = Date.now()): DaySection[] {
  const { today, earlier } = splitByIstDay(signals, nowMs);
  const sections: DaySection[] = [];
  if (today.length > 0) {
    sections.push({
      key: "today",
      title: "Today",
      hint: "Posted on this IST trading day.",
      data: today,
    });
  }
  if (earlier.length > 0) {
    sections.push({
      key: "earlier",
      title: "Earlier",
      hint: "Still actionable, posted on a prior IST day — check the date before Buy.",
      data: earlier,
    });
  }
  return sections;
}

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
  return new Date(publishedAt).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

const SCANNER_KEY = "quantivo.scanner";
let scannerMemory = "";

async function rememberedScanner(): Promise<string> {
  if (Platform.OS === "web") {
    try {
      return sessionStorage.getItem(SCANNER_KEY) ?? scannerMemory;
    } catch {
      return scannerMemory;
    }
  }
  if (scannerMemory) {
    return scannerMemory;
  }
  try {
    scannerMemory = (await SecureStore.getItemAsync(SCANNER_KEY)) ?? "";
  } catch {
    scannerMemory = "";
  }
  return scannerMemory;
}

function rememberScanner(id: string) {
  scannerMemory = id;
  if (Platform.OS === "web") {
    try {
      sessionStorage.setItem(SCANNER_KEY, id);
    } catch {
      // The choice still applies for this visit.
    }
    return;
  }
  void SecureStore.setItemAsync(SCANNER_KEY, id).catch(() => undefined);
}

function feedNotice(mode: SignalListOut["feed_mode"] | undefined): string | null {
  if (mode === "telegram_pending") {
    return "Telegram is not signed in.";
  }
  if (mode === "mock") {
    return "Sample calls until Telegram is configured.";
  }
  return null;
}

export default function SignalListScreen() {
  const { userId, ready } = useAuth();
  const params = useLocalSearchParams<{ scanner?: string }>();
  const requested = typeof params.scanner === "string" ? params.scanner : "";
  const [feed, setFeed] = useState<SignalListOut | null>(null);
  const [scanner, setScanner] = useState<ScannerOut | null>(null);
  const [view, setView] = useState<"actionable" | "all">("actionable");
  const [channel, setChannel] = useState("all");
  const [channels, setChannels] = useState<TraderChannel[]>([]);
  const [held, setHeld] = useState<ScannerOut[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [priceNote, setPriceNote] = useState(true);
  const [shown, setShown] = useState(40);
  const [shownFor, setShownFor] = useState("actionable:all");
  const channelRef = useRef("all");
  const scannerRef = useRef<ScannerOut | null>(null);
  const viewRef = useRef<"actionable" | "all">("actionable");
  const openedHistory = useRef(false);
  const seenScanner = useRef("");
  const requestSeq = useRef(0);
  const refreshing = useRef(false);
  const historySeq = useRef(0);
  const feedCache = useRef(new Map<string, SignalListOut>());
  const heldRef = useRef<ScannerOut[]>([]);
  const sound = useSound();
  const [pins, setPins] = useState<Set<string>>(new Set());
  const fyersBuy = useFyersBuyConfig();
  const [placeOrder, setPlaceOrder] = useState<PlaceOrder | null>(null);

  const load = useCallback(async (nextView: "actionable" | "all", nextChannel: string) => {
    const seq = ++requestSeq.current;
    const historyTicket = ++historySeq.current;
    setError(null);
    const [catalogue, pinRows] = await Promise.all([
      api<ScannerOut[]>("/api/v1/scanners"),
      api<WatchPin[]>("/api/v1/watchlist/pins").catch(() => [] as WatchPin[]),
    ]);
    if (seq === requestSeq.current) {
      setPins(new Set(pinRows.map((row) => `${row.exchange}:${row.symbol}`)));
    }
    if (seq !== requestSeq.current) {
      return;
    }
    const remembered = await rememberedScanner();
    const chosen =
      catalogue.find((item) => item.id === requested) ??
      catalogue.find((item) => item.id === remembered && item.entitlement_status === "active") ??
      catalogue.find((item) => item.entitlement_status === "active") ??
      catalogue[0] ??
      null;
    if (chosen) {
      rememberScanner(chosen.id);
    }
    scannerRef.current = chosen;
    setScanner(chosen);
    const active = catalogue.filter((item) => item.entitlement_status === "active");
    heldRef.current = active;
    setHeld(active);
    if (chosen && seenScanner.current !== chosen.id) {
      seenScanner.current = chosen.id;
      openedHistory.current = false;
      feedCache.current.clear();
    }
    if (!chosen || chosen.entitlement_status !== "active") {
      setFeed(null);
      setChannels([]);
      return;
    }
    const listed = await api<TraderChannel[]>(`/api/v1/source-channels?scanner_id=${chosen.id}`);
    if (seq !== requestSeq.current) {
      return;
    }
    setChannels(listed);
    const channelQuery = nextChannel === "all" ? "" : `&channel_id=${nextChannel}`;
    const signalPath = `/api/v1/signals?scanner_id=${chosen.id}&view=`;
    let body = await api<SignalListOut>(`${signalPath}${nextView}${channelQuery}`);
    if (seq !== requestSeq.current) {
      return;
    }
    if (body.feed_mode === "mock" && chosen.provider_name === "Mani's") {
      await api("/api/v1/dev/mock-feed/sync", { method: "POST" });
      if (seq !== requestSeq.current) {
        return;
      }
      body = await api<SignalListOut>(`${signalPath}${nextView}${channelQuery}`);
    }
    if (seq !== requestSeq.current) {
      return;
    }
    viewRef.current = nextView;
    feedCache.current.set(`${nextView}:${nextChannel}`, body);
    setFeed(body);
    if (nextView === "actionable" && nextChannel === "all") {
      hearCalls(chosen.id, chosen.name, body.signals);
    }
    if (!openedHistory.current && nextChannel === "all") {
      openedHistory.current = true;
      if (nextView !== "all" && body.feed_mode !== "mock") {
        void api<SignalListOut>(`${signalPath}all`)
          .then((allBody) => {
            if (historyTicket !== historySeq.current) {
              return;
            }
            feedCache.current.set("all:all", allBody);
          })
          .catch(() => undefined);
      }
    }
  }, [requested]);

  const refreshCalls = useCallback(async () => {
    const chosen = scannerRef.current;
    if (!chosen || chosen.entitlement_status !== "active" || refreshing.current) {
      return;
    }
    refreshing.current = true;
    const seq = ++requestSeq.current;
    const nextChannel = channelRef.current;
    const nextView = viewRef.current;
    const channelQuery = nextChannel === "all" ? "" : `&channel_id=${nextChannel}`;
    try {
      const body = await api<SignalListOut>(
        `/api/v1/signals?scanner_id=${chosen.id}&view=${nextView}${channelQuery}`,
      );
      if (seq !== requestSeq.current || channelRef.current !== nextChannel || viewRef.current !== nextView) {
        return;
      }
      feedCache.current.set(`${nextView}:${nextChannel}`, body);
      setFeed(body);
      if (nextView === "actionable" && nextChannel === "all") {
        hearCalls(chosen.id, chosen.name, body.signals);
      }
      for (const other of heldRef.current) {
        if (other.id === chosen.id && nextView === "actionable" && nextChannel === "all") {
          continue;
        }
        const otherBody = await api<SignalListOut>(`/api/v1/signals?scanner_id=${other.id}&view=actionable`);
        if (seq !== requestSeq.current) {
          return;
        }
        hearCalls(other.id, other.name, otherBody.signals);
      }
    } finally {
      refreshing.current = false;
    }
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
      let timer: ReturnType<typeof setInterval> | undefined;
      (async () => {
        try {
          await load(view, channelRef.current);
        } catch (caught) {
          if (!cancelled) {
            setError(caught instanceof ApiRequestError ? caught.message : "The feed could not be loaded.");
          }
        }
        if (!cancelled) {
          timer = setInterval(() => {
            void refreshCalls().catch(() => undefined);
          }, 5_000);
        }
      })();
      return () => {
        cancelled = true;
        if (timer) {
          clearInterval(timer);
        }
      };
    }, [channel, load, ready, refreshCalls, userId, view]),
  );

  function showCached(nextView: "actionable" | "all", nextChannel: string) {
    const cached = feedCache.current.get(`${nextView}:${nextChannel}`);
    if (cached) {
      setFeed(cached);
    }
  }

  function chooseView(next: "actionable" | "all") {
    if (view === next) {
      return;
    }
    viewRef.current = next;
    showCached(next, channelRef.current);
    setView(next);
  }

  function chooseChannel(id: string) {
    channelRef.current = id;
    showCached(viewRef.current, id);
    setChannel(id);
  }

  function openScanner(id: string) {
    if (scanner?.id === id) {
      return;
    }
    chooseChannel("all");
    router.replace(`/signals?scanner=${id}`);
  }

  async function register(active: boolean) {
    if (channel === "all") {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api(`/api/v1/source-channels/${channel}/registration`, {
        method: "PUT",
        body: JSON.stringify({ active }),
      });
      await load(view, channel);
    } catch (caught) {
      setError(caught instanceof ApiRequestError ? caught.message : "The channel registration could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function activate() {
    if (!scanner) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api(`/api/v1/scanners/${scanner.id}/activate`, { method: "POST" });
      await load("actionable", "all");
      setView("actionable");
    } catch (caught) {
      setError(caught instanceof ApiRequestError ? caught.message : "Activation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function togglePin(signal: SignalCard) {
    const key = `${signal.exchange}:${signal.symbol}`;
    const on = pins.has(key);
    setPins((current) => {
      const next = new Set(current);
      if (on) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
    try {
      if (on) {
        await api(
          `/api/v1/watchlist?symbol=${encodeURIComponent(signal.symbol)}&exchange=${encodeURIComponent(signal.exchange)}`,
          { method: "DELETE" },
        );
      } else {
        await api("/api/v1/watchlist", {
          method: "PUT",
          body: JSON.stringify({ symbol: signal.symbol, exchange: signal.exchange }),
        });
      }
    } catch (caught) {
      setPins((current) => {
        const next = new Set(current);
        if (on) {
          next.add(key);
        } else {
          next.delete(key);
        }
        return next;
      });
      setError(caught instanceof ApiRequestError ? caught.message : "The watchlist could not be changed.");
    }
  }

  if (!ready || !userId) {
    return (
      <AppShell title="Home">
        <ActivityIndicator style={{ marginTop: 24 }} />
      </AppShell>
    );
  }

  const needsActivation = scanner != null && scanner.entitlement_status !== "active" && feed == null;
  const scannerHeading =
    held.length > 1 ? (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0 }}
        contentContainerStyle={ui.tabRow}
      >
        {held.map((item) => {
          const selected = item.id === scanner?.id;
          const scannerMuted = sound.scanners.includes(item.id);
          return (
            <View key={item.id} style={{ flexDirection: "row", alignItems: "center" }}>
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                style={[ui.tab, selected ? ui.tabOn : null]}
                onPress={() => openScanner(item.id)}
              >
                <Text style={selected ? ui.barTabText : ui.barTabTextOff}>{item.name}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={scannerMuted ? `Unmute ${item.name}` : `Mute ${item.name}`}
                onPress={() => {
                  unlockSound();
                  toggleScannerMute(item.id);
                }}
                hitSlop={10}
                style={{ width: 32, height: 36, alignItems: "center", justifyContent: "center" }}
              >
                <SoundMark muted={scannerMuted} size={16} />
              </Pressable>
            </View>
          );
        })}
      </ScrollView>
    ) : null;

  const PAGE = 40;
  const listKey = `${view}:${channel}`;
  if (shownFor !== listKey) {
    setShownFor(listKey);
    setShown(PAGE);
  }
  const allRows = feed && channels.length > 0 && !feed.registration_required ? feed.signals : [];
  const actionableCount = feed
    ? view === "actionable"
      ? feed.signals.length
      : Math.max(0, feed.signals.length - feed.hidden_non_actionable)
    : 0;
  const daySplit = view === "actionable" ? splitByIstDay(allRows) : null;
  const orderedRows =
    daySplit != null ? [...daySplit.today, ...daySplit.earlier] : allRows;
  const visibleCap = shownFor === listKey ? shown : PAGE;
  const rows = orderedRows.slice(0, visibleCap);
  const sections =
    view === "actionable"
      ? actionableSections(rows).map((section) => {
          const total =
            section.key === "today" ? (daySplit?.today.length ?? 0) : (daySplit?.earlier.length ?? 0);
          return { ...section, total };
        })
      : [];

  const listHeader = (
    <View>
      {!scanner ? <Text style={ui.meta}>Loading the catalogue</Text> : null}
      {feedNotice(feed?.feed_mode) ? <Text style={ui.meta}>{feedNotice(feed?.feed_mode)}</Text> : null}
      {error ? <ErrorWithSignIn message={error} /> : null}
      {needsActivation ? (
        <View style={ui.card}>
          <Text style={ui.rowTitle}>{scanner.name}</Text>
          <Text style={ui.meta}>{scanner.description}</Text>
          <Text style={ui.meta}>
            Catalogue price {scanner.price_inr ? `₹${scanner.price_inr}` : "not listed"}{" "}
            {scanner.billing_frequency ?? ""}. Activation does not create a payment.
          </Text>
          <Pressable style={[ui.primary, { marginTop: 14, cursor: "pointer" }]} disabled={busy} onPress={activate}>
            <Text style={ui.primaryText}>{busy ? "Activating…" : "Activate"}</Text>
          </Pressable>
        </View>
      ) : null}
      {feed && channels.length === 0 ? (
        <Text style={[ui.lead, { marginTop: 12 }]}>No channels yet.</Text>
      ) : null}
      {feed && channels.length > 0 ? (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={ui.tabRow}>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: channel === "all" }}
              style={[ui.tab, channel === "all" ? ui.tabOn : null]}
              onPress={() => chooseChannel("all")}
            >
              <Text style={channel === "all" ? ui.tabTextOn : ui.tabText}>All</Text>
            </Pressable>
            {channels.map((item) => (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: channel === item.id }}
                style={[ui.tab, channel === item.id ? ui.tabOn : null]}
                onPress={() => chooseChannel(item.id)}
              >
                <Text style={channel === item.id ? ui.tabTextOn : ui.tabText}>{item.name}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <View style={ui.viewBar} accessibilityRole="tablist">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Actionable calls, ${actionableCount}`}
              accessibilityState={{ selected: view === "actionable" }}
              style={[ui.viewSegment, view === "actionable" ? ui.viewSegmentOn : null]}
              onPress={() => chooseView("actionable")}
            >
              <Text style={view === "actionable" ? ui.viewTextOn : ui.viewText}>
                Actionable
                <Text style={ui.viewCount}> · {actionableCount.toLocaleString("en-IN")}</Text>
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                feed.hidden_non_actionable === 0
                  ? "All calls"
                  : `All calls, ${feed.hidden_non_actionable} closed`
              }
              accessibilityState={{ selected: view === "all" }}
              style={[ui.viewSegment, ui.viewDivider, view === "all" ? ui.viewSegmentOn : null]}
              onPress={() => chooseView("all")}
            >
              <Text style={view === "all" ? ui.viewTextOn : ui.viewText}>
                All
                {feed.hidden_non_actionable > 0 ? (
                  <Text style={ui.viewCount}> · {feed.hidden_non_actionable.toLocaleString("en-IN")}</Text>
                ) : null}
              </Text>
            </Pressable>
          </View>
          {channel === "all" && feed.omitted_channels && feed.omitted_channels.length > 0 ? (
            <Text style={ui.meta}>
              Not registered for {feed.omitted_channels.join(", ")}. Those calls are left out of All.
            </Text>
          ) : null}
          {priceNote && feed.quote_feed === "unconfigured" ? (
            <View style={ui.note}>
              <Text style={ui.noteText}>
                Last traded price, and the entry and exit time, need a Fyers app. The trigger on each call is the
                scanner's price.
              </Text>
              <Pressable
                style={ui.noteClose}
                accessibilityRole="button"
                accessibilityLabel="Dismiss price note"
                onPress={() => setPriceNote(false)}
              >
                <Text style={{ fontSize: 18, color: colors.ink }}>×</Text>
              </Pressable>
            </View>
          ) : null}
          {feed.quote_feed === "unavailable" ? (
            <Text style={ui.meta}>Last traded price could not be read from Fyers.</Text>
          ) : null}
        </>
      ) : null}
    </View>
  );

  const listFooter =
    feed && channels.length > 0 ? (
      <View>
        {feed.registration_required ? (
          <View style={ui.card}>
            <Text style={ui.rowTitle}>You are not registered for {feed.selected_channel_name}</Text>
            <Text style={ui.meta}>
              This channel's calls stay hidden until you register. Registration does not create a payment.
            </Text>
            <Pressable
              style={[ui.primary, { marginTop: 14, cursor: "pointer" }]}
              disabled={busy}
              onPress={() => register(true)}
            >
              <Text style={ui.primaryText}>{busy ? "Saving…" : "Register for this channel"}</Text>
            </Pressable>
          </View>
        ) : feed.signals.length === 0 ? (
          <Text style={ui.lead}>
            {feed.feed_mode === "telegram_pending"
              ? "Sample calls are hidden. Set this worker's Telegram login to load history and new posts."
              : feed.feed_mode === "telegram" || feed.feed_mode === "http_api"
                ? "No channel calls in this view yet."
                : "No calls in this view."}
          </Text>
        ) : null}
        {shown < orderedRows.length ? (
          <Text style={ui.meta}>
            Showing {shown.toLocaleString("en-IN")} of {orderedRows.length.toLocaleString("en-IN")}. Scroll for more.
          </Text>
        ) : null}
        {channel !== "all" && !feed.registration_required && channels.length > 1 ? (
          <Pressable style={[ui.ghost, { cursor: "pointer" }]} disabled={busy} onPress={() => register(false)}>
            <Text style={ui.ghostText}>Leave this channel</Text>
          </Pressable>
        ) : null}
      </View>
    ) : undefined;

  function renderSignal({ item }: { item: SignalCard }) {
    return (
      <SignalRow
        signal={item}
        earlier={
          view === "actionable" && istDayKey(item.published_at) !== todayIstKey()
        }
        pinned={pins.has(`${item.exchange}:${item.symbol}`)}
        onPin={() => void togglePin(item)}
        buyAppId={fyersBuy.config?.configured ? fyersBuy.config.buy_app_id : ""}
        buyMode={fyersBuy.config?.mode ?? "connect"}
        buyBroker={fyersBuy.config?.broker}
        onBuyOpen={setPlaceOrder}
      />
    );
  }

  function onListScroll(event: {
    nativeEvent: {
      contentOffset: { y: number };
      contentSize: { height: number };
      layoutMeasurement: { height: number };
    };
  }) {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const nearEnd = contentOffset.y + layoutMeasurement.height > contentSize.height - 320;
    if (contentOffset.y > 80 && nearEnd && shown < orderedRows.length) {
      setShown(Math.min(shown + PAGE, orderedRows.length));
    }
  }

  const listProps = {
    style: { flex: 1 } as const,
    initialNumToRender: 12,
    maxToRenderPerBatch: 8,
    windowSize: 5,
    scrollEventThrottle: 200,
    onScroll: onListScroll,
    contentContainerStyle: { paddingHorizontal: 16, paddingBottom: 28 },
    ListHeaderComponent: listHeader,
    ListFooterComponent: listFooter,
  };

  return (
    <AppShell title={scanner?.name ?? "Home"} heading={scannerHeading}>
      <FyersPlaceSheet order={placeOrder} onClose={() => setPlaceOrder(null)} />
      {view === "actionable" && sections.length > 0 ? (
        <SectionList
          {...listProps}
          sections={sections}
          keyExtractor={(signal) => signal.id}
          renderItem={renderSignal}
          renderSectionHeader={({ section }) => (
            <DayBand
              title={section.title}
              count={section.total ?? section.data.length}
              hint={section.hint}
            />
          )}
          stickySectionHeadersEnabled={false}
        />
      ) : (
        <FlatList
          {...listProps}
          data={rows}
          keyExtractor={(signal) => signal.id}
          renderItem={renderSignal}
        />
      )}
    </AppShell>
  );
}

function DayBand({ title, count, hint }: { title: string; count: number; hint: string }) {
  useTheme();
  return (
    <View accessibilityRole="header">
      <View style={ui.dayBand}>
        <Text style={ui.dayBandTitle}>{title}</Text>
        <Text style={ui.dayBandCount}>{count.toLocaleString("en-IN")}</Text>
      </View>
      <Text style={ui.dayBandHint}>{hint}</Text>
    </View>
  );
}

function PinMark({ pinned }: { pinned: boolean }) {
  const ink = pinned ? colors.accent : colors.secondary;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no" style={{ width: 22, height: 22 }}>
      <View
        style={{
          position: "absolute",
          top: 1,
          left: 7,
          width: 8,
          height: 8,
          borderRadius: 4,
          borderWidth: 2,
          borderColor: ink,
          backgroundColor: pinned ? ink : "transparent",
        }}
      />
      <View
        style={{
          position: "absolute",
          top: 8,
          left: 10,
          width: 2,
          height: 12,
          backgroundColor: ink,
        }}
      />
    </View>
  );
}

function quoted(signal: SignalCard): boolean {
  return signal.segment === "equity" && signal.guide !== "no_symbol";
}

/** Q Scanner / PDL Sweep rows — cap · horizon · Equity is the same on almost every name. */
function isPdlCall(signal: SignalCard): boolean {
  return signal.scanner_name === "Q Scanner" || Boolean(signal.sweep_time);
}

function priceLine(signal: SignalCard): { label: string; price: string; color?: string; change: string } | null {
  if (!quoted(signal)) {
    return null;
  }
  const tone = quoteTone(signal.change_percent);
  return {
    label: signal.quote_label ?? "Last LTP",
    price: signal.quote_state === "ready" && signal.last_price ? signal.last_price : "—",
    color: tone.color,
    change: signal.quote_state === "ready" && signal.last_price ? tone.text : "",
  };
}

function finalTargetRr(signal: SignalCard): string | null {
  const targets = signal.provider_values.targets;
  if (targets.length === 0) {
    return null;
  }
  return targets[targets.length - 1]?.risk_reward ?? null;
}

function SignalRow({
  signal,
  earlier,
  pinned,
  onPin,
  buyAppId,
  buyMode,
  buyBroker,
  onBuyOpen,
}: {
  signal: SignalCard;
  earlier?: boolean;
  pinned: boolean;
  onPin: () => void;
  buyAppId: string;
  buyMode: "connect" | "api";
  buyBroker?: BuyBroker;
  onBuyOpen: (order: PlaceOrder) => void;
}) {
  useTheme();
  const sideColor = signal.side === "SELL" ? colors.sell : colors.buy;
  const traded = priceLine(signal);
  const showBuy = Boolean(buyAppId) && eligibleFyersBuy(signal);
  const pdl = isPdlCall(signal);
  // Kept for non-PDL rows. On PDL almost every name shares Large cap · Intraday · Equity.
  const contextLine = [
    signal.cap_label,
    signal.horizon_raw,
    signal.channel_name,
  ]
    .filter((part): part is string => Boolean(part && String(part).trim()))
    .join(" · ");
  const shown = shownTargets(signal.provider_values.targets);
  const stopText = signal.provider_values.stop_loss ?? "Waiting";
  const stopSuffix = signal.provider_values.note?.includes("Estimated stop.") ? " est" : "";
  const levels =
    shown.length === 0
      ? `Trg ${signal.provider_values.trigger_price} · SL ${stopText}${stopSuffix} · Waiting`
      : `Trg ${signal.provider_values.trigger_price} · SL ${stopText}${stopSuffix}${shown
          .map((target) => ` · ${target.label} ${target.price}`)
          .join("")}`;
  const finalRr = finalTargetRr(signal);
  return (
    <View style={[ui.call, { flexDirection: "row", alignItems: "flex-start" }]}>
      <Link href={`/signals/${signal.id}`} asChild>
        <Pressable style={{ flex: 1, cursor: "pointer" }}>
          <View style={ui.callTop}>
            <View style={{ flex: 1, minWidth: 0, marginRight: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", minWidth: 0 }}>
                {/* Wrapper View is required on Android so the symbol can shrink and ellipsize. */}
                <View style={{ flex: 1, minWidth: 0, marginRight: 8 }}>
                  <Text style={ui.symbol} numberOfLines={1} ellipsizeMode="tail">
                    {signal.symbol}
                  </Text>
                </View>
                <Text style={[ui.side, { color: sideColor }]}>{signal.side}</Text>
              </View>
              <View style={{ marginTop: 4, alignSelf: "flex-start" }}>
                <GuideMark code={signal.guide} label={signal.guide_label} hint={signal.guide_hint} />
              </View>
            </View>
            <View style={ui.qtyCol}>
              <Text style={ui.qty}>{signal.suggested_quantity ?? "—"}</Text>
              <Text style={ui.qtyUnit}>qty</Text>
            </View>
          </View>
          {signal.stars != null ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <StarMark
                count={signal.stars}
                hint={signal.star_hint ?? "The desk's 7-day target touch rating."}
              />
              {signal.hit_rate != null ? <Text style={ui.callMeta}>{signal.hit_rate}% in 7 days</Text> : null}
            </View>
          ) : null}
          <Text style={[ui.callMeta, earlier ? { fontWeight: "700", color: colors.warn } : null]}>
            {earlier ? "Earlier · " : null}
            {!pdl && contextLine ? `${contextLine} · ` : null}
            {ageLabel(signal.published_at)}
            {signal.sweep_time ? ` · Sweep ${signal.sweep_time}` : ""}
            {signal.earlier_hit_label ? ` · ${signal.earlier_hit_label}` : ""}
          </Text>
          {traded ? (
            <Text style={ui.callPrice}>
              {traded.label}{" "}
              <Text style={{ fontWeight: "700", color: traded.color }}>
                {traded.price}
                {traded.change}
              </Text>
              {signal.from_entry_percent ? ` · from entry ${signal.from_entry_percent}%` : ""}
            </Text>
          ) : null}
          <Text style={ui.callPrice}>
            {levels}
            {signal.target_gain_percent ? ` · gain ${signal.target_gain_percent}%` : ""}
            {finalRr ? ` · RR ${finalRr}` : ""}
          </Text>
        </Pressable>
      </Link>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={pinned ? `Remove ${signal.symbol} from the watchlist` : `Pin ${signal.symbol}`}
        accessibilityState={{ selected: pinned }}
        onPress={onPin}
        hitSlop={6}
        style={ui.chartIcon}
      >
        <PinMark pinned={pinned} />
      </Pressable>
      {quoted(signal) ? (
        <Link href={`/signals/${signal.id}/chart?from=list`} push asChild>
          <Pressable style={ui.chartIcon} accessibilityRole="link" accessibilityLabel={`Chart for ${signal.symbol}`}>
            <ChartMark />
          </Pressable>
        </Link>
      ) : (
        <View style={ui.chartIcon} />
      )}
      {showBuy ? (
        <FyersBuyChip signal={signal} appId={buyAppId} mode={buyMode} broker={buyBroker} onOpen={onBuyOpen} />
      ) : null}
    </View>
  );
}
