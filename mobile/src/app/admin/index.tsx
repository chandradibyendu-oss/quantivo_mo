import { router, useFocusEffect } from "expo-router";
import * as ExpoLinking from "expo-linking";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";

import { API_URL, api, ApiRequestError } from "@/api";
import { useAuth } from "@/auth";
import { backToAccount } from "@/back";
import { openFyersLogin } from "@/fyersAuth";
import { AppShell } from "@/shell";
import { ErrorWithSignIn } from "@/signInLink";
import type {
  BuyBroker,
  ChannelLookupOut,
  ChannelMatch,
  FeedKind,
  CallClocksOut,
  FeedOut,
  FyersBuyConfigOut,
  FyersConfigOut,
  FyersConnectOut,
  KiteAppOut,
  AdminOrderRow,
  MeOut,
  QuantivoDeskOut,
  ScannerOut,
  TelegramLoginOut,
} from "@/types";
import { colors, ui } from "@/ui";

type Draft = {
  kind: FeedKind;
  status: "active" | "inactive";
  displayName: string;
  channelName: string;
  channelId: string;
  pollLimit: string;
  url: string;
  pollSeconds: string;
  authEnv: string;
};

function draftFrom(feed: FeedOut): Draft {
  const options = feed.options;
  return {
    kind: feed.kind,
    status: feed.status,
    displayName: feed.channel_name,
    channelName: "",
    channelId: String(options.channel_id ?? ""),
    pollLimit: String(options.poll_limit ?? 40),
    url: String(options.url ?? ""),
    pollSeconds: String(options.poll_seconds ?? 60),
    authEnv: String(options.auth_env ?? ""),
  };
}

function optionsFor(draft: Draft): Record<string, string | number> {
  if (draft.kind === "none") {
    return {};
  }
  if (draft.kind === "telegram") {
    return {
      channel_id: draft.channelId.trim(),
      parser: "equity_calls",
      poll_limit: Number(draft.pollLimit),
    };
  }
  const body: Record<string, string | number> = {
    url: draft.url.trim(),
    method: "GET",
    poll_seconds: Number(draft.pollSeconds),
  };
  if (draft.authEnv.trim()) {
    body.auth_env = draft.authEnv.trim();
  }
  return body;
}

const FYERS_WAIT_MS = 120_000;
const FYERS_POLL_MS = 2_000;

