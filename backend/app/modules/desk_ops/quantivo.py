"""Call Quantivo `/admin/fyers*` from the mobile API (same Vultr host or configured URL)."""

from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request
from typing import Any
from urllib.parse import urlparse

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError
from app.modules.feeds.models import SourceFeed

logger = logging.getLogger("quantivo.desk_ops")


def ops_base_url(db: Session | None = None) -> str:
    """Prefer QUANTIVO_OPS_BASE_URL; else derive from an active PDL HTTP feed."""
    configured = get_settings().quantivo_ops_base_url.strip().rstrip("/")
    if configured:
        return configured
    if db is None:
        raise AppError(
            503,
            "quantivo_ops_unconfigured",
            "Set QUANTIVO_OPS_BASE_URL (e.g. http://127.0.0.1:8000) so Admin can reach Quantivo.",
        )
    feeds = db.scalars(
        select(SourceFeed).where(SourceFeed.kind == "http_api", SourceFeed.status == "active")
    ).all()
    for feed in feeds:
        url = str((feed.options or {}).get("url") or "").strip()
        if "/pdl-sweep/" not in url and "/pdh-sweep/" not in url:
            continue
        parsed = urlparse(url)
        if not parsed.scheme or not parsed.netloc:
            continue
        return f"{parsed.scheme}://{parsed.netloc}".rstrip("/")
    raise AppError(
        503,
        "quantivo_ops_unconfigured",
        "Set QUANTIVO_OPS_BASE_URL, or save an active PDL HTTP feed URL first.",
    )


def fetch_status(db: Session | None = None) -> dict[str, Any]:
    return _request("GET", "/admin/fyers/status", db=db)


def mint_session(db: Session | None = None) -> dict[str, Any]:
    return _request("POST", "/admin/fyers/mint", db=db)


def start_gap_repair(db: Session | None = None) -> dict[str, Any]:
    return _request("POST", "/admin/fyers/gap-repair", db=db)


def _request(method: str, path: str, *, db: Session | None) -> dict[str, Any]:
    base = ops_base_url(db)
    url = f"{base}{path}"
    request = urllib.request.Request(url, method=method, headers={"Accept": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            body = response.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        detail = _error_detail(exc)
        raise AppError(exc.code if 400 <= exc.code < 600 else 502, "quantivo_ops_failed", detail) from exc
    except urllib.error.URLError as exc:
        logger.warning("quantivo ops unreachable url=%s err=%s", url, exc)
        raise AppError(
            503,
            "quantivo_ops_unreachable",
            "Quantivo desk host could not be reached. Check QUANTIVO_OPS_BASE_URL.",
        ) from exc
    try:
        payload = json.loads(body) if body else {}
    except json.JSONDecodeError as exc:
        raise AppError(502, "quantivo_ops_bad_json", "Quantivo returned a non-JSON response.") from exc
    if not isinstance(payload, dict):
        raise AppError(502, "quantivo_ops_bad_json", "Quantivo returned an unexpected payload.")
    payload["ops_base_url"] = base
    return payload


def _error_detail(exc: urllib.error.HTTPError) -> str:
    try:
        raw = exc.read().decode("utf-8")
        payload = json.loads(raw)
        detail = payload.get("detail") if isinstance(payload, dict) else None
        if isinstance(detail, str) and detail.strip():
            return detail.strip()
        if detail is not None:
            return str(detail)
    except Exception:
        pass
    return exc.reason or f"Quantivo request failed ({exc.code})"
