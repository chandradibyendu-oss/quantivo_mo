from tests.helpers import bearer, sign_in


def test_channel_default_product_saves_and_appears_on_signals(client):
    session = sign_in(client, "9988776655")
    headers = bearer(session["access_token"])
    catalogue = client.get("/api/v1/scanners", headers=headers)
    assert catalogue.status_code == 200, catalogue.text
    scanner_id = catalogue.json()[0]["id"]
    activated = client.post(f"/api/v1/scanners/{scanner_id}/activate", headers=headers)
    assert activated.status_code == 200, activated.text
    synced = client.post("/api/v1/dev/mock-feed/sync", headers=headers)
    assert synced.status_code == 200, synced.text

    channels = client.get("/api/v1/source-channels", headers=headers)
    assert channels.status_code == 200, channels.text
    equity = next(item for item in channels.json() if item["segment"] == "equity")
    assert equity["default_product"] is None

    saved = client.put(
        f"/api/v1/source-channels/{equity['id']}/preferences",
        headers=headers,
        json={"default_product": "CNC"},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["default_product"] == "CNC"

    listed = client.get("/api/v1/source-channels", headers=headers)
    assert listed.status_code == 200, listed.text
    again = next(item for item in listed.json() if item["id"] == equity["id"])
    assert again["default_product"] == "CNC"

    feed = client.get(f"/api/v1/signals?scanner_id={scanner_id}&view=all", headers=headers)
    assert feed.status_code == 200, feed.text
    assert feed.json()["signals"]
    assert all(item["channel_default_product"] == "CNC" for item in feed.json()["signals"])
    assert all(item["source_channel_id"] == equity["id"] for item in feed.json()["signals"])

    cleared = client.put(
        f"/api/v1/source-channels/{equity['id']}/preferences",
        headers=headers,
        json={"default_product": None},
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["default_product"] is None
