"""Send a Telethon login code. Writes phone_code_hash to /tmp/tg-otp-state.json."""

from __future__ import annotations

import asyncio
import json
import os
import sys
from pathlib import Path

from telethon import TelegramClient


async def main() -> None:
    api_id = int(os.environ["TELEGRAM_API_ID"])
    api_hash = os.environ["TELEGRAM_API_HASH"]
    session = os.environ["TELEGRAM_SESSION_PATH"]
    phone = os.environ["TELEGRAM_PHONE"].strip()
    Path(session).parent.mkdir(parents=True, exist_ok=True)
    client = TelegramClient(session, api_id, api_hash)
    await client.connect()
    if await client.is_user_authorized():
        me = await client.get_me()
        print(f"ALREADY|{getattr(me, 'username', None) or me.id}")
        await client.disconnect()
        return
    sent = await client.send_code_request(phone)
    state = {
        "phone": phone,
        "phone_code_hash": sent.phone_code_hash,
        "session": session,
    }
    Path("/tmp/tg-otp-state.json").write_text(json.dumps(state), encoding="utf-8")
    print(f"CODE_SENT|{phone}")
    await client.disconnect()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception as exc:  # noqa: BLE001
        print(f"ERROR|{exc}", file=sys.stderr)
        raise
