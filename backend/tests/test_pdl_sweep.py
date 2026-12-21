"""PDL Sweep rows become calls. Intraday lasts until the cash close."""

from datetime import datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace
from zoneinfo import ZoneInfo

from app.modules.feeds.models import SourceFeed
from app.modules.feeds.pdl_sweep import (
    calls_from_payload,
    desk_facts,
    desk_stars,
    desk_warning,
    move_from_entry,
    outcome_guide,
    poll_http_feeds,
    visible_note,
)
from app.modules.feeds.service import scanner_feed_mode
from app.modules.scanners.models import Scanner, SourceChannel
from app.modules.signals.models import Signal
from app.modules.signals.status import derived_status
from sqlalchemy import select

IST = ZoneInfo("Asia/Kolkata")


def _channel(db) -> SourceChannel:
    scanner = db.scalar(select(Scanner).where(Scanner.code == "pdl-sweep"))
    channel = db.scalar(
        select(SourceChannel).where(
            SourceChannel.scanner_id == scanner.id,
            SourceChannel.segment == "equity",
        )
    )
    feed = db.scalar(select(SourceFeed).where(SourceFeed.source_channel_id == channel.id))
    feed.kind = "http_api"
    feed.status = "active"
    feed.options = {
        "url": "http://127.0.0.1:8000/api/watchlist/pdl-sweep/live",
        "method": "GET",
        "poll_seconds": 60,
    }
    db.flush()
    return channel


def _payload() -> dict:
    return {
        "session_date": "2026-10-27",
        "today": [
            {
                "symbol": "BERGEPAINT",
                "signal": "LONG",
                "trade_date": "2026-10-27",
                "signal_time": "09:20",
                "entry": "465.45",
                "stop": "428.214",
                "target": "467.8231",
                "target_15": "466.90",
                "company_name": "Berger Paints India Limited",
                "stars": 4,
                "hit_rate": "91.2",
                "history_hits": 115,
                "history_trades": 126,
            },
            {
                "symbol": "TCS",
                "signal": "SHORT",
                "horizon": "Short term",
                "trade_date": "2026-10-27",
                "signal_time": "10:05",
                "entry": "3000",
                "stop": "3100",
                "target": "2800",
            },
        ],
        "history": [
            {
                "symbol": "OLDNAME",
                "signal": "LONG",
                "trade_date": "2026-10-23",
                "signal_time": "09:20",
                "entry": "100",
                "stop": "90",
                "target": "110",
                "target_hit_date": "2026-10-23",
                "target_hit_time": "15:00",
            }
        ],
    }


def test_a_pdl_scanner_is_not_described_as_telegram(db):
    channel = _channel(db)
    assert scanner_feed_mode(db, channel.scanner_id) == "http_api"


def test_from_entry_follows_the_price_on_the_row():
    assert move_from_entry(Decimal("7199"), Decimal("7213")) == "+0.19"
    assert move_from_entry(Decimal("7199"), Decimal("7178")) == "-0.29"


def test_desk_target_hit_is_a_closed_mark_not_buy():
    """1.75R and 1.5R desk hits both map to Final so Buy turns off (CLOSED_MARKS)."""
    from app.modules.progress.marks import CLOSED_MARKS

    now = datetime(2026, 12, 4, 12, 0, tzinfo=IST)
    board = outcome_guide("Tata Steel\ntarget_hit=2026-12-04 10:15", "open", now=now)
    assert board is not None
    assert board[0] == "final"
    assert board[0] in CLOSED_MARKS
    assert board[1] == "Final 10:15"
    early = outcome_guide(
        "IndusInd\ntarget_15_hit=2026-12-04 10:45\ntarget_gain=+0.64",
        "open",
        now=now,
    )
    assert early is not None
    assert early[0] == "final"
    assert early[0] in CLOSED_MARKS
    assert early[1] == "T1 done 10:45"
    # Prefer board 1.75R when both are present.
    both = outcome_guide(
        "ICICI\ntarget_hit=2026-12-04 10:10\ntarget_15_hit=2026-12-04 10:05",
        "open",
        now=now,
    )
    assert both is not None
    assert both[1] == "Final 10:10"


