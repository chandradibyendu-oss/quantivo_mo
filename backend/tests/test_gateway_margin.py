"""Account margin is the amount the egress returns. The token is not stored there."""

import json
from types import SimpleNamespace

from app.modules.brokers.gateway_margin import account_equity_margin

_TOKEN = "a" * 20


def _settings():
    return SimpleNamespace(
        broker_gateway_host="139.84.177.175",
        broker_gateway_user="root",
        broker_gateway_key=r"C:\keys\vultr",
        kite_api_key="kitekey12345678",
    )


def test_the_account_sentence_uses_the_egress_amount(monkeypatch):
    monkeypatch.setattr(
        "app.modules.brokers.gateway_margin.read_access_token",
        lambda user_id, secret_root=None: _TOKEN,
    )
    monkeypatch.setattr("app.modules.brokers.gateway_margin.get_settings", _settings)
    seen = {}

    def runner(payload: bytes) -> bytes:
        seen["payload"] = payload
        return b'{"equity_net":"15000.50"}'

    text, note = account_equity_margin("user", runner=runner)
    assert text == "Equity margin available ₹15,000.50"
    assert note is None
    assert json.loads(seen["payload"])["access_token"] == _TOKEN


def test_a_failed_egress_read_sends_no_amount(monkeypatch):
    monkeypatch.setattr(
        "app.modules.brokers.gateway_margin.read_access_token",
        lambda user_id, secret_root=None: _TOKEN,
    )
    monkeypatch.setattr("app.modules.brokers.gateway_margin.get_settings", _settings)

    def runner(_payload: bytes) -> bytes:
        raise OSError("unread")

    text, note = account_equity_margin("user", runner=runner)
    assert text is None
    assert note == "Zerodha margin could not be read from the egress. No order was sent."
    assert _TOKEN not in note


def test_a_missing_egress_does_not_call_zerodha(monkeypatch):
    monkeypatch.setattr(
        "app.modules.brokers.gateway_margin.get_settings",
        lambda: SimpleNamespace(broker_gateway_host="", broker_gateway_key="", kite_api_key=""),
    )
    monkeypatch.setattr(
        "app.modules.brokers.gateway_margin.gateway_configured",
        lambda: False,
    )

    def runner(_payload: bytes) -> bytes:
        raise AssertionError("egress was called")

    text, note = account_equity_margin("user", runner=runner)
    assert text is None
    assert note == "The Vultr egress is not configured. Zerodha margin was not read."


def test_loopback_egress_does_not_need_an_ssh_key(monkeypatch):
    monkeypatch.setattr(
        "app.modules.brokers.gateway_margin.get_settings",
        lambda: SimpleNamespace(
            broker_gateway_host="127.0.0.1",
            broker_gateway_key="",
            kite_api_key="kitekey12345678",
        ),
    )
    monkeypatch.setattr(
        "app.modules.brokers.gateway_transport.get_settings",
        lambda: SimpleNamespace(
            broker_gateway_host="127.0.0.1",
            broker_gateway_key="",
            broker_gateway_user="root",
        ),
    )
    monkeypatch.setattr(
        "app.modules.brokers.gateway_margin.read_access_token",
        lambda user_id, secret_root=None: _TOKEN,
    )

    def runner(payload: bytes) -> bytes:
        assert json.loads(payload)["access_token"] == _TOKEN
        return b'{"equity_net":"100.00"}'

    text, note = account_equity_margin("user", runner=runner)
    assert text == "Equity margin available ₹100.00"
    assert note is None
