from typing import Literal

from pydantic import BaseModel


class FyersConfigIn(BaseModel):
    app_id: str = ""
    app_secret: str = ""
    pin: str = ""
    redirect_uri: str = ""
    client_id: str = ""
    totp_key: str = ""


class FyersConfigOut(BaseModel):
    configured: bool
    app_saved: bool
    connected: bool
    app_id: str = ""
    client_id: str = ""
    totp_saved: bool = False
    refresh_until: str | None = None
    detail: str


class FyersConnectIn(BaseModel):
    return_to: str = ""


class FyersConnectOut(BaseModel):
    url: str


class QuantivoGapRepairOut(BaseModel):
    running: bool = False
    started_at: str | None = None
    finished_at: str | None = None
    ok: bool | None = None
    detail: str | None = None
    success_count: int | None = None
    failed_count: int | None = None
    already_present_count: int | None = None


class QuantivoDeskOut(BaseModel):
    ops_base_url: str
    session_active: bool = False
    totp_ready: bool = False
    totp_blocked: bool = False
    totp_blocked_until: str | None = None
    access_until: str | None = None
    detail: str = ""
    last_error: str | None = None
    gap_repair: QuantivoGapRepairOut = QuantivoGapRepairOut()


class LinkOut(BaseModel):
    code: str
    name: str
    state: Literal["live", "last", "delayed", "down", "quiet"]
    light: Literal["green", "amber", "red"]
    word: str
    banner: str | None = None
    detail: str


class LinksOut(BaseModel):
    light: Literal["green", "amber", "red"]
    word: str
    links: list[LinkOut]