def test_remember_desk_warning_from_live_payload():
    from app.modules.feeds import pdl_sweep as mod
    from app.modules.feeds.pdl_sweep import pdl_feed_warning

    mod._remember_desk_warning(
        {"warning": "FYERS TOTP sign-in blocked until 10:30 IST — warmer cannot refresh."}
    )
    assert desk_warning() is not None
    assert "TOTP sign-in blocked" in desk_warning()
    mod._remember_desk_warning({"fyers_session_active": True, "warning": None})
    assert desk_warning() is None
    assert pdl_feed_warning() is None
    # TOTP renew blocked while session is still active is not a desk outage.
    mod._remember_desk_warning(
        {
            "fyers_totp_blocked": True,
            "fyers_totp_blocked_until": "10:30 IST",
            "fyers_session_active": True,
            "warning": None,
        }
    )
    assert desk_warning() is None
    mod._remember_desk_warning(
        {
            "fyers_totp_blocked": True,
            "fyers_totp_blocked_until": "10:30 IST",
            "fyers_session_active": False,
            "warning": None,
        }
    )
    assert "TOTP sign-in blocked until 10:30 IST" in (desk_warning() or "")
    assert "no valid session" in (desk_warning() or "")
    mod._remember_desk_warning(
        {
            "fyers_session_active": True,
            "warning": (
                "Live 5m bars ready for 1/102 names — background warmer running. "
                "Signals appear as bars load."
            ),
        }
    )
    assert desk_warning() is None
    assert "1/102" in (pdl_feed_warning() or "")
    mod._remember_desk_warning(
        {
            "fyers_session_active": True,
            "warning": (
                "PDL warmer paused briefly after a FYERS rate limit — tape catch-up is delayed."
            ),
        }
    )
    assert desk_warning() is None
    assert "warmer paused" in (pdl_feed_warning() or "").lower()
    mod._remember_desk_warning(
        {
            "fyers_session_active": True,
            "warning": (
                "PDL seed/gap-fill warmer paused briefly after a FYERS rate limit — "
                "live WS 5m bars continue; only missing books may lag."
            ),
        }
    )
    assert desk_warning() is None
    assert "seed/gap-fill" in (pdl_feed_warning() or "")
    mod._remember_desk_warning(
        {
            "warning": (
                "FYERS session inactive — PDL warmer cannot fetch bars (session inactive). "
                "Check Admin → FYERS (TOTP / Sign in now). "
                "Live 5m bars ready for 0/102 names — background warmer running. "
                "Signals appear as bars load."
            )
        }
    )
    assert desk_warning() is not None
    assert "FYERS session inactive" in (desk_warning() or "")
    assert "1/102" not in (desk_warning() or "")
    assert "0/102" not in (desk_warning() or "")


def test_desk_row_keeps_the_sweep_the_move_and_the_earlier_hit(db):
    channel = _channel(db)
    drafts = calls_from_payload(
        {
            "today": [
                {
                    "symbol": "BANKBARODA",
                    "signal": "LONG",
                    "trade_date": "2026-10-28",
                    "signal_time": "09:30",
                    "sweep_time": "09:30",
                    "entry": 231.48,
                    "stop": 212.9616,
                    "target": 232.9419,
                    "target_15": 232.50,
                    "company_name": "Bank of Baroda",
                    "stars": 4,
                    "hit_rate": 92,
                    "history_hits": 23,
                    "history_trades": 25,
                    "change_from_entry_pct": 3.076,
                    "target_gain_pct": 0.632,
                    "target_hit_date": "2026-10-28",
                    "target_hit_time": "13:00",
                    "target_15_hit_date": "2026-10-28",
                    "target_15_hit_time": "12:55",
                }
            ]
        },
        channel=channel,
    )
    assert drafts[0].targets == (("T1", Decimal("232.5000")), ("T2", Decimal("232.9419")))
    note = drafts[0].provider_note or ""
    assert "from_entry=+3.08" in note
    assert "target_gain=+0.63" in note
    assert "sweep=09:30" in note
    assert "target_15_hit=2026-10-28 12:55" in note
    assert visible_note(note) == "Bank of Baroda"
    facts = desk_facts(note, now=datetime(2026, 11, 2, 12, tzinfo=IST))
    assert facts.hit_rate == 92
    assert facts.sweep_time == "09:30"
    assert facts.from_entry_percent == "+3.08"
    assert facts.target_gain_percent == "+0.63"
    assert facts.earlier_hit_label == "1.5R 28 Oct 12:55"


