"""Reach the broker gateway on this host or over SSH.

When the API shares the Vultr host with the probe, POST to 127.0.0.1:8010.
A laptop still opens an SSH session and curls the same loopback URL there.
"""

from __future__ import annotations

import subprocess
from urllib import error, request

from app.core.config import get_settings

_LOOPBACK = frozenset({"127.0.0.1", "localhost"})


def gateway_configured() -> bool:
    settings = get_settings()
    host = settings.broker_gateway_host.strip()
    if not host:
        return False
    if is_loopback_host(host):
        return True
    return bool(settings.broker_gateway_key.strip())


def is_loopback_host(host: str | None = None) -> bool:
    value = (host if host is not None else get_settings().broker_gateway_host).strip()
    return value.lower() in _LOOPBACK


def post_bytes(url: str, payload: bytes, *, timeout: float = 20) -> bytes:
    """POST JSON bytes and return the raw response body (no status line)."""

    if is_loopback_host():
        return _local(url, payload, timeout=timeout)
    return _ssh_body(url, payload, timeout=timeout)


def post_with_status(url: str, payload: bytes, *, timeout: float = 20) -> bytes:
    """POST and return body plus a trailing newline and HTTP status code."""

    if is_loopback_host():
        return _local_with_status(url, payload, timeout=timeout)
    return _ssh_with_status(url, payload, timeout=timeout)


def _local(url: str, payload: bytes, *, timeout: float) -> bytes:
    req = request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with request.urlopen(req, timeout=timeout) as response:
            return response.read()
    except error.HTTPError as exc:
        body = exc.read()
        if body:
            return body
        raise OSError("gateway unread") from exc
    except error.URLError as exc:
        raise OSError("gateway unread") from exc


def _local_with_status(url: str, payload: bytes, *, timeout: float) -> bytes:
    req = request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with request.urlopen(req, timeout=timeout) as response:
            body = response.read().decode()
            code = str(response.status)
    except error.HTTPError as exc:
        body = exc.read().decode()
        code = str(exc.code)
    except error.URLError as exc:
        raise OSError("gateway unread") from exc
    return f"{body}\n{code}".encode()


def _ssh_body(url: str, payload: bytes, *, timeout: float) -> bytes:
    settings = get_settings()
    user = settings.broker_gateway_user.strip() or "root"
    command = [
        "ssh",
        "-i",
        settings.broker_gateway_key.strip(),
        "-o",
        "BatchMode=yes",
        "-o",
        "StrictHostKeyChecking=accept-new",
        "-o",
        "ConnectTimeout=10",
        f"{user}@{settings.broker_gateway_host.strip()}",
        "curl -fsS --max-time 20 -H Content-Type:application/json --data-binary @- " + url,
    ]
    try:
        completed = subprocess.run(
            command,
            input=payload,
            capture_output=True,
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise TimeoutError("gateway unread") from exc
    if completed.returncode != 0 or not completed.stdout:
        raise OSError("gateway unread")
    return completed.stdout


def _ssh_with_status(url: str, payload: bytes, *, timeout: float) -> bytes:
    settings = get_settings()
    user = settings.broker_gateway_user.strip() or "root"
    command = [
        "ssh",
        "-i",
        settings.broker_gateway_key.strip(),
        "-o",
        "BatchMode=yes",
        "-o",
        "StrictHostKeyChecking=accept-new",
        "-o",
        "ConnectTimeout=8",
        f"{user}@{settings.broker_gateway_host.strip()}",
        "curl -sS --max-time 12 -H Content-Type:application/json "
        "--data-binary @- -w $'\\n%{http_code}' "
        + url,
    ]
    try:
        completed = subprocess.run(
            command,
            input=payload,
            capture_output=True,
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise TimeoutError("gateway unread") from exc
    if not completed.stdout:
        raise OSError("gateway unread")
    return completed.stdout
