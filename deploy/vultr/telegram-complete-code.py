"""Complete Telethon login with a phone code. Optional argv[2]=2FA password."""

from __future__ import annotations

import asyncio
import json
import os
import sys
from pathlib import Path

from telethon import TelegramClient
from telethon.errors import SessionPasswordNeededError


async def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit("usage: telegram-complete-code.py CODE [2FA_PASSWORD]")
    code = sys.argv[1].strip()
    password = sys.argv[2] if len(sys.argv) > 2 else None
    state = json.loads(Path("/tmp/tg-otp-state.json").read_text(encoding="utf-8"))
    api_id = int(os.environ["TELEGRAM_API_ID"])
    api_hash = os.environ["TELEGRAM_API_HASH"]
    session = state["session"]
    phone = state["phone"]
    phone_code_hash = state["phone_code_hash"]

    client = TelegramClient(session, api_id, api_hash)
    await client.connect()
    try:
        await client.sign_in(phone=phone, code=code, phone_code_hash=phone_code_hash)
    except SessionPasswordNeededError:
        if not password:
            print("NEED_2FA")
            await client.disconnect()
            raise SystemExit(3)
        await client.sign_in(password=password)
    me = await client.get_me()
    print(f"OK|{getattr(me, 'username', None) or me.id}")
    await client.disconnect()


if __name__ == "__main__":
    asyncio.run(main())
