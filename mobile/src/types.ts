export type ApiError = {
  error: {
    code: string;
    message: string;
    fields?: { field?: string; message?: string }[];
  };
};

export type TokenOut = {
  access_token: string;
  refresh_token: string;
  expires_in_seconds: number;
  user_id: string;
};

export type OtpRequestOut = {
  challenge_id: string;
  expires_in_seconds: number;
  delivery: "dev_mock";
  dev_otp: string | null;
};

export type ScannerOut = {
  id: string;
  provider_name: string;
  monogram: string;
  name: string;
  description: string;
  price_inr: string | null;
  billing_frequency: string | null;
  entitlement_status: "none" | "active";
};

export type TargetOut = {
  label: string;
  price: string;
  risk_reward: string | null;
};

export type SignalCard = {
  id: string;
  symbol: string;
  exchange: string;
  side: string;
  product_hint: "MIS" | "CNC";
  channel_default_product?: "MIS" | "CNC" | null;
  source_channel_id?: string | null;
  status: string;
  warning: string | null;
  executable: boolean;
  guide:
    | "waiting"
    | "window_over"
    | "checking"
    | "caution"
    | "not_valid"
    | "entry"
    | "t1_trail"
    | "t2_trail"
    | "trail"
    | "final"
    | "stop"
    | "stale"
    | "expired"
    | "no_symbol";
  guide_label: string;
  guide_hint: string;
  published_at: string;
  provider_name: string;
  scanner_name: string;
  segment: string;
  channel_name: string;
  horizon_raw: string;
  lot_size: number;
  provider_values: {
    source: "provider";
    trigger_price: string;
    stop_loss: string | null;
    targets: TargetOut[];
    note: string | null;
  };
  quantivo_values: {
    source: "quantivo";
    suggested_quantity: number | null;
    per_share_risk: string | null;
    formula: string;
    funds_check: string;
    unavailable_reason: string | null;
    max_risk_inr: string;
    quantity_basis?: "risk" | "amount";
    trade_amount_inr?: string | null;
  };
  suggested_quantity: number | null;
  last_price?: string | null;
  change_percent?: string | null;
  quote_label?: "LTP" | "Last LTP";
  quote_state?: "ready" | "missing" | "unconfigured" | "unavailable";
  cap?: "large" | "mid" | "small" | "micro" | "penny" | null;
  cap_label?: string | null;
  cap_hint?: string | null;
  stars?: number | null;
  star_hint?: string | null;
  hit_rate?: number | null;
  sweep_time?: string | null;
  from_entry_percent?: string | null;
  target_gain_percent?: string | null;
  earlier_hit_label?: string | null;
};

export type ChartCandle = {
  time: string;
  open: string;
  high: string;
  low: string;
  close: string;
};

export type SignalChart = {
  symbol: string;
  side: string;
  interval: "1m" | "5m";
  session_date: string;
  quote_label: "LTP" | "Last LTP";
  last_price: string | null;
  change_percent?: string | null;
  quote_state: "ready" | "checking" | "missing" | "unconfigured" | "unavailable";
  trigger_price: string;
  stop_loss: string | null;
  targets: { label: string; price: string }[];
  candles: ChartCandle[];
};

export type SignalDetail = SignalCard & {
  broker: {
    status: string;
    order_placement: "disabled";
    message: string;
  };
};

export type OrderPreview = {
  ok: boolean;
  quantity: number | null;
  reason: string | null;
  side: "BUY" | "SELL";
  product: "MIS" | "CNC";
  order_type?: "MARKET" | "LIMIT";
  market_protection_percent?: number | null;
  cash_session_open?: boolean;
  session_message?: string | null;
  trigger_price: string;
  stop_loss: string;
  targets: TargetOut[];
  margin_required?: string | null;
  margin_available?: string | null;
  margin_reason?: string | null;
};

export type AdminOrderRow = {
  id: string;
  signal_id: string;
  symbol: string;
  side: "BUY" | "SELL";
  product: "MIS" | "CNC";
  quantity: number;
  trigger_price: string;
  stop_loss: string;
  status: "proposed";
  phone_e164: string;
  saved_at: string;
};

export type OrderBookRow = {
  id: string;
  signal_id: string;
  symbol: string;
  exchange: string;
  status: string;
  side: "BUY" | "SELL";
  product: "MIS" | "CNC";
  order_type: "MARKET" | "LIMIT";
  market_protection_percent: number | null;
  broker_tag: string;
  broker_order_id?: string | null;
  quantity: number;
  filled_quantity?: number;
  average_fill_price?: string | null;
  trigger_price: string;
  stop_loss: string;
  targets: TargetOut[];
  sent_to_broker: boolean;
  protection: "not_active" | "active";
  saved_at: string;
  message: string;
};

