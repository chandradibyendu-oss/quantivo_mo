from decimal import Decimal
from uuid import UUID

from app.modules.orders.models import OrderIntent
from app.modules.quotes.fyers import QuoteBatch
from tests.helpers import bearer, sign_in


def _quiet(*_args, **_kwargs):
    return QuoteBatch("unavailable", {})


def _headers(client, phone="9876543210"):
    tokens = sign_in(client, phone)
    headers = bearer(tokens["access_token"])
    catalogue = client.get("/api/v1/scanners", headers=headers).json()
    scanner = catalogue[0]
    activated = client.post(f"/api/v1/scanners/{scanner['id']}/activate", headers=headers)
    assert activated.status_code == 200, activated.text
    synced = client.post("/api/v1/dev/mock-feed/sync", headers=headers)
    assert synced.status_code == 200, synced.text
    return tokens, headers


def test_a_pin_and_a_saved_order_show_across_the_account(client, db, monkeypatch):
    monkeypatch.setattr("app.modules.quotes.fyers.read_last_prices", _quiet)
    monkeypatch.setattr("app.modules.signals.views.read_last_prices", _quiet)
    tokens, headers = _headers(client)
    listed = client.get("/api/v1/signals?view=all", headers=headers).json()["signals"]
    reliance = next(item for item in listed if item["symbol"] == "RELIANCE")
    tcs = next(item for item in listed if item["symbol"] == "TCS")

    pinned = client.put("/api/v1/watchlist", headers=headers, json={"symbol": "reliance", "exchange": "NSE"})
    assert pinned.status_code == 200, pinned.text
    assert pinned.json() == {"symbol": "RELIANCE", "exchange": "NSE"}
    again = client.put("/api/v1/watchlist", headers=headers, json={"symbol": "RELIANCE", "exchange": "NSE"})
    assert again.status_code == 200

    watch = client.get("/api/v1/watchlist", headers=headers)
    assert watch.status_code == 200, watch.text
    item = watch.json()["items"][0]
    assert item["symbol"] == "RELIANCE"
    assert item["pinned"] is True
    assert item["saved_today"] is False
    assert item["call"]["id"] == reliance["id"]
    assert "Mani's Channel" in item["scanners"]

    db.add(
        OrderIntent(
            user_id=UUID(tokens["user_id"]),
            signal_id=UUID(reliance["id"]),
            idempotency_key="watch-reliance",
            status="proposed",
            side="BUY",
            product="MIS",
            trigger_price=Decimal("2450"),
            stop_loss=Decimal("2432"),
            targets=[{"label": "T1", "price": "2474"}],
            requested_quantity=1,
            order_type="MARKET",
            market_protection_percent=1,
        )
    )
    db.add(
        OrderIntent(
            user_id=UUID(tokens["user_id"]),
            signal_id=UUID(tcs["id"]),
            idempotency_key="watch-tcs-cancelled",
            status="cancelled",
            side="SELL",
            product="MIS",
            trigger_price=Decimal("4100"),
            stop_loss=Decimal("4145"),
            targets=[{"label": "T1", "price": "4040"}],
            requested_quantity=1,
            order_type="MARKET",
            market_protection_percent=1,
        )
    )
    db.commit()

    removed = client.delete("/api/v1/watchlist?symbol=RELIANCE&exchange=NSE", headers=headers)
    assert removed.status_code == 204
    after = client.get("/api/v1/watchlist", headers=headers).json()["items"]
    assert [row["symbol"] for row in after] == ["RELIANCE"]
    assert after[0]["pinned"] is False
    assert after[0]["saved_today"] is True
    assert after[0]["saved_side"] == "BUY"

    outsider = bearer(sign_in(client, "9876543211")["access_token"])
    assert client.get("/api/v1/watchlist", headers=outsider).json()["items"] == []
    refused = client.put("/api/v1/watchlist", headers=headers, json={"symbol": "BAD SYMBOL", "exchange": "NSE"})
    assert refused.status_code == 422