def test_a_former_desk_ticker_is_stored_as_the_current_listing(monkeypatch):
    """ZOMATO must become ETERNAL at ingest so LTP and Buy work without waiting for rematch."""
    from app.modules.feeds.equity_directory import EquityDirectory, EquityRecord

    channel = SimpleNamespace(segment="equity", code="pdl-sweep")
    monkeypatch.setattr(
        "app.modules.feeds.pdl_sweep.get_equity_directory",
        lambda: EquityDirectory([EquityRecord("ETERNAL", "ETERNAL LIMITED", "EQ")]),
    )
    drafts = calls_from_payload(
        {
            "today": [
                {
                    "symbol": "ZOMATO",
                    "signal": "LONG",
                    "trade_date": "2026-12-17",
                    "signal_time": "09:25",
                    "entry": "100",
                    "stop": "90",
                    "target": "110",
                    "company_name": "Zomato Limited",
                }
            ]
        },
        channel=channel,
    )
    assert len(drafts) == 1
    assert drafts[0].symbol == "ETERNAL"
    assert drafts[0].match_status == "matched"
    assert drafts[0].external_ref == "pdl:ZOMATO:2026-12-17:09:25"
    assert visible_note(drafts[0].provider_note) == "Zomato Limited"


def test_a_current_listing_keeps_the_historical_pdl_call(db, monkeypatch):
    """A later ETERNAL post must revise the stored ZOMATO history row, not add a second call."""
    from app.modules.feeds.equity_directory import EquityDirectory, EquityRecord

    channel = _channel(db)
    monkeypatch.setattr(
        "app.modules.feeds.pdl_sweep.get_equity_directory",
        lambda: EquityDirectory([EquityRecord("ETERNAL", "ETERNAL LIMITED", "EQ")]),
    )
    first = {
        "today": [],
        "history": [
            {
                "symbol": "ZOMATO",
                "signal": "LONG",
                "trade_date": "2026-12-17",
                "signal_time": "09:25",
                "entry": "406",
                "stop": "373.52",
                "target": "410.55",
                "company_name": "Zomato Limited",
            }
        ],
    }
    later = {
        "today": [],
        "history": [
            {
                "symbol": "ETERNAL",
                "signal": "LONG",
                "trade_date": "2026-12-17",
                "signal_time": "09:25",
                "entry": "406",
                "stop": "373.52",
                "target": "410.55",
                "company_name": "Eternal Ltd.",
            }
        ],
    }
    now = datetime(2026, 12, 18, 10, 0, tzinfo=IST)
    created = poll_http_feeds(db, lambda _url, _headers: first, now=now, last_polled={})
    assert created.created == 1
    again = poll_http_feeds(
        db,
        lambda _url, _headers: later,
        now=now + timedelta(seconds=60),
        last_polled={},
    )
    assert again.created == 0
    rows = list(db.scalars(select(Signal).where(Signal.source_channel_id == channel.id)))
    assert len(rows) == 1
    kept_id = rows[0].id
    assert rows[0].external_ref == "pdl:ZOMATO:2026-12-17:09:25"
    assert rows[0].symbol == "ETERNAL"
    assert rows[0].trigger_price == Decimal("406.0000")

    from app.modules.signals.service import ingest

    ingest(
        db,
        scanner_id=channel.scanner_id,
        draft=calls_from_payload(later, channel=channel)[0],
        correlation_id="dup",
    )
    db.flush()
    assert len(list(db.scalars(select(Signal).where(Signal.source_channel_id == channel.id)))) == 2
    cleaned = poll_http_feeds(
        db,
        lambda _url, _headers: later,
        now=now + timedelta(seconds=120),
        last_polled={},
    )
    assert cleaned.created == 0
    rows = list(db.scalars(select(Signal).where(Signal.source_channel_id == channel.id)))
    assert len(rows) == 1
    assert rows[0].id == kept_id
    assert rows[0].external_ref == "pdl:ZOMATO:2026-12-17:09:25"
    assert rows[0].symbol == "ETERNAL"


