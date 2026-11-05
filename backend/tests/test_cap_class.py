import json
from datetime import UTC, datetime, timedelta
from decimal import Decimal

from app.modules.feeds import cap_class
from app.modules.feeds.cap_class import (
    build_cap_table,
    get_cap_table,
    listed_cap,
    parse_index_members,
    reset_cap_table_cache,
)

_LARGE = "Company Name,Industry,Symbol,Series,ISIN Code\nReliance Industries Ltd.,Oil,RELIANCE,EQ,INE000\n"
_MID = "Company Name,Industry,Symbol,Series,ISIN Code\nLincoln Pharma,Healthcare,LINCOLN,EQ,INE111\n"
_SMALL = "Company Name,Industry,Symbol,Series,ISIN Code\nACC Ltd.,Materials,ACC,EQ,INE222\n"
_MICRO = "Company Name,Industry,Symbol,Series,ISIN Code\nSudeep Pharma,Healthcare,SUDEEPPHRM,EQ,INE333\n"


def test_a_symbol_keeps_the_larger_list_when_it_appears_twice():
    members = {
        "large": parse_index_members(_LARGE + "ACC Ltd.,Materials,ACC,EQ,INE222\n"),
        "mid": parse_index_members(_MID),
        "small": parse_index_members(_SMALL),
        "micro": parse_index_members(_MICRO),
    }
    table = build_cap_table(members)
    assert listed_cap("RELIANCE", table, Decimal("2450")) == "large"
    assert listed_cap("LINCOLN", table, Decimal("500")) == "mid"
    assert listed_cap("ACC", table, Decimal("8")) == "large"
    assert listed_cap("SUDEEPPHRM", table, Decimal("1100")) == "micro"
    assert listed_cap("SUDEEPPHRM", table, Decimal("9.50")) == "penny"
    assert listed_cap("NEWLIST", table, Decimal("40")) == "micro"
    assert listed_cap("NEWLIST", table, Decimal("10")) == "micro"
    assert listed_cap("NEWLIST", table, None) == "micro"


def test_a_missing_list_leaves_the_size_off():
    assert listed_cap("RELIANCE", None, Decimal("9")) is None
    assert parse_index_members("not,a,symbol row\n") == set()


def _write_caps(path, rows: dict[str, str], fetched: datetime) -> None:
    path.write_text(
        json.dumps({"fetched_at": fetched.isoformat(), "source": "nse_index_lists", "rows": rows}),
        encoding="utf-8",
    )


def test_a_saved_list_from_today_is_kept(monkeypatch, tmp_path):
    monkeypatch.setenv("NSE_CAP_LIST", "on")
    path = tmp_path / "nse_caps.json"
    _write_caps(path, {"TVSMOTOR": "large"}, datetime.now(UTC))
    monkeypatch.setattr(cap_class, "_cache_path", lambda: path)

    def download() -> dict[str, str]:
        raise AssertionError("download")

    monkeypatch.setattr(cap_class, "_download_cache", download)
    reset_cap_table_cache()
    try:
        assert get_cap_table() == {"TVSMOTOR": "large"}
        assert get_cap_table() == {"TVSMOTOR": "large"}
    finally:
        reset_cap_table_cache()


def test_a_saved_list_older_than_a_day_is_read_again(monkeypatch, tmp_path):
    monkeypatch.setenv("NSE_CAP_LIST", "on")
    path = tmp_path / "nse_caps.json"
    _write_caps(path, {"HEROMOTOCO": "large"}, datetime.now(UTC) - timedelta(days=2))
    calls = {"n": 0}

    def download() -> dict[str, str]:
        calls["n"] += 1
        return {"HEROMOTOCO": "mid"}

    monkeypatch.setattr(cap_class, "_cache_path", lambda: path)
    monkeypatch.setattr(cap_class, "_download_cache", download)
    reset_cap_table_cache()
    try:
        assert get_cap_table() == {"HEROMOTOCO": "mid"}
        assert get_cap_table() == {"HEROMOTOCO": "mid"}
        assert calls["n"] == 1
    finally:
        reset_cap_table_cache()


def test_a_failed_refresh_keeps_the_last_list_for_an_hour(monkeypatch, tmp_path):
    monkeypatch.setenv("NSE_CAP_LIST", "on")
    path = tmp_path / "nse_caps.json"
    _write_caps(path, {"HEROMOTOCO": "mid"}, datetime.now(UTC) - timedelta(days=2))
    calls = {"n": 0}

    def download() -> None:
        calls["n"] += 1
        return None

    monkeypatch.setattr(cap_class, "_cache_path", lambda: path)
    monkeypatch.setattr(cap_class, "_download_cache", download)
    reset_cap_table_cache()
    try:
        assert get_cap_table() == {"HEROMOTOCO": "mid"}
        assert get_cap_table() == {"HEROMOTOCO": "mid"}
        assert calls["n"] == 1
    finally:
        reset_cap_table_cache()