export type OrderIntent = {
  id: string;
  signal_id: string;
  status: "proposed";
  side: "BUY" | "SELL";
  product: "MIS" | "CNC";
  order_type: "MARKET" | "LIMIT";
  market_protection_percent: number | null;
  broker_tag: string;
  quantity: number;
  trigger_price: string;
  stop_loss: string;
  targets: TargetOut[];
  sent_to_broker: false;
  protection: "not_active";
  message: string;
};

export type MeOut = {
  id: string;
  phone_e164: string;
  display_name: string | null;
  status: string;
  roles: string[];
};

export type FeedKind = "none" | "telegram" | "http_api";

export type FeedOut = {
  channel_id: string;
  scanner_id: string;
  scanner_name: string;
  channel_code: string;
  channel_name: string;
  segment: string;
  kind: FeedKind;
  status: "active" | "inactive";
  options: Record<string, string | number>;
  stored_calls: number;
  reader: {
    state: "sample" | "login_not_configured" | "login_present" | "saved";
    detail: string;
  };
};

export type TelegramLoginOut = {
  status: "present" | "missing";
  detail: string;
};

export type FyersConfigOut = {
  configured: boolean;
  app_saved: boolean;
  connected: boolean;
  app_id: string;
  client_id: string;
  totp_saved?: boolean;
  refresh_until: string | null;
  detail: string;
};

export type BuyBroker = "fyers_connect" | "kite_publisher" | "fyers_api" | "kite_api";

export type FyersBuyConfigOut = {
  buy_app_id: string;
  mode: "connect" | "api";
  configured: boolean;
  detail: string;
  broker?: BuyBroker;
  fyers_buy_app_id?: string;
  kite_publisher_api_key?: string;
  kite_key_from_trading_app?: boolean;
};

export type QuantivoDeskOut = {
  ops_base_url: string;
  session_active: boolean;
  totp_ready: boolean;
  totp_blocked: boolean;
  totp_blocked_until: string | null;
  access_until: string | null;
  detail: string;
  last_error: string | null;
  gap_repair: {
    running: boolean;
    started_at: string | null;
    finished_at: string | null;
    ok: boolean | null;
    detail: string | null;
    success_count: number | null;
    failed_count: number | null;
    already_present_count: number | null;
  };
};

export type FyersConnectOut = {
  url: string;
};

export type KiteAppOut = {
  app_saved: boolean;
  detail: string;
};

export type KiteAccountOut = {
  app_saved: boolean;
  status: "not_set" | "disconnected" | "connected" | "expired";
  client_id: string | null;
  detail: string;
  equity_margin: string | null;
  margin_detail: string | null;
};

export type KiteConnectOut = {
  url: string;
};

export type CallClocksOut = {
  intraday_btst_minutes: number;
  short_term_days: number;
  long_term_days: number;
};

export type ChannelMatch = {
  channel_id: string;
  title: string;
};

export type ChannelLookupOut = {
  matches: ChannelMatch[];
};

export type TraderChannel = {
  id: string;
  scanner_id: string;
  name: string;
  segment: string;
  registered: boolean;
  default_product?: "MIS" | "CNC" | null;
};

export type SignalListOut = {
  entitled: boolean;
  scanner_name: string | null;
  provider_name: string | null;
  feed_mode: "mock" | "telegram" | "telegram_pending" | "http_api";
  hidden_non_actionable: number;
  omitted_channels?: string[];
  registration_required?: boolean;
  selected_channel_name?: string | null;
  quote_feed?: "fyers" | "unconfigured" | "unavailable";
  /** Quantivo PDL live warning (FYERS TOTP / warmer) via the feed worker pulse. */
  desk_warning?: string | null;
  signals: SignalCard[];
};

export type LinkLine = {
  code: string;
  name: string;
  state: "live" | "last" | "delayed" | "down" | "quiet";
  light: "green" | "amber" | "red";
  word: string;
  banner: string | null;
  detail: string;
};

export type WatchPin = {
  symbol: string;
  exchange: string;
};

export type WatchItem = {
  symbol: string;
  exchange: string;
  pinned: boolean;
  saved_today: boolean;
  saved_side: string | null;
  scanners: string[];
  call: SignalCard | null;
};

export type WatchListOut = {
  items: WatchItem[];
};

export type LinksOut = {
  light: "green" | "amber" | "red";
  word: string;
  links: LinkLine[];
};