def test_intraday_lasts_until_the_cash_close_and_a_sent_horizon_is_kept(db):
    channel = _channel(db)
    drafts = calls_from_payload(_payload(), channel=channel)
    assert [draft.symbol for draft in drafts] == ["BERGEPAINT", "TCS", "OLDNAME"]
    paint, tcs, old = drafts
    assert paint.horizon_raw == "Intraday"
    assert paint.side == "BUY"
    assert paint.timeframe == "INTRADAY"
    assert paint.product_hint == "MIS"
    assert paint.external_ref == "pdl:BERGEPAINT:2026-10-27:09:20"
    assert paint.targets == (("T1", Decimal("466.9000")), ("T2", Decimal("467.8231")))
    assert tcs.targets == (("T1", Decimal("2800.0000")),)
    assert old.targets == (("T1", Decimal("110.0000")),)
    published = datetime(2026, 10, 27, 9, 20, tzinfo=IST)
    assert paint.published_at == published
    assert paint.expires_at == datetime(2026, 10, 27, 15, 30, tzinfo=IST)
    assert derived_status(paint, published + timedelta(minutes=31)) == "active"
    assert derived_status(paint, datetime(2026, 10, 27, 15, 30, tzinfo=IST)) == "active"
    assert derived_status(paint, datetime(2026, 10, 28, 0, 0, tzinfo=IST)) == "expired"
    assert old.expires_at == datetime(2026, 10, 23, 15, 30, tzinfo=IST)
    assert derived_status(old, published) == "expired"
    assert visible_note(old.provider_note) is None
    assert visible_note(paint.provider_note) == "Berger Paints India Limited"
    assert desk_stars(paint.provider_note) == (
        4,
        "115 of 126 reached the target within 7 days. 91% 7-day target touch rate.",
    )
    assert desk_stars(tcs.provider_note) is None
    assert outcome_guide(old.provider_note, "window_over") == (
        "final",
        "Final 15:00",
        "The last target was touched in this minute. That is the exit.",
    )
    assert outcome_guide(old.provider_note, "expired", now=published) == (
        "final",
        "Final 23 Oct 15:00",
        "The last target was touched in this minute. That is the exit.",
    )
    assert outcome_guide(paint.provider_note, "expired") is None

    assert tcs.horizon_raw == "Short term"
    assert tcs.side == "SELL"
    assert tcs.timeframe == "POSITIONAL"
    assert tcs.expires_at == datetime(2026, 10, 27, 10, 5, tzinfo=IST) + timedelta(days=30)

    mani = SimpleNamespace(
        match_status="matched",
        horizon_raw="Intraday",
        timeframe="INTRADAY",
        published_at=published,
        expires_at=published + timedelta(hours=8),
    )
    assert derived_status(mani, published + timedelta(minutes=31)) == "stale"


def test_the_worker_stores_today_and_history(db):
    channel = _channel(db)
    seen = {}

    def fetch(url, headers):
        seen["url"] = url
        seen["headers"] = headers
        return _payload()

    now = datetime(2026, 10, 27, 10, 0, tzinfo=IST)
    report = poll_http_feeds(db, fetch, now=now, last_polled={})
    assert report.created == 3
    assert seen["url"].endswith("/api/watchlist/pdl-sweep/live")
    assert seen["headers"] == {}
    assert desk_warning() is None
    symbols = set(db.scalars(select(Signal.symbol).where(Signal.source_channel_id == channel.id)))
    assert symbols == {"BERGEPAINT", "TCS", "OLDNAME"}


def test_worker_keeps_desk_warning_from_pdl_live(db):
    _channel(db)

    def fetch(_url, _headers):
        body = _payload()
        body["today"] = []
        body["history"] = []
        body["warning"] = "FYERS TOTP sign-in blocked until 10:30 IST — warmer cannot refresh."
        body["fyers_totp_blocked"] = True
        return body

    now = datetime(2026, 10, 27, 10, 0, tzinfo=IST)
    poll_http_feeds(db, fetch, now=now, last_polled={})
    assert desk_warning() is not None
    assert "TOTP sign-in blocked" in desk_warning()

    held = {channel_feed_id(db): now}
    again = poll_http_feeds(db, fetch, now=now + timedelta(seconds=30), last_polled=held)
    assert again.created == 0
    assert again.unchanged == 0

    later = poll_http_feeds(db, fetch, now=now + timedelta(seconds=60), last_polled={})
    assert later.created == 0
    assert later.unchanged == 0
    assert later.revised == 0


def channel_feed_id(db):
    feed = db.scalar(select(SourceFeed).where(SourceFeed.kind == "http_api"))
    return feed.id