export default function AdminScreen() {
  const { userId, ready } = useAuth();
  const [login, setLogin] = useState<TelegramLoginOut | null>(null);
  const [fyers, setFyers] = useState<FyersConfigOut | null>(null);
  const [quantivoDesk, setQuantivoDesk] = useState<QuantivoDeskOut | null>(null);
  const [quantivoNote, setQuantivoNote] = useState<string | null>(null);
  const [quantivoError, setQuantivoError] = useState(false);
  const [quantivoBusy, setQuantivoBusy] = useState(false);
  const [clocks, setClocks] = useState<CallClocksOut | null>(null);
  const [intradayMinutes, setIntradayMinutes] = useState("30");
  const [shortDays, setShortDays] = useState("30");
  const [longDays, setLongDays] = useState("30");
  const [clockNote, setClockNote] = useState<string | null>(null);
  const [clockError, setClockError] = useState(false);
  const [clockSaving, setClockSaving] = useState(false);
  const [fyersAppId, setFyersAppId] = useState("");
  const [fyersSecret, setFyersSecret] = useState("");
  const [fyersPin, setFyersPin] = useState("");
  const [fyersClient, setFyersClient] = useState("");
  const [fyersTotp, setFyersTotp] = useState("");
  const [fyersEdit, setFyersEdit] = useState(false);
  const fyersRedirect = `${API_URL.replace(/\/$/, "")}/api/v1/admin/fyers/callback`;
  const [fyersNote, setFyersNote] = useState<string | null>(null);
  const [fyersError, setFyersError] = useState(false);
  const [fyersSaving, setFyersSaving] = useState(false);
  const [fyersRemove, setFyersRemove] = useState(false);
  const [fyersWaiting, setFyersWaiting] = useState(false);
  const fyersWaitingRef = useRef(false);
  const fyersPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [fyersBuy, setFyersBuy] = useState<FyersBuyConfigOut | null>(null);
  const [fyersBuyAppId, setFyersBuyAppId] = useState("");
  const [fyersBuyMode, setFyersBuyMode] = useState<"connect" | "api">("connect");
  const [buyBroker, setBuyBroker] = useState<BuyBroker>("fyers_connect");
  const [kitePublisherKey, setKitePublisherKey] = useState("");
  const [fyersBuyNote, setFyersBuyNote] = useState<string | null>(null);
  const [fyersBuyError, setFyersBuyError] = useState(false);
  const [fyersBuySaving, setFyersBuySaving] = useState(false);
  const [kite, setKite] = useState<KiteAppOut | null>(null);
  const [kiteKey, setKiteKey] = useState("");
  const [kiteSecret, setKiteSecret] = useState("");
  const [kiteEdit, setKiteEdit] = useState(false);
  const kiteRedirect = `${API_URL.replace(/\/$/, "")}/api/v1/broker/zerodha/callback`;
  const [kiteNote, setKiteNote] = useState<string | null>(null);
  const [kiteError, setKiteError] = useState(false);
  const [kiteSaving, setKiteSaving] = useState(false);
  const [kiteRemove, setKiteRemove] = useState(false);
  const [feeds, setFeeds] = useState<FeedOut[]>([]);
  const [scanners, setScanners] = useState<ScannerOut[]>([]);
  const [providerName, setProviderName] = useState("");
  const [scannerName, setScannerName] = useState("");
  const [scannerDescription, setScannerDescription] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ channelId: string; text: string; error: boolean } | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [channelAdds, setChannelAdds] = useState<
    Record<string, { name: string; segment: "equity" | "fno" | "commodity" }>
  >({});
  const [providerDrafts, setProviderDrafts] = useState<Record<string, string>>({});
  const [descriptionDrafts, setDescriptionDrafts] = useState<Record<string, string>>({});
  const [removingScanner, setRemovingScanner] = useState<string | null>(null);
  const [scannerDrafts, setScannerDrafts] = useState<Record<string, string>>({});
  const [savingScanner, setSavingScanner] = useState<string | null>(null);
  const [scannerNote, setScannerNote] = useState<{ id: string; text: string; error: boolean } | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const [warning, setWarning] = useState<{ channelId: string; kind: "stop" | "delete" } | null>(null);
  const [orders, setOrders] = useState<AdminOrderRow[]>([]);
  const [orderTarget, setOrderTarget] = useState<AdminOrderRow | null>(null);
  const [orderBusy, setOrderBusy] = useState(false);
  const [orderNote, setOrderNote] = useState<string | null>(null);
  const [orderError, setOrderError] = useState(false);

  const load = useCallback(async () => {
    const profile = await api<MeOut>("/api/v1/me");
    if (!profile.roles.includes("admin")) {
      router.replace("/signals");
      return;
    }
    const [nextLogin, nextFyers, nextFyersBuy, nextKite, nextClocks, nextFeeds, catalogue, nextOrders] = await Promise.all([
      api<TelegramLoginOut>("/api/v1/admin/telegram-login"),
      api<FyersConfigOut>("/api/v1/admin/fyers"),
      api<FyersBuyConfigOut>("/api/v1/admin/fyers-buy"),
      api<KiteAppOut>("/api/v1/admin/zerodha"),
      api<CallClocksOut>("/api/v1/admin/call-clocks"),
      api<FeedOut[]>("/api/v1/admin/source-channels"),
      api<ScannerOut[]>("/api/v1/scanners"),
      api<AdminOrderRow[]>("/api/v1/admin/orders"),
    ]);
    setLogin(nextLogin);
    applyFyers(nextFyers);
    setFyersBuy(nextFyersBuy);
    setFyersBuyAppId(nextFyersBuy.fyers_buy_app_id ?? nextFyersBuy.buy_app_id ?? "");
    setFyersBuyMode(nextFyersBuy.mode);
    setBuyBroker(nextFyersBuy.broker ?? (nextFyersBuy.mode === "api" ? "fyers_api" : "fyers_connect"));
    setKitePublisherKey(
      nextFyersBuy.kite_key_from_trading_app ? "" : (nextFyersBuy.kite_publisher_api_key ?? ""),
    );
    setKite(nextKite);
    setClocks(nextClocks);
    setIntradayMinutes(String(nextClocks.intraday_btst_minutes));
    setShortDays(String(nextClocks.short_term_days));
    setLongDays(String(nextClocks.long_term_days));
    setFeeds(nextFeeds);
    setOrders(nextOrders);
    setScanners(catalogue);
    void api<QuantivoDeskOut>("/api/v1/admin/quantivo-desk")
      .then((desk) => {
        setQuantivoDesk(desk);
        setQuantivoError(false);
        // Keep any in-flight Sign in / Repair result note — a late status poll used to wipe it.
      })
      .catch((caught: unknown) => {
        setQuantivoDesk(null);
        setQuantivoError(true);
        setQuantivoNote(
          caught instanceof ApiRequestError
            ? caught.message
            : "Quantivo desk host is not reachable from this phone API yet.",
        );
      });
    setScannerDrafts(Object.fromEntries(catalogue.map((scanner) => [scanner.id, scanner.name])));
    setProviderDrafts(Object.fromEntries(catalogue.map((scanner) => [scanner.id, scanner.provider_name])));
    setDescriptionDrafts(Object.fromEntries(catalogue.map((scanner) => [scanner.id, scanner.description])));
    setDrafts((current) => {
      const next = { ...current };
      for (const feed of nextFeeds) {
        if (!next[feed.channel_id]) {
          next[feed.channel_id] = draftFrom(feed);
        }
      }
      return next;
    });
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
      (async () => {
        try {
          await load();
        } catch (caught) {
          if (!cancelled) {
            setError(caught instanceof ApiRequestError ? caught.message : "The configuration could not be loaded.");
          }
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [load, ready, userId]),
  );

  const stopFyersWait = useCallback(() => {
    fyersWaitingRef.current = false;
    setFyersWaiting(false);
    if (fyersPollRef.current != null) {
      clearInterval(fyersPollRef.current);
      fyersPollRef.current = null;
    }
  }, []);

  async function removeOrder(order: AdminOrderRow) {
    setOrderBusy(true);
    setOrderNote(null);
    setOrderError(false);
    try {
      await api(`/api/v1/admin/orders/${order.id}`, { method: "DELETE" });
      setOrders((current) => current.filter((item) => item.id !== order.id));
      setOrderTarget(null);
      setOrderNote(`Removed the saved ${order.side === "BUY" ? "buy" : "sell"} of ${order.symbol}. The call stays.`);
    } catch (caught) {
      setOrderError(true);
      setOrderNote(caught instanceof ApiRequestError ? caught.message : "The saved order could not be removed.");
    } finally {
      setOrderBusy(false);
    }
  }

  function update(channelId: string, patch: Partial<Draft>) {
    setDrafts((current) => ({ ...current, [channelId]: { ...current[channelId], ...patch } }));
    setFeedback((current) => (current?.channelId === channelId ? null : current));
  }

  async function save(feed: FeedOut) {
    const draft = drafts[feed.channel_id];
    if (!draft) {
      return;
    }
    if (draft.status === "inactive" && feed.status === "active") {
      setWarning({ channelId: feed.channel_id, kind: "stop" });
      return;
    }
    setWarning(null);
    await persist(feed, draft);
  }

  async function persist(feed: FeedOut, draft: Draft) {
    setSaving(feed.channel_id);
    setFeedback(null);
    try {
      const named = draft.displayName.trim();
      if (named && named !== feed.channel_name) {
        await api<FeedOut>(`/api/v1/admin/source-channels/${feed.channel_id}`, {
          method: "PUT",
          body: JSON.stringify({ name: named }),
        });
      }
      const saved = await api<FeedOut>(`/api/v1/admin/source-channels/${feed.channel_id}/feed`, {
        method: "PUT",
        body: JSON.stringify({
          kind: draft.kind,
          status: draft.status,
          options: optionsFor(draft),
        }),
      });
      setFeeds((current) => current.map((row) => (row.channel_id === saved.channel_id ? saved : row)));
      setDrafts((current) => ({
        ...current,
        [saved.channel_id]: {
          ...draftFrom(saved),
          displayName: named || saved.channel_name,
          channelName: draft.channelName,
        },
      }));
      const storedId = String(saved.options.channel_id ?? "");
      const stopped = draft.status === "inactive" && feed.status === "active";
      const text = stopped
        ? `${feed.channel_name} is stopped. The channel and its stored calls stay.`
        : storedId
          ? `Configuration saved. Channel id ${storedId} is stored.`
          : "Configuration saved.";
      setFeedback({ channelId: saved.channel_id, text, error: false });
    } catch (caught) {
      setFeedback({
        channelId: feed.channel_id,
        text: caught instanceof ApiRequestError ? caught.message : "The channel could not be saved.",
        error: true,
      });
    } finally {
      setSaving(null);
    }
  }

  async function remove(feed: FeedOut) {
    setSaving(feed.channel_id);
    setWarning(null);
    setFeedback(null);
    try {
      await api(`/api/v1/admin/source-channels/${feed.channel_id}`, { method: "DELETE" });
      setFeeds((current) => current.filter((row) => row.channel_id !== feed.channel_id));
      setAdded(`${feed.channel_name} is deleted.`);
    } catch (caught) {
      setFeedback({
        channelId: feed.channel_id,
        text: caught instanceof ApiRequestError ? caught.message : "The channel could not be deleted.",
        error: true,
      });
    } finally {
      setSaving(null);
    }
  }

  async function addChannel(scannerId: string) {
    const draft = channelAdds[scannerId] ?? { name: "", segment: "equity" as const };
    const named = draft.name.trim();
    if (!named) {
      setError("Enter a channel name.");
      return;
    }
    setAdding(true);
    setAdded(null);
    setError(null);
    try {
      const created = await api<FeedOut>("/api/v1/admin/source-channels", {
        method: "POST",
        body: JSON.stringify({ name: named, segment: draft.segment, scanner_id: scannerId }),
      });
      setChannelAdds((current) => ({ ...current, [scannerId]: { name: "", segment: draft.segment } }));
      setAdded(`${created.channel_name} added under ${created.scanner_name}. Traders register for it separately.`);
      await load();
    } catch (caught) {
      setError(caught instanceof ApiRequestError ? caught.message : "The channel could not be added.");
    } finally {
      setAdding(false);
    }
  }

  function clockValue(raw: string): number | null {
    if (!/^\d+$/.test(raw.trim())) return null;
    return Number(raw.trim());
  }

  async function saveClocks() {
    const intraday = clockValue(intradayMinutes);
    const shortTerm = clockValue(shortDays);
    const longTerm = clockValue(longDays);
    if (intraday == null || shortTerm == null || longTerm == null) {
      setClockError(true);
      setClockNote("Enter a whole number for each clock.");
      return;
    }
    setClockSaving(true);
    setClockNote(null);
    try {
      const saved = await api<CallClocksOut>("/api/v1/admin/call-clocks", {
        method: "PUT",
        body: JSON.stringify({
          intraday_btst_minutes: intraday,
          short_term_days: shortTerm,
          long_term_days: longTerm,
        }),
      });
      setClocks(saved);
      setIntradayMinutes(String(saved.intraday_btst_minutes));
      setShortDays(String(saved.short_term_days));
      setLongDays(String(saved.long_term_days));
      setClockError(false);
      setClockNote("Saved. The next refresh uses these clocks.");
    } catch (caught) {
      setClockError(true);
      setClockNote(caught instanceof ApiRequestError ? caught.message : "The clocks could not be saved.");
    } finally {
      setClockSaving(false);
    }
  }

  function applyFyers(saved: FyersConfigOut) {
    setFyers(saved);
    setFyersAppId(saved.app_id ?? "");
    setFyersClient(saved.client_id ?? "");
    setFyersSecret("");
    setFyersPin("");
    setFyersTotp("");
  }

  const refreshFyersStatus = useCallback(async () => {
    const status = await api<FyersConfigOut>("/api/v1/admin/fyers");
    setFyers(status);
    setFyersAppId(status.app_id ?? "");
    setFyersClient(status.client_id ?? "");
    setFyersSecret("");
    setFyersPin("");
    setFyersTotp("");
    if (status.connected) {
      stopFyersWait();
      setFyersError(false);
      setFyersNote("Fyers is connected. The access token lasts until 6:30 AM IST.");
    }
    return status;
  }, [stopFyersWait]);

  useEffect(() => {
    const onActive = () => {
      if (!ready || !userId || !fyersWaitingRef.current) {
        return;
      }
      void refreshFyersStatus().catch(() => undefined);
    };
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        onActive();
      }
    });
    return () => {
      sub.remove();
      stopFyersWait();
    };
  }, [ready, refreshFyersStatus, stopFyersWait, userId]);

  async function saveFyers() {
    setFyersSaving(true);
    setFyersNote(null);
    setFyersRemove(false);
    try {
      const saved = await api<FyersConfigOut>("/api/v1/admin/fyers", {
        method: "PUT",
        body: JSON.stringify({
          app_id: fyersAppId.trim(),
          app_secret: fyersSecret.trim(),
          pin: fyersPin.trim(),
          redirect_uri: fyersRedirect,
          client_id: fyersClient.trim(),
          totp_key: fyersTotp.trim(),
        }),
      });
      applyFyers(saved);
      setFyersEdit(false);
      setFyersError(false);
      setFyersNote(
        saved.totp_saved
          ? "Saved. The server signs in after 6:30 AM IST. Restart the API once so this process loads the key."
          : "Saved. Add the Fyers client id and TOTP key, or sign in on Fyers.",
      );
    } catch (caught) {
      setFyersError(true);
      setFyersNote(caught instanceof ApiRequestError ? caught.message : "The Fyers app could not be saved.");
    } finally {
      setFyersSaving(false);
    }
  }

  async function saveKite() {
    setKiteSaving(true);
    setKiteNote(null);
    setKiteRemove(false);
    try {
      const saved = await api<KiteAppOut>("/api/v1/admin/zerodha", {
        method: "PUT",
        body: JSON.stringify({
          api_key: kiteKey.trim(),
          api_secret: kiteSecret.trim(),
          redirect_uri: kiteRedirect,
        }),
      });
      setKite(saved);
      setKiteKey("");
      setKiteSecret("");
      setKiteEdit(false);
      setKiteError(false);
      setKiteNote("Saved. Traders sign in on Zerodha from Broker. The session ends at 6:00 AM IST.");
    } catch (caught) {
      setKiteError(true);
      setKiteNote(caught instanceof ApiRequestError ? caught.message : "The Kite app could not be saved.");
    } finally {
      setKiteSaving(false);
    }
  }

  async function removeKite() {
    setKiteSaving(true);
    setKiteNote(null);
    try {
      setKite(await api<KiteAppOut>("/api/v1/admin/zerodha", { method: "DELETE" }));
      setKiteRemove(false);
      setKiteEdit(false);
      setKiteError(false);
      setKiteNote("Removed. Traders sign in again after a Kite app is saved.");
    } catch (caught) {
      setKiteError(true);
      setKiteNote(caught instanceof ApiRequestError ? caught.message : "The Kite app could not be removed.");
    } finally {
      setKiteSaving(false);
    }
  }

  async function refreshQuantivoDesk() {
    setQuantivoBusy(true);
    setQuantivoNote(null);
    try {
      const desk = await api<QuantivoDeskOut>("/api/v1/admin/quantivo-desk");
      setQuantivoDesk(desk);
      setQuantivoError(!desk.session_active);
      setQuantivoNote(
        desk.session_active
          ? `Status refreshed — session active${desk.access_until ? ` until ${desk.access_until}` : ""}.`
          : desk.last_error || desk.detail || "Status refreshed — session inactive.",
      );
    } catch (caught) {
      setQuantivoError(true);
      setQuantivoNote(
        caught instanceof ApiRequestError ? caught.message : "Quantivo desk status could not be loaded.",
      );
    } finally {
      setQuantivoBusy(false);
    }
  }

  async function signInQuantivoDesk() {
    setQuantivoBusy(true);
    setQuantivoNote(null);
    try {
      const desk = await api<QuantivoDeskOut>("/api/v1/admin/quantivo-desk/sign-in", { method: "POST" });
      setQuantivoDesk(desk);
      if (desk.session_active) {
        setQuantivoError(false);
        const until = desk.access_until ? ` until ${desk.access_until}` : "";
        setQuantivoNote(`Signed in — Quantivo FYERS session is active${until}.`);
      } else {
        setQuantivoError(true);
        setQuantivoNote(
          desk.last_error ||
            desk.detail ||
            "Sign-in finished, but the Quantivo FYERS session is still inactive.",
        );
      }
    } catch (caught) {
      setQuantivoError(true);
      setQuantivoNote(caught instanceof ApiRequestError ? caught.message : "Quantivo sign-in failed.");
    } finally {
      setQuantivoBusy(false);
    }
  }

  async function repairQuantivoDesk() {
    setQuantivoBusy(true);
    setQuantivoNote(null);
    try {
      const desk = await api<QuantivoDeskOut>("/api/v1/admin/quantivo-desk/gap-repair", { method: "POST" });
      setQuantivoDesk(desk);
      setQuantivoError(false);
      setQuantivoNote(
        desk.gap_repair.running
          ? "Nifty 200 5m gap repair started on Quantivo. Refresh in a minute."
          : desk.gap_repair.detail || "Gap repair requested.",
      );
    } catch (caught) {
      setQuantivoError(true);
      setQuantivoNote(caught instanceof ApiRequestError ? caught.message : "Gap repair could not be started.");
    } finally {
      setQuantivoBusy(false);
    }
  }

  async function signInFyers() {
    setFyersSaving(true);
    setFyersNote(null);
    setFyersRemove(false);
    stopFyersWait();
    const returnTo =
      Platform.OS === "web" && typeof window !== "undefined"
        ? `${window.location.origin}/admin`
        : ExpoLinking.createURL("/admin");
    try {
      const started = await api<FyersConnectOut>("/api/v1/admin/fyers/connect", {
        method: "POST",
        body: JSON.stringify({ return_to: returnTo }),
      });
      if (Platform.OS === "web") {
        window.location.assign(started.url);
        return;
      }
      // Fyers login SPA fails inside RN WebView ("We couldn't connect"). Use the
      // system browser / Custom Tabs, then poll like Zerodha Broker sign-in.
      fyersWaitingRef.current = true;
      setFyersWaiting(true);
      setFyersError(false);
      setFyersNote("Complete Fyers sign-in in the browser, then return here.");
      const outcome = await openFyersLogin(started.url, returnTo);
      if (outcome === "dismiss") {
        stopFyersWait();
        setFyersNote("Fyers sign-in was closed before it finished. Tap Sign in again if needed.");
        return;
      }
      const startedAt = Date.now();
      if (fyersPollRef.current != null) {
        clearInterval(fyersPollRef.current);
      }
      fyersPollRef.current = setInterval(() => {
        if (!fyersWaitingRef.current) {
          return;
        }
        if (Date.now() - startedAt > FYERS_WAIT_MS) {
          stopFyersWait();
          setFyersError(true);
          setFyersNote("Fyers did not finish signing in. Close the browser and try again.");
          return;
        }
        void refreshFyersStatus().catch(() => undefined);
      }, FYERS_POLL_MS);
      if (outcome === "success") {
        await refreshFyersStatus();
      }
    } catch (caught) {
      stopFyersWait();
      setFyersError(true);
      setFyersNote(caught instanceof ApiRequestError ? caught.message : "Fyers could not be opened.");
    } finally {
      setFyersSaving(false);
    }
  }

  async function saveFyersBuy() {
    setFyersBuySaving(true);
    setFyersBuyNote(null);
    const derivedMode: "connect" | "api" =
      buyBroker === "fyers_api" || buyBroker === "kite_api" ? "api" : "connect";
    try {
      const saved = await api<FyersBuyConfigOut>("/api/v1/admin/fyers-buy", {
        method: "PUT",
        body: JSON.stringify({
          buy_app_id: fyersBuyAppId.trim(),
          mode: derivedMode,
          broker: buyBroker,
          kite_publisher_api_key: kitePublisherKey.trim(),
        }),
      });
      setFyersBuy(saved);
      setFyersBuyAppId(saved.fyers_buy_app_id ?? saved.buy_app_id ?? "");
      setFyersBuyMode(saved.mode);
      setBuyBroker(saved.broker ?? buyBroker);
      setKitePublisherKey(
        saved.kite_key_from_trading_app ? "" : (saved.kite_publisher_api_key ?? ""),
      );
      setFyersBuyError(false);
      setFyersBuyNote(saved.detail || "Saved.");
    } catch (caught) {
      setFyersBuyError(true);
      setFyersBuyNote(caught instanceof ApiRequestError ? caught.message : "Buy config could not be saved.");
    } finally {
      setFyersBuySaving(false);
    }
  }

  async function disconnectFyers() {
    setFyersSaving(true);
    setFyersNote(null);
    setFyersRemove(false);
    const hadTotp = Boolean(fyers?.totp_saved);
    try {
      applyFyers(await api<FyersConfigOut>("/api/v1/admin/fyers/disconnect", { method: "POST" }));
      setFyersError(false);
      setFyersNote(
        hadTotp
          ? "Disconnected. App stays saved — tap Sign in on Fyers now to test login. TOTP may reconnect on the next quote."
          : "Disconnected. The Fyers app stays saved — tap Sign in on Fyers to connect again.",
      );
    } catch (caught) {
      setFyersError(true);
      setFyersNote(caught instanceof ApiRequestError ? caught.message : "Fyers could not be disconnected.");
    } finally {
      setFyersSaving(false);
    }
  }

  async function removeFyers() {
    setFyersSaving(true);
    setFyersNote(null);
    try {
      applyFyers(await api<FyersConfigOut>("/api/v1/admin/fyers", { method: "DELETE" }));
      setFyersEdit(false);
      setFyersRemove(false);
      setFyersError(false);
      setFyersNote("Removed. Last traded price stays blank until a Fyers app is saved and signed in again.");
    } catch (caught) {
      setFyersError(true);
      setFyersNote(caught instanceof ApiRequestError ? caught.message : "The Fyers app could not be removed.");
    } finally {
      setFyersSaving(false);
    }
  }

  async function saveScanner(scanner: ScannerOut) {
    const named = (scannerDrafts[scanner.id] ?? scanner.name).trim();
    const provider = (providerDrafts[scanner.id] ?? scanner.provider_name).trim();
    const description = (descriptionDrafts[scanner.id] ?? scanner.description).trim();
    if (!named || !provider || !description) {
      setScannerNote({
        id: scanner.id,
        text: "Enter the provider name, the scanner name, and the description.",
        error: true,
      });
      return;
    }
    setSavingScanner(scanner.id);
    setScannerNote(null);
    try {
      const saved = await api<{ id: string; name: string; provider_name: string }>(
        `/api/v1/admin/scanners/${scanner.id}`,
        {
          method: "PUT",
          body: JSON.stringify({ name: named, provider_name: provider, description }),
        },
      );
      setScannerNote({ id: saved.id, text: `${saved.provider_name} · ${saved.name} saved.`, error: false });
      await load();
    } catch (caught) {
      setScannerNote({
        id: scanner.id,
        text: caught instanceof ApiRequestError ? caught.message : "The scanner could not be saved.",
        error: true,
      });
    } finally {
      setSavingScanner(null);
    }
  }

  async function removeScanner(scanner: ScannerOut) {
    setSavingScanner(scanner.id);
    setError(null);
    try {
      await api(`/api/v1/admin/scanners/${scanner.id}`, { method: "DELETE" });
      setRemovingScanner(null);
      setAdded(`${scanner.name} is deleted.`);
      await load();
    } catch (caught) {
      setRemovingScanner(scanner.id);
      setScannerNote({
        id: scanner.id,
        text: caught instanceof ApiRequestError ? caught.message : "The scanner could not be deleted.",
        error: true,
      });
    } finally {
      setSavingScanner(null);
    }
  }

  async function addScanner() {
    setAdding(true);
    setAdded(null);
    setError(null);
    try {
      const created = await api<{ id: string; name: string; provider_name: string }>("/api/v1/admin/scanners", {
        method: "POST",
        body: JSON.stringify({
          provider_name: providerName.trim(),
          name: scannerName.trim(),
          description: scannerDescription.trim(),
        }),
      });
      setProviderName("");
      setScannerName("");
      setScannerDescription("");
      setAdded(`${created.provider_name} · ${created.name} added. Add a channel on its card.`);
      await load();
    } catch (caught) {
      setError(caught instanceof ApiRequestError ? caught.message : "The scanner could not be added.");
    } finally {
      setAdding(false);
    }
  }

  if (!ready || !userId || ((!login || !fyers || !clocks) && !error)) {
    return (
      <AppShell title="Admin" onBack={backToAccount}>
        <ActivityIndicator style={{ marginTop: 24 }} />
      </AppShell>
    );
  }

  return (
    <AppShell title="Admin" onBack={backToAccount}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 28 }}>
        <Text style={ui.lead}>
          A provider can have more than one scanner. Each scanner has its own channels. One Telegram login is shared by every Telegram channel.
        </Text>
        {error ? <ErrorWithSignIn message={error} /> : null}
        <Text style={ui.section}>Global</Text>
        <View style={ui.card}>
          <Text style={ui.rowTitle}>Telegram login</Text>
          <Text style={ui.meta}>{login?.status === "present" ? "Present on this worker" : "Not set on this worker"}</Text>
          <Text style={ui.meta}>{login?.detail}</Text>
        </View>
        <View style={ui.card}>
          <Text style={ui.rowTitle}>How long a call stays actionable</Text>
          <Text style={ui.meta}>
            Intraday and BTST use minutes. Short term and long term use days. At 30 days those two match expiry, so the chip says Expired. A shorter number marks the call Stale sooner. Intraday to 7 days expires 7 days after the post.
          </Text>
          <Text style={[ui.label, { marginTop: 12 }]}>Intraday and BTST, minutes</Text>
          <TextInput
            style={ui.input}
            value={intradayMinutes}
            onChangeText={(value) => {
              setIntradayMinutes(value);
              setClockNote(null);
            }}
            keyboardType="number-pad"
            placeholder="30"
            placeholderTextColor={colors.muted}
          />
          <Text style={ui.label}>Short term, days</Text>
          <TextInput
            style={ui.input}
            value={shortDays}
            onChangeText={(value) => {
              setShortDays(value);
              setClockNote(null);
            }}
            keyboardType="number-pad"
            placeholder="30"
            placeholderTextColor={colors.muted}
          />
          <Text style={ui.label}>Long term, days</Text>
          <TextInput
            style={ui.input}
            value={longDays}
            onChangeText={(value) => {
              setLongDays(value);
              setClockNote(null);
            }}
            keyboardType="number-pad"
            placeholder="30"
            placeholderTextColor={colors.muted}
          />
          <Pressable style={ui.primary} disabled={clockSaving} onPress={() => void saveClocks()}>
            <Text style={ui.primaryText}>{clockSaving ? "Saving…" : "Save clocks"}</Text>
          </Pressable>
          {clockNote ? (
            <Text style={[ui.meta, { color: clockError ? colors.danger : colors.accent, marginTop: 12 }]}>
              {clockNote}
            </Text>
          ) : null}
        </View>
        <View style={ui.card}>
          <Text style={ui.rowTitle}>Quantivo PDL desk</Text>
          <Text style={ui.meta}>
            Warmer FYERS session and missing-bar repair on the Quantivo host. Separate from phone quote login
            below.
          </Text>
          {quantivoDesk ? (
            <>
              <Text
                style={[
                  ui.error,
                  {
                    color: quantivoDesk.session_active ? colors.buy : colors.danger,
                    marginBottom: 6,
                  },
                ]}
              >
                {quantivoDesk.session_active ? "Session active" : "Session inactive"}
                {quantivoDesk.totp_ready ? " · TOTP ready" : " · TOTP not ready"}
                {quantivoDesk.totp_blocked
                  ? ` · TOTP blocked until ${quantivoDesk.totp_blocked_until ?? "later"}`
                  : ""}
              </Text>
              <Text style={ui.meta}>{quantivoDesk.detail}</Text>
              {quantivoDesk.access_until ? (
                <Text style={ui.meta}>Access until {quantivoDesk.access_until}</Text>
              ) : null}
              {quantivoDesk.last_error ? (
                <Text style={[ui.meta, { color: colors.danger }]}>{quantivoDesk.last_error}</Text>
              ) : null}
              <Text style={ui.meta}>
                {quantivoDesk.gap_repair.running
                  ? "Gap repair running…"
                  : quantivoDesk.gap_repair.finished_at
                    ? `Last gap repair: ${quantivoDesk.gap_repair.detail ?? (quantivoDesk.gap_repair.ok ? "ok" : "failed")}`
                    : "Gap repair idle"}
              </Text>
              <Text style={ui.meta}>Host {quantivoDesk.ops_base_url}</Text>
            </>
          ) : (
            <Text style={ui.meta}>
              Not linked yet. Set QUANTIVO_OPS_BASE_URL on the mobile API, or save an active PDL HTTP feed URL.
            </Text>
          )}
          {quantivoNote ? (
            <Text
              style={[
                ui.error,
                {
                  color: quantivoError ? colors.danger : colors.buy,
                  marginTop: 10,
                  marginBottom: 4,
                },
              ]}
            >
              {quantivoNote}
            </Text>
          ) : null}
          <Pressable style={ui.primary} disabled={quantivoBusy} onPress={() => void signInQuantivoDesk()}>
            <Text style={ui.primaryText}>{quantivoBusy ? "Working…" : "Sign in Quantivo FYERS"}</Text>
          </Pressable>
          <Pressable
            style={[ui.ghost, { marginTop: 8 }]}
            disabled={quantivoBusy || !quantivoDesk?.session_active || Boolean(quantivoDesk?.gap_repair.running)}
            onPress={() => void repairQuantivoDesk()}
          >
            <Text style={ui.ghostText}>Repair missing 5m bars (Nifty 200)</Text>
          </Pressable>
          <Pressable style={[ui.ghost, { marginTop: 8 }]} disabled={quantivoBusy} onPress={() => void refreshQuantivoDesk()}>
            <Text style={ui.ghostText}>Refresh Quantivo status</Text>
          </Pressable>
        </View>
        <View style={ui.card}>
          <Text style={ui.rowTitle}>Fyers quotes</Text>
          <Text style={ui.meta}>
            {fyers?.connected ? "Connected" : fyers?.app_saved ? "Sign-in needed" : "Not set"}
          </Text>
          <Text style={ui.meta}>{fyers?.detail}</Text>
          {fyers?.app_saved ? (
            <>
              <Text style={ui.meta}>{fyers.app_id ? `App id ${fyers.app_id}` : "App id saved"}</Text>
              <Text style={ui.meta}>{fyers.client_id ? `Client id ${fyers.client_id}` : "Client id not saved"}</Text>
              <Text style={ui.meta}>{fyers.totp_saved ? "TOTP key saved" : "TOTP key not saved"}</Text>
            </>
          ) : null}
          {fyersRemove ? (
            <Warning
              title="Remove the Fyers app?"
              body="Actionable calls will stop showing last traded price until the Fyers app is saved and signed in again."
              confirmLabel="Remove Fyers app"
              cancelLabel="Keep the Fyers app"
              busy={fyersSaving}
              onCancel={() => setFyersRemove(false)}
              onConfirm={() => void removeFyers()}
            />
          ) : (
            <>
              {!fyers?.app_saved || fyersEdit ? (
                <>
                  <Text style={[ui.label, { marginTop: 12 }]}>Callback URL</Text>
                  <Text selectable style={ui.meta}>{fyersRedirect}</Text>
                  <Text style={ui.meta}>Register this exact URL on the Fyers app before you save.</Text>
                  <Text style={ui.label}>App id</Text>
                  <TextInput
                    style={ui.input}
                    value={fyersAppId}
                    onChangeText={(value) => {
                      setFyersAppId(value);
                      setFyersNote(null);
                    }}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder={fyers?.app_saved ? "Saved app id" : "Fyers app id"}
                    placeholderTextColor={colors.muted}
                  />
                  <Text style={ui.label}>App secret</Text>
                  <TextInput
                    style={ui.input}
                    value={fyersSecret}
                    onChangeText={(value) => {
                      setFyersSecret(value);
                      setFyersNote(null);
                    }}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry
                    placeholder={fyers?.app_saved ? "Saved. Leave blank to keep it." : "Fyers app secret"}
                    placeholderTextColor={colors.muted}
                  />
                  <Text style={ui.label}>Fyers PIN</Text>
                  <TextInput
                    style={ui.input}
                    value={fyersPin}
                    onChangeText={(value) => {
                      setFyersPin(value.replace(/\D/g, "").slice(0, 4));
                      setFyersNote(null);
                    }}
                    keyboardType="number-pad"
                    secureTextEntry
                    placeholder={fyers?.app_saved ? "Saved. Leave blank to keep it." : "4-digit PIN"}
                    placeholderTextColor={colors.muted}
                  />
                  <Text style={ui.meta}>
                    {fyers?.app_saved
                      ? "The secret and PIN stay on the server. Leave a field blank to keep the saved value."
                      : "The PIN stays on the server. It is not your Fyers password."}
                  </Text>
                  <Text style={ui.label}>Fyers client id</Text>
                  <TextInput
                    style={ui.input}
                    value={fyersClient}
                    onChangeText={(value) => {
                      setFyersClient(value.toUpperCase());
                      setFyersNote(null);
                    }}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    placeholder="Client id from the Fyers login page"
                    placeholderTextColor={colors.muted}
                  />
                  <Text style={ui.label}>TOTP key</Text>
                  <TextInput
                    style={ui.input}
                    value={fyersTotp}
                    onChangeText={(value) => {
                      setFyersTotp(value.replace(/\s/g, "").toUpperCase());
                      setFyersNote(null);
                    }}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    secureTextEntry
                    placeholder={
                      fyers?.totp_saved
                        ? "Saved. Leave blank to keep it."
                        : "External TOTP key, not a 6-digit code"
                    }
                    placeholderTextColor={colors.muted}
                  />
                  <Text style={ui.meta}>
                    Save both once. After 6:30 AM IST the server signs in with this key and the PIN.
                  </Text>
                  <Pressable
                    style={ui.primary}
                    disabled={
                      fyersSaving
                      || (!fyers?.app_saved && (
                        fyersAppId.trim().length === 0
                        || fyersSecret.trim().length === 0
                        || fyersPin.length !== 4
                      ))
                      || (Boolean(fyers?.app_saved) && fyersPin.length > 0 && fyersPin.length !== 4)
                      || !(
                        (fyersClient.trim().length === 0 && fyersTotp.trim().length === 0)
                        || (fyersClient.trim().length > 0 && fyersTotp.trim().length > 0)
                        || Boolean(fyers?.totp_saved && fyersTotp.trim().length === 0)
                      )
                    }
                    onPress={() => void saveFyers()}
                  >
                    <Text style={ui.primaryText}>{fyersSaving ? "Saving…" : "Save Fyers app"}</Text>
                  </Pressable>
                </>
              ) : (
                <Pressable style={ui.ghost} disabled={fyersSaving} onPress={() => setFyersEdit(true)}>
                  <Text style={ui.ghostText}>Update the Fyers app</Text>
                </Pressable>
              )}
              {fyers?.app_saved && fyers.connected ? (
                <Pressable style={ui.ghost} disabled={fyersSaving} onPress={() => void disconnectFyers()}>
                  <Text style={ui.ghostText}>Disconnect Fyers</Text>
                </Pressable>
              ) : null}
              {fyers?.app_saved && !fyers.connected ? (
                <Pressable
                  style={ui.primary}
                  disabled={fyersSaving || fyersWaiting}
                  onPress={() => void signInFyers()}
                >
                  <Text style={ui.primaryText}>
                    {fyersSaving ? "Opening…" : fyersWaiting ? "Waiting for Fyers…" : "Sign in on Fyers"}
                  </Text>
                </Pressable>
              ) : null}
              {fyers?.app_saved ? (
                <Pressable style={ui.ghost} disabled={fyersSaving} onPress={() => setFyersRemove(true)}>
                  <Text style={[ui.ghostText, { color: colors.danger }]}>Remove Fyers app</Text>
                </Pressable>
              ) : null}
            </>
          )}
          {fyersNote ? (
            <Text style={[ui.meta, { color: fyersError ? colors.danger : colors.accent, marginTop: 12 }]}>{fyersNote}</Text>
          ) : null}
        </View>
        <View style={ui.card}>
          <Text style={ui.rowTitle}>Buy execution (one active)</Text>
          <Text style={ui.meta}>
            {fyersBuy?.configured
              ? fyersBuy.broker === "kite_publisher"
                ? "Active · Zerodha Kite Publisher"
                : "Active · Fyers Connect"
              : fyersBuy?.broker === "kite_api"
                ? "Inactive · Zerodha API (later)"
                : fyersBuy?.broker === "fyers_api"
                  ? "Inactive · Fyers API (later)"
                  : "Not set"}
          </Text>
          <Text style={ui.meta}>{fyersBuy?.detail}</Text>
          <Text style={[ui.label, { marginTop: 10 }]}>Active Buy option</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
            {(
              [
                { id: "kite_publisher", label: "Zerodha Kite Publisher" },
                { id: "fyers_connect", label: "Fyers Connect" },
                { id: "kite_api", label: "Zerodha API (later)" },
                { id: "fyers_api", label: "Fyers API (later)" },
              ] as { id: BuyBroker; label: string }[]
            ).map((opt) => {
              const selected = buyBroker === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  style={[ui.chip, selected ? ui.chipOn : null]}
                  onPress={() => {
                    setBuyBroker(opt.id);
                    setFyersBuyMode(opt.id === "kite_api" || opt.id === "fyers_api" ? "api" : "connect");
                    setFyersBuyNote(null);
                  }}
                >
                  <Text style={selected ? ui.chipTextOn : ui.chipText}>{opt.label}</Text>
                </Pressable>
              );
            })}
          </View>
          {buyBroker === "kite_publisher" || buyBroker === "kite_api" ? (
            <>
              <Text style={ui.label}>Kite Publisher API key</Text>
              <TextInput
                style={ui.input}
                value={kitePublisherKey}
                onChangeText={(value) => {
                  setKitePublisherKey(value);
                  setFyersBuyNote(null);
                }}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder={
                  kite?.app_saved
                    ? "Leave blank to use Zerodha trading API key below"
                    : "Enter Kite API key"
                }
                placeholderTextColor={colors.muted}
              />
              <Text style={[ui.meta, { marginBottom: 10 }]}>
                Opens Zerodha Kite confirm basket in-app. Quantivo never places the order itself. If blank, uses the Kite API key saved under Zerodha trading below.
              </Text>
            </>
          ) : (
            <>
              <Text style={ui.label}>Fyers Buy App ID</Text>
              <TextInput
                style={ui.input}
                value={fyersBuyAppId}
                onChangeText={(value) => {
                  setFyersBuyAppId(value);
                  setFyersBuyNote(null);
                }}
                autoCapitalize="characters"
                autoCorrect={false}
                placeholder="GXPPOKCTQH-100"
                placeholderTextColor={colors.muted}
              />
              <Text style={[ui.meta, { marginBottom: 10 }]}>
                Public Fyers Connect App ID for scanner Place chips. Separate from quote login above.
              </Text>
            </>
          )}
          <Pressable style={ui.primary} disabled={fyersBuySaving} onPress={() => void saveFyersBuy()}>
            <Text style={ui.primaryText}>{fyersBuySaving ? "Saving…" : "Save Buy config"}</Text>
          </Pressable>
          {fyersBuyNote ? (
            <Text style={[ui.meta, { color: fyersBuyError ? colors.danger : colors.accent, marginTop: 12 }]}>
              {fyersBuyNote}
            </Text>
          ) : null}
        </View>
        <View style={ui.card}>
          <Text style={ui.rowTitle}>Zerodha trading</Text>
          <Text style={ui.meta}>{kite?.app_saved ? "Kite app saved" : "Not set"}</Text>
          <Text style={ui.meta}>{kite?.detail}</Text>
          {kiteRemove ? (
            <Warning
              title="Remove the Kite app?"
              body="Traders will need to sign in on Zerodha again after the app is saved. This build does not send an order."
              confirmLabel="Remove Kite app"
              cancelLabel="Keep the Kite app"
              busy={kiteSaving}
              onCancel={() => setKiteRemove(false)}
              onConfirm={() => void removeKite()}
            />
          ) : (
            <>
              {!kite?.app_saved || kiteEdit ? (
                <>
                  <Text style={[ui.label, { marginTop: 12 }]}>Callback URL</Text>
                  <Text selectable style={ui.meta}>{kiteRedirect}</Text>
                  <Text style={ui.meta}>Register this exact URL on the Kite Connect app before you save.</Text>
                  <Text style={ui.label}>Api key</Text>
                  <TextInput
                    style={ui.input}
                    value={kiteKey}
                    onChangeText={(value) => {
                      setKiteKey(value);
                      setKiteNote(null);
                    }}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder="Kite api key"
                    placeholderTextColor={colors.muted}
                  />
                  <Text style={ui.label}>Api secret</Text>
                  <TextInput
                    style={ui.input}
                    value={kiteSecret}
                    onChangeText={(value) => {
                      setKiteSecret(value);
                      setKiteNote(null);
                    }}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry
                    placeholder="Kite api secret"
                    placeholderTextColor={colors.muted}
                  />
                  <Pressable
                    style={ui.primary}
                    disabled={kiteSaving || kiteKey.trim().length === 0 || kiteSecret.trim().length === 0}
                    onPress={() => void saveKite()}
                  >
                    <Text style={ui.primaryText}>{kiteSaving ? "Saving…" : "Save Kite app"}</Text>
                  </Pressable>
                </>
              ) : (
                <Pressable style={ui.ghost} disabled={kiteSaving} onPress={() => setKiteEdit(true)}>
                  <Text style={ui.ghostText}>Update the Kite app</Text>
                </Pressable>
              )}
              {kite?.app_saved ? (
                <Pressable style={ui.ghost} disabled={kiteSaving} onPress={() => setKiteRemove(true)}>
                  <Text style={[ui.ghostText, { color: colors.danger }]}>Remove Kite app</Text>
                </Pressable>
              ) : null}
            </>
          )}
          {kiteNote ? (
            <Text style={[ui.meta, { color: kiteError ? colors.danger : colors.accent, marginTop: 12 }]}>{kiteNote}</Text>
          ) : null}
        </View>
        <Text style={ui.section}>Saved orders</Text>
        <View style={ui.card}>
          <Text style={ui.meta}>
            These are proposed orders that were not sent to Zerodha. Deleting one removes that saved intent. The call stays.
          </Text>
          {orders.length === 0 ? <Text style={[ui.lead, { marginTop: 12 }]}>No saved orders.</Text> : null}
          {orders.map((order) =>
            orderTarget?.id === order.id ? (
              <Warning
                key={order.id}
                title={`Delete the saved ${order.side === "BUY" ? "buy" : "sell"} of ${order.symbol}?`}
                body={`${order.product} · quantity ${order.quantity} · trigger ${order.trigger_price}. Zerodha was not sent this order. The call stays. This cannot be undone.`}
                confirmLabel={`Delete ${order.symbol}`}
                cancelLabel="Keep this order"
                busy={orderBusy}
                onCancel={() => setOrderTarget(null)}
                onConfirm={() => void removeOrder(order)}
              />
            ) : (
              <View key={order.id} style={{ marginTop: 12 }}>
                <Text style={ui.rowTitle}>
                  {order.symbol} {order.side} · {order.product}
                </Text>
                <Text style={ui.meta}>
                  Quantity {order.quantity} · trigger {order.trigger_price} · stop {order.stop_loss}
                </Text>
                <Text style={ui.meta}>{order.phone_e164} · Proposed</Text>
                <Pressable style={ui.ghost} disabled={orderBusy} onPress={() => setOrderTarget(order)}>
                  <Text style={[ui.ghostText, { color: colors.danger }]}>Delete saved order</Text>
                </Pressable>
              </View>
            ),
          )}
          {orderNote ? (
            <Text style={[ui.meta, { color: orderError ? colors.danger : colors.accent, marginTop: 12 }]}>{orderNote}</Text>
          ) : null}
        </View>
        <Text style={ui.section}>Catalogue</Text>
        <View style={ui.card}>
          <Text style={ui.rowTitle}>Add a scanner</Text>
          <Text style={ui.meta}>The provider is who publishes it. The scanner is what traders open. Channels are added on that scanner's card. A new scanner has no channels and no price.</Text>
          <Text style={[ui.label, { marginTop: 12 }]}>Provider</Text>
          <TextInput
            style={ui.input}
            value={providerName}
            onChangeText={setProviderName}
            placeholder="Provider name"
            placeholderTextColor={colors.muted}
          />
          <Text style={ui.label}>Scanner</Text>
          <TextInput
            style={ui.input}
            value={scannerName}
            onChangeText={setScannerName}
            placeholder="Scanner name"
            placeholderTextColor={colors.muted}
          />
          <Text style={ui.label}>Description</Text>
          <TextInput
            style={[ui.input, { minHeight: 88 }]}
            value={scannerDescription}
            onChangeText={setScannerDescription}
            placeholder="Shown under the scanner name"
            placeholderTextColor={colors.muted}
            multiline
          />
          <Pressable
            style={ui.primary}
            disabled={
              adding ||
              providerName.trim().length === 0 ||
              scannerName.trim().length === 0 ||
              scannerDescription.trim().length === 0
            }
            onPress={addScanner}
          >
            <Text style={ui.primaryText}>{adding ? "Adding…" : "Add scanner"}</Text>
          </Pressable>
        </View>
        {added ? <Text style={[ui.meta, { color: colors.accent, marginTop: 12 }]}>{added}</Text> : null}
        {scanners.map((scanner) => {
          const rows = feeds.filter((feed) => feed.scanner_id === scanner.id);
          const channelAdd = channelAdds[scanner.id] ?? { name: "", segment: "equity" as const };
          return (
          <View key={scanner.id} style={ui.card}>
            <Text style={ui.rowTitle}>{scanner.provider_name} · {scanner.name}</Text>
            <Text style={ui.meta}>The provider is shared by every scanner from that publisher. The scanner name is what traders open.</Text>
            <Text style={[ui.label, { marginTop: 12 }]}>Provider name</Text>
            <TextInput
              style={ui.input}
              value={providerDrafts[scanner.id] ?? scanner.provider_name}
              onChangeText={(value) =>
                setProviderDrafts((current) => ({ ...current, [scanner.id]: value }))
              }
            />
            <Text style={ui.label}>Scanner name</Text>
            <TextInput
              style={ui.input}
              value={scannerDrafts[scanner.id] ?? scanner.name}
              onChangeText={(value) =>
                setScannerDrafts((current) => ({ ...current, [scanner.id]: value }))
              }
            />
            <Text style={ui.label}>Description</Text>
            <TextInput
              style={[ui.input, { minHeight: 88 }]}
              value={descriptionDrafts[scanner.id] ?? scanner.description}
              onChangeText={(value) =>
                setDescriptionDrafts((current) => ({ ...current, [scanner.id]: value }))
              }
              multiline
            />
            {removingScanner === scanner.id ? (
              <Warning
                title={`Delete ${scanner.name}?`}
                body="This removes the scanner and its channels. Stored calls go with those channels. A channel with an order record keeps the scanner. This cannot be undone."
                confirmLabel={`Delete ${scanner.name}`}
                cancelLabel="Keep this scanner"
                busy={savingScanner === scanner.id}
                onCancel={() => setRemovingScanner(null)}
                onConfirm={() => void removeScanner(scanner)}
              />
            ) : (
              <>
                <Pressable
                  style={ui.primary}
                  disabled={savingScanner === scanner.id}
                  onPress={() => saveScanner(scanner)}
                >
                  <Text style={ui.primaryText}>{savingScanner === scanner.id ? "Saving…" : "Save scanner"}</Text>
                </Pressable>
                <Pressable style={ui.ghost} disabled={savingScanner === scanner.id} onPress={() => setRemovingScanner(scanner.id)}>
                  <Text style={[ui.ghostText, { color: colors.danger }]}>Delete scanner</Text>
                </Pressable>
              </>
            )}
            {scannerNote?.id === scanner.id ? (
              <Text style={[ui.meta, { color: scannerNote.error ? colors.danger : colors.accent, marginTop: 12 }]}>
                {scannerNote.text}
              </Text>
            ) : null}
            <Text style={[ui.section, { marginTop: 8 }]}>Channels</Text>
            <Text style={ui.label}>Channel name</Text>
            <TextInput
              style={ui.input}
              value={channelAdd.name}
              onChangeText={(name) =>
                setChannelAdds((current) => ({ ...current, [scanner.id]: { ...channelAdd, name } }))
              }
              placeholder="F&O"
              placeholderTextColor={colors.muted}
            />
            <View style={{ flexDirection: "row", gap: 8, marginBottom: 12 }}>
              <Choice label="Equity" selected={channelAdd.segment === "equity"} onPress={() => setChannelAdds((current) => ({ ...current, [scanner.id]: { ...channelAdd, segment: "equity" } }))} />
              <Choice label="F&O" selected={channelAdd.segment === "fno"} onPress={() => setChannelAdds((current) => ({ ...current, [scanner.id]: { ...channelAdd, segment: "fno" } }))} />
              <Choice label="Commodity" selected={channelAdd.segment === "commodity"} onPress={() => setChannelAdds((current) => ({ ...current, [scanner.id]: { ...channelAdd, segment: "commodity" } }))} />
            </View>
            <Pressable
              style={ui.primary}
              disabled={adding || channelAdd.name.trim().length === 0}
              onPress={() => addChannel(scanner.id)}
            >
              <Text style={ui.primaryText}>{adding ? "Adding…" : "Add channel"}</Text>
            </Pressable>
            {rows.length === 0 ? <Text style={[ui.meta, { marginTop: 12 }]}>No channels yet.</Text> : null}
            {rows.map((feed) => (
          <ChannelCard
            key={feed.channel_id}
            feed={feed}
            draft={drafts[feed.channel_id]}
            saving={saving === feed.channel_id}
            feedback={feedback?.channelId === feed.channel_id ? feedback : null}
            warning={warning?.channelId === feed.channel_id ? warning.kind : null}
            onChange={(patch) => update(feed.channel_id, patch)}
            onSave={() => save(feed)}
            onAskDelete={() => setWarning({ channelId: feed.channel_id, kind: "delete" })}
            onCancelWarning={() => {
              if (warning?.kind === "stop" && warning.channelId === feed.channel_id) {
                update(feed.channel_id, { status: feed.status });
              }
              setWarning(null);
            }}
            onConfirmStop={() => {
              const draft = drafts[feed.channel_id];
              if (!draft) {
                return;
              }
              setWarning(null);
              update(feed.channel_id, { status: "inactive" });
              void persist(feed, { ...draft, status: "inactive" });
            }}
            onConfirmDelete={() => remove(feed)}
          />
              ))}
            </View>
          );
        })}
      </ScrollView>
    </AppShell>
  );
}

