from app.modules.execution.buy_config import active_buy_config, buy_status, save_buy_config
from app.modules.execution.symbols import fyers_buy_symbol


def test_fyers_buy_symbol_maps_nse_cash():
    assert fyers_buy_symbol("NSE", "SBIN") == "NSE:SBIN-EQ"
    assert fyers_buy_symbol("BSE", "SBIN") is None


def test_save_buy_config_keeps_other_env_lines(tmp_path, monkeypatch):
    path = tmp_path / ".env"
    path.write_text("DATABASE_URL=postgresql+psycopg://local/quantivo\nFYERS_APP_ID=QUOTE-100\n")
    monkeypatch.setenv("FYERS_BUY_APP_ID", "")
    monkeypatch.setenv("FYERS_EXECUTION_MODE", "connect")
    monkeypatch.setenv("BUY_BROKER", "fyers_connect")
    monkeypatch.setenv("KITE_PUBLISHER_API_KEY", "")
    monkeypatch.setenv("KITE_API_KEY", "")
    from app.core.config import get_settings

    get_settings.cache_clear()
    save_buy_config("GXPPOKCTQH-100", "connect", env_file=path, apply=True)
    text = path.read_text(encoding="utf-8")
    assert "DATABASE_URL=postgresql+psycopg://local/quantivo" in text
    assert "FYERS_APP_ID=QUOTE-100" in text
    assert "FYERS_BUY_APP_ID=GXPPOKCTQH-100" in text
    assert "FYERS_EXECUTION_MODE=connect" in text
    assert "BUY_BROKER=fyers_connect" in text
    app_id, mode, configured = buy_status()
    assert app_id == "GXPPOKCTQH-100"
    assert mode == "connect"
    assert configured is True


def test_kite_publisher_exclusive_and_falls_back_to_kite_api_key(tmp_path, monkeypatch):
    path = tmp_path / ".env"
    path.write_text("DATABASE_URL=postgresql+psycopg://local/quantivo\n")
    monkeypatch.setenv("FYERS_BUY_APP_ID", "GXPPOKCTQH-100")
    monkeypatch.setenv("KITE_API_KEY", "kite_trade_key_123")
    monkeypatch.setenv("KITE_PUBLISHER_API_KEY", "")
    from app.core.config import get_settings

    get_settings.cache_clear()
    save_buy_config(
        "GXPPOKCTQH-100",
        "connect",
        broker="kite_publisher",
        kite_publisher_api_key="",
        env_file=path,
        apply=True,
    )
    cfg = active_buy_config()
    assert cfg.broker == "kite_publisher"
    assert cfg.mode == "connect"
    assert cfg.active_key == "kite_trade_key_123"
    assert cfg.configured is True
    assert cfg.kite_key_from_trading_app is True

    # Switching to explicit publisher key overrides trading key
    save_buy_config(
        "GXPPOKCTQH-100",
        "connect",
        broker="kite_publisher",
        kite_publisher_api_key="kite_pub_only_999",
        env_file=path,
        apply=True,
    )
    cfg2 = active_buy_config()
    assert cfg2.active_key == "kite_pub_only_999"
    assert cfg2.kite_key_from_trading_app is False

    # Direct API mode disables connect bridge (only one active option at a time)
    save_buy_config(
        "GXPPOKCTQH-100",
        "api",
        broker="kite_api",
        kite_publisher_api_key="kite_pub_only_999",
        env_file=path,
        apply=True,
    )
    cfg3 = active_buy_config()
    assert cfg3.broker == "kite_api"
    assert cfg3.mode == "api"
    assert cfg3.configured is False
