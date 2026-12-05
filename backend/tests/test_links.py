"""The top-bar light follows Fyers, and a lost adapter names itself."""

from app.modules.quotes.link import broker_link, call_link, price_link


def test_a_fresh_tick_is_live_and_a_closed_market_stays_green():
    live = price_link(
        configured=True,
        connected=True,
        session_open=True,
        socket="up",
        tick_age=2,
        quote_age=10,
        paused=False,
        read_failed=False,
    )
    assert live.state == "live"
    assert live.light == "green"
    assert live.banner is None

    closed = price_link(
        configured=True,
        connected=True,
        session_open=False,
        socket="up",
        tick_age=None,
        quote_age=None,
        paused=False,
        read_failed=False,
    )
    assert closed.state == "last"
    assert closed.light == "green"
    assert closed.banner is None
    assert "market is closed" in closed.detail


def test_a_lost_fyers_stream_or_sign_in_names_the_reason():
    behind = price_link(
        configured=True,
        connected=True,
        session_open=True,
        socket="down",
        tick_age=None,
        quote_age=20,
        paused=False,
        read_failed=False,
    )
    assert behind.state == "delayed"
    assert "live stream is down" in behind.banner

    signed_out = price_link(
        configured=True,
        connected=False,
        session_open=True,
        socket="off",
        tick_age=None,
        quote_age=None,
        paused=False,
        read_failed=True,
    )
    assert signed_out.state == "down"
    assert "signed out" in signed_out.banner

    unread = price_link(
        configured=True,
        connected=True,
        session_open=True,
        socket="up",
        tick_age=None,
        quote_age=None,
        paused=False,
        read_failed=True,
    )
    assert "could not be read" in unread.banner


def test_zerodha_and_calls_stay_quiet_until_that_adapter_drops():
    assert broker_link(status="not_set", known=False).banner is None
    assert broker_link(status="disconnected", known=False).banner is None
    assert "Margin is not live" in broker_link(status="expired", known=True).banner
    assert "signed out" in broker_link(status="disconnected", known=True).banner

    assert call_link(
        http_feeds=0, telegram_feeds=0, telegram_ready=False, pulse_age=None, http_unread=0
    ).banner is None
    waiting = call_link(
        http_feeds=0, telegram_feeds=1, telegram_ready=False, pulse_age=5, http_unread=0
    )
    assert "Telegram is not signed in" in waiting.banner
    stopped = call_link(
        http_feeds=1, telegram_feeds=0, telegram_ready=True, pulse_age=None, http_unread=0
    )
    assert "scanner reader is not running" in stopped.banner
    missed = call_link(
        http_feeds=1,
        telegram_feeds=0,
        telegram_ready=True,
        pulse_age=10,
        http_unread=1,
        http_names=["Q Scanner"],
        failed_names=["Q Scanner"],
    )
    assert missed.banner == "New calls are not coming in. Q Scanner could not be read."
    stopped_named = call_link(
        http_feeds=1,
        telegram_feeds=0,
        telegram_ready=True,
        pulse_age=None,
        http_unread=0,
        http_names=["Q Scanner"],
    )
    assert "Q Scanner is not being read" in stopped_named.banner
    assert call_link(
        http_feeds=1, telegram_feeds=0, telegram_ready=True, pulse_age=10, http_unread=0
    ).banner is None
    desk = call_link(
        http_feeds=1,
        telegram_feeds=0,
        telegram_ready=True,
        pulse_age=10,
        http_unread=0,
        desk_warning="FYERS TOTP sign-in blocked until 10:30 IST",
    )
    assert desk.light == "amber"
    assert "TOTP sign-in blocked" in (desk.banner or "")
    coverage = call_link(
        http_feeds=1,
        telegram_feeds=0,
        telegram_ready=True,
        pulse_age=10,
        http_unread=0,
        desk_warning=(
            "Live 5m bars ready for 1/102 names — background warmer running. "
            "Signals appear as bars load."
        ),
    )
    assert coverage.banner is None
    assert coverage.light == "green"