function Warning({
  title,
  body,
  confirmLabel,
  cancelLabel = "Keep this channel",
  busy,
  onCancel,
  onConfirm,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel?: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <View style={{ borderWidth: 2, borderColor: colors.danger, borderRadius: 12, padding: 12, marginBottom: 8 }}>
      <Text style={[ui.rowTitle, { color: colors.danger }]}>{title}</Text>
      <Text style={[ui.meta, { color: colors.ink, marginTop: 8 }]}>{body}</Text>
      <Pressable
        style={[ui.primary, { backgroundColor: colors.danger, marginTop: 14 }]}
        disabled={busy}
        onPress={onConfirm}
      >
        <Text style={ui.primaryText}>{busy ? "Working…" : confirmLabel}</Text>
      </Pressable>
      <Pressable style={ui.ghost} disabled={busy} onPress={onCancel}>
        <Text style={ui.ghostText}>{cancelLabel}</Text>
      </Pressable>
    </View>
  );
}

function ChannelCard({
  feed,
  draft,
  saving,
  feedback,
  warning,
  onChange,
  onSave,
  onAskDelete,
  onCancelWarning,
  onConfirmStop,
  onConfirmDelete,
}: {
  feed: FeedOut;
  draft: Draft | undefined;
  saving: boolean;
  feedback: { text: string; error: boolean } | null;
  warning: "stop" | "delete" | null;
  onChange: (patch: Partial<Draft>) => void;
  onSave: () => void;
  onAskDelete: () => void;
  onCancelWarning: () => void;
  onConfirmStop: () => void;
  onConfirmDelete: () => void;
}) {
  if (!draft) {
    return null;
  }
  const telegramAllowed = feed.segment === "equity";
  return (
    <View style={ui.card}>
      <Text style={ui.rowTitle}>
        {feed.channel_name} · {feed.segment}
      </Text>
      <Text style={ui.meta}>
        {feed.scanner_name} · {feed.reader.detail}
      </Text>
      <Text style={[ui.label, { marginTop: 12 }]}>Channel name</Text>
      <TextInput
        style={ui.input}
        value={draft.displayName}
        onChangeText={(displayName) => onChange({ displayName })}
      />
      <Text style={ui.label}>Feed</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
        <Choice label="Sample" selected={draft.kind === "none"} onPress={() => onChange({ kind: "none" })} />
        <Choice
          label="Telegram"
          selected={draft.kind === "telegram"}
          disabled={!telegramAllowed}
          onPress={() => onChange({ kind: "telegram" })}
        />
        <Choice label="HTTP" selected={draft.kind === "http_api"} onPress={() => onChange({ kind: "http_api" })} />
      </View>
      {telegramAllowed ? null : (
        <Text style={ui.meta}>Telegram for this segment waits until its parser exists. Sample and HTTP can be saved.</Text>
      )}
      {draft.kind === "telegram" ? (
        <>
          <ChannelNameField draft={draft} onChange={onChange} />
          <Text style={ui.meta}>Parser equity_calls. Recent posts read per pass</Text>
          <TextInput
            style={ui.input}
            value={draft.pollLimit}
            onChangeText={(pollLimit) => onChange({ pollLimit: pollLimit.replace(/\D/g, "") })}
            keyboardType="number-pad"
          />
        </>
      ) : null}
      {draft.kind === "http_api" ? (
        <>
          <Text style={ui.label}>URL</Text>
          <TextInput
            style={ui.input}
            value={draft.url}
            onChangeText={(url) => onChange({ url })}
            autoCapitalize="none"
            placeholder="https://"
            placeholderTextColor={colors.muted}
          />
          <Text style={ui.label}>Poll seconds</Text>
          <TextInput
            style={ui.input}
            value={draft.pollSeconds}
            onChangeText={(pollSeconds) => onChange({ pollSeconds: pollSeconds.replace(/\D/g, "") })}
            keyboardType="number-pad"
          />
          <Text style={ui.label}>Secret variable name</Text>
          <TextInput
            style={ui.input}
            value={draft.authEnv}
            onChangeText={(authEnv) => onChange({ authEnv })}
            autoCapitalize="characters"
            placeholder="MARKET_FEED_KEY"
            placeholderTextColor={colors.muted}
          />
          <Text style={ui.meta}>The name only. The value stays on the server. Method is GET.</Text>
        </>
      ) : null}
      <Text style={ui.label}>Status</Text>
      <View style={{ flexDirection: "row", gap: 8, marginBottom: 12 }}>
        <Choice label="Active" selected={draft.status === "active"} onPress={() => onChange({ status: "active" })} />
        <Choice label="Inactive" selected={draft.status === "inactive"} onPress={() => onChange({ status: "inactive" })} />
      </View>
      {warning === "stop" ? (
        <Warning
          title={`Stop reading ${feed.channel_name}?`}
          body={`The worker will not store new posts from this channel. The channel stays on the trader list, and ${feed.stored_calls} stored calls stay visible.`}
          confirmLabel="Stop this feed"
          busy={saving}
          onCancel={onCancelWarning}
          onConfirm={onConfirmStop}
        />
      ) : null}
      {warning === "delete" ? (
        <Warning
          title={`Delete ${feed.channel_name}?`}
          body={
            feed.stored_calls > 0
              ? `This removes the channel and ${feed.stored_calls} stored calls. Traders will no longer see it. This cannot be undone.`
              : "This removes the channel. It has no stored calls. Traders will no longer see it. This cannot be undone."
          }
          confirmLabel={`Delete ${feed.channel_name}`}
          busy={saving}
          onCancel={onCancelWarning}
          onConfirm={onConfirmDelete}
        />
      ) : null}
      {warning ? null : (
        <>
          <Pressable style={ui.primary} disabled={saving} onPress={onSave}>
            <Text style={ui.primaryText}>{saving ? "Saving…" : "Save channel"}</Text>
          </Pressable>
          <Pressable style={ui.ghost} disabled={saving} onPress={onAskDelete}>
            <Text style={[ui.ghostText, { color: colors.danger }]}>Delete channel</Text>
          </Pressable>
        </>
      )}
      {feedback ? (
        <Text style={[ui.meta, { color: feedback.error ? colors.danger : colors.accent, marginTop: 12 }]}>
          {feedback.text}
        </Text>
      ) : null}
    </View>
  );
}

