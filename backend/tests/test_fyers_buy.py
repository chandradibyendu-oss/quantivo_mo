from app.modules.execution.buy_config import buy_status, save_buy_config
from app.modules.execution.symbols import fyers_buy_symbol


def test_fyers_buy_symbol_maps_nse_cash():
    assert fyers_buy_symbol("NSE", "SBIN") == "NSE:SBIN-EQ"
    assert fyers_buy_symbol("BSE", "SBIN") is None


def test_save_buy_config_keeps_other_env_lines(tmp_path, monkeypatch):
    path = tmp_path / ".env"
    path.write_text("DATABASE_URL=postgresql+psycopg://local/quantivo\nFYERS_APP_ID=QUOTE-100\n")
    monkeypatch.setenv("FYERS_BUY_APP_ID", "")
    monkeypatch.setenv("FYERS_EXECUTION_MODE", "connect")
    from app.core.config import get_settings

    get_settings.cache_clear()
    save_buy_config("GXPPOKCTQH-100", "connect", env_file=path, apply=True)
    text = path.read_text(encoding="utf-8")
    assert "DATABASE_URL=postgresql+psycopg://local/quantivo" in text
    assert "FYERS_APP_ID=QUOTE-100" in text
    assert "FYERS_BUY_APP_ID=GXPPOKCTQH-100" in text
    assert "FYERS_EXECUTION_MODE=connect" in text
    app_id, mode, configured = buy_status()
    assert app_id == "GXPPOKCTQH-100"
    assert mode == "connect"
    assert configured is True
