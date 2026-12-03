"""Quantivo desk ops URL resolution for mobile Admin."""

from app.core.config import get_settings
from app.modules.desk_ops.quantivo import ops_base_url


def test_ops_base_url_uses_settings(monkeypatch) -> None:
    get_settings.cache_clear()
    monkeypatch.setenv("QUANTIVO_OPS_BASE_URL", "http://127.0.0.1:8000/")
    get_settings.cache_clear()
    assert ops_base_url() == "http://127.0.0.1:8000"
    get_settings.cache_clear()