function ChannelNameField({
  draft,
  onChange,
}: {
  draft: Draft;
  onChange: (patch: Partial<Draft>) => void;
}) {
  const [looking, setLooking] = useState(false);
  const [matches, setMatches] = useState<ChannelMatch[]>([]);
  const [lookupError, setLookupError] = useState<string | null>(null);

  async function findChannel() {
    setLooking(true);
    setLookupError(null);
    setMatches([]);
    try {
      const result = await api<ChannelLookupOut>("/api/v1/admin/telegram-channels/lookup", {
        method: "POST",
        body: JSON.stringify({ name: draft.channelName }),
      });
      if (result.matches.length === 1) {
        onChange({ channelId: result.matches[0].channel_id, channelName: result.matches[0].title });
        return;
      }
      if (result.matches.length === 0) {
        onChange({ channelId: "" });
        setLookupError("No joined channel has that name.");
        return;
      }
      setMatches(result.matches);
    } catch (caught) {
      setLookupError(caught instanceof ApiRequestError ? caught.message : "The channel could not be found.");
    } finally {
      setLooking(false);
    }
  }

  return (
    <>
      <Text style={ui.label}>Telegram channel</Text>
      <TextInput
        style={ui.input}
        value={draft.channelName}
        onChangeText={(channelName) => onChange({ channelName, channelId: "" })}
        autoCapitalize="words"
        placeholder="Equity Premium SEBI Reg"
        placeholderTextColor={colors.muted}
      />
      <Pressable style={[ui.primary, { marginBottom: 12 }]} disabled={looking} onPress={findChannel}>
        <Text style={ui.primaryText}>{looking ? "Finding…" : "Find channel"}</Text>
      </Pressable>
      {lookupError ? <Text style={ui.error}>{lookupError}</Text> : null}
      {matches.map((match) => (
        <Pressable
          key={match.channel_id}
          style={ui.card}
          onPress={() => {
            onChange({ channelId: match.channel_id, channelName: match.title });
            setMatches([]);
          }}
        >
          <Text style={ui.rowTitle}>{match.title}</Text>
          <Text style={ui.meta}>{match.channel_id}</Text>
        </Pressable>
      ))}
      {draft.channelId ? <Text style={ui.meta}>Channel id {draft.channelId}</Text> : null}
    </>
  );
}

function Choice({
  label,
  selected,
  disabled,
  onPress,
}: {
  label: string;
  selected: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={{
        borderWidth: 2,
        borderColor: selected ? colors.accent : colors.ink,
        backgroundColor: selected ? colors.accent : colors.card,
        borderRadius: 999,
        paddingHorizontal: 14,
        minHeight: 48,
        alignItems: "center",
        justifyContent: "center",
        opacity: disabled ? 0.4 : 1,
      }}
    >
      <Text style={{ color: selected ? colors.accentInk : colors.ink, fontSize: 16, fontWeight: "800" }}>{label}</Text>
    </Pressable>
  );
}
