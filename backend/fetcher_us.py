"""US ETF and benchmark index data fetcher using Yahoo Finance, ETFdb, and official issuer feeds."""

from __future__ import annotations

import concurrent.futures
import csv
import datetime as dt
import html
import io
import json
import os
import re
import time
import urllib.parse
from typing import Any

import openpyxl
import requests

from backend.db import (
    BASE_DIR,
    get_conn,
    init_db,
    load_universe,
    log_sync,
    seed_etf_daily_missing,
    seed_etf_latest_aum_missing,
    update_etf_latest_aum,
    upsert_etf_daily,
    upsert_index_daily,
)

TZ_UTC = dt.timezone.utc
TZ_NY = dt.timezone(dt.timedelta(hours=-5))
US_HISTORY_SEED_PATH = BASE_DIR / "config" / "us_flow_history_seed.json"
HEADERS_US = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "en-US,en;q=0.9",
}


def _request_with_fallback(
    url: str,
    timeout: int = 20,
    retries: int = 3,
    extra_headers: dict[str, str] | None = None,
) -> requests.Response | None:
    """GET request trying default proxy env first, falling back to direct if proxy fails."""
    for attempt in range(retries):
        for trust_env in (True, False):
            try:
                sess = requests.Session()
                sess.trust_env = trust_env
                sess.headers.update(HEADERS_US)
                if extra_headers:
                    sess.headers.update(extra_headers)
                resp = sess.get(url, timeout=timeout)
                if resp.status_code == 200:
                    return resp
            except requests.exceptions.ProxyError:
                continue
            except Exception:
                if trust_env is False:
                    break
        time.sleep(0.5 * (attempt + 1))
    return None


def _fetch_yahoo_bars(symbol: str, range_str: str = "6mo") -> list[dict[str, Any]]:
    """Fetch daily OHLCV bars from Yahoo Finance chart API and compute daily pct_chg."""
    encoded = urllib.parse.quote(symbol, safe="")
    url = f"https://query2.finance.yahoo.com/v8/finance/chart/{encoded}?range={range_str}&interval=1d"
    resp = _request_with_fallback(url, timeout=15, retries=3)
    if resp is None:
        return []
    try:
        payload = resp.json()
        result = payload["chart"]["result"][0]
        timestamps = result.get("timestamp") or []
        quote = result["indicators"]["quote"][0]
        opens = quote.get("open") or []
        highs = quote.get("high") or []
        lows = quote.get("low") or []
        closes = quote.get("close") or []
        volumes = quote.get("volume") or []
    except Exception:
        return []

    bars: list[dict[str, Any]] = []
    prev_close: float | None = None
    seen_dates: set[str] = set()

    for i, ts in enumerate(timestamps):
        c = closes[i] if i < len(closes) else None
        if c is None:
            continue
        d_str = dt.datetime.fromtimestamp(ts, TZ_NY).strftime("%Y-%m-%d")
        if d_str in seen_dates:
            continue
        seen_dates.add(d_str)

        close_val = float(c)
        open_val = float(opens[i]) if i < len(opens) and opens[i] is not None else close_val
        high_val = float(highs[i]) if i < len(highs) and highs[i] is not None else close_val
        low_val = float(lows[i]) if i < len(lows) and lows[i] is not None else close_val
        vol_val = float(volumes[i]) if i < len(volumes) and volumes[i] is not None else 0.0

        pct_chg = 0.0
        if prev_close and prev_close > 0:
            pct_chg = (close_val - prev_close) / prev_close * 100.0
        prev_close = close_val

        bars.append(
            {
                "trade_date": d_str,
                "open": round(open_val, 4),
                "high": round(high_val, 4),
                "low": round(low_val, 4),
                "close": round(close_val, 4),
                "pct_chg": round(pct_chg, 4),
                "volume": vol_val,
                "amount": round(vol_val * close_val, 2),
            }
        )
    return bars


def _parse_aum_millions(val_str: str, unit: str) -> float:
    """Convert ETFdb AUM string + unit (M/B/T) into USD Millions."""
    num = float(val_str.replace(",", "").strip())
    u = unit.upper()
    if u == "B":
        return num * 1000.0
    if u == "T":
        return num * 1_000_000.0
    return num


def _fetch_etfdb_flows_and_aum(ticker: str, lookback_points: int = 120) -> tuple[dict[str, float], float]:
    """Fetch daily fund flows (USD Millions) and latest AUM (USD Millions) from ETFdb."""
    url = f"https://etfdb.com/etf/{ticker}/"
    resp = _request_with_fallback(url, timeout=22, retries=3)
    if resp is None:
        return {}, 0.0

    html = resp.text
    flows_map: dict[str, float] = {}
    m_series = re.search(
        r"data-series='(\[\[.*?\]\])'\s+id='fund-flow-chart-container'", html
    )
    if m_series:
        try:
            series = json.loads(m_series.group(1))
            for ts_ms, val_billions in series[-lookback_points:]:
                if ts_ms is None or val_billions is None:
                    continue
                # ETFdb timestamps represent midnight UTC for the US trading date
                d_str = dt.datetime.fromtimestamp(ts_ms / 1000.0, TZ_UTC).strftime("%Y-%m-%d")
                flows_map[d_str] = round(float(val_billions) * 1000.0, 4)
        except Exception:
            pass

    latest_aum = 0.0
    m_aum = re.search(r"AUM</span>\s*<span[^>]*>\$([0-9,.]+)\s*([MBT])</span>", html)
    if m_aum:
        try:
            latest_aum = round(_parse_aum_millions(m_aum.group(1), m_aum.group(2)), 2)
        except Exception:
            latest_aum = 0.0

    return flows_map, latest_aum


SSGA_TICKERS = {
    "SPY",
    "DIA",
    "GLD",
    "XLK",
    "XLF",
    "XLV",
    "XLE",
    "XLY",
    "XLP",
    "XLI",
    "XLU",
    "XLB",
    "XLRE",
    "XLC",
    "XBI",
}

ISHARES_URLS = {
    "IVV": "https://www.ishares.com/us/products/239726/ishares-core-sp-500-etf/146425.ajax?fileType=csv&fileName=IVV_holdings&dataType=fund",
    "IWM": "https://www.ishares.com/us/products/239710/ishares-russell-2000-etf/146425.ajax?fileType=csv&fileName=IWM_holdings&dataType=fund",
    "TLT": "https://www.ishares.com/us/products/239454/ishares-20-year-treasury-bond-etf/146425.ajax?fileType=csv&fileName=TLT_holdings&dataType=fund",
    "SOXX": "https://www.ishares.com/us/products/239705/ishares-phlx-semiconductor-etf/146425.ajax?fileType=csv&fileName=SOXX_holdings&dataType=fund",
    "IGV": "https://www.ishares.com/us/products/239771/ishares-north-american-techsoftware-etf/146425.ajax?fileType=csv&fileName=IGV_holdings&dataType=fund",
}

NASDAQ_SUMMARY_TICKERS = {"QQQ", "QQQM"}

OFFICIAL_SHARES_SOURCES = ("official", "ssga", "ishares", "vaneck", "ark", "nasdaq")


def _parse_ssga_date(val: Any) -> str | None:
    """Normalize SSGA spreadsheet date cell to YYYY-MM-DD."""
    if isinstance(val, dt.datetime):
        return val.strftime("%Y-%m-%d")
    if isinstance(val, dt.date):
        return val.strftime("%Y-%m-%d")
    if val is None:
        return None
    s = str(val).strip()
    if not s:
        return None
    for fmt in ("%d-%b-%Y", "%Y-%m-%d", "%m/%d/%Y", "%d-%B-%Y"):
        try:
            return dt.datetime.strptime(s, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return None


def _to_float_cell(val: Any) -> float | None:
    """Parse numeric cell cleanly, returning None when blank or non-numeric."""
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val).replace(",", "").replace("$", "").strip()
    if not s or s == "-":
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _fetch_ssga_flows_and_aum(
    ticker: str,
    lookback_points: int = 120,
) -> tuple[dict[str, float], float, dict[str, float]]:
    """Fetch official daily NAV, flows, AUM ($M), and shares (10k units) from State Street SPDR XLSX."""
    url = f"https://www.ssga.com/us/en/intermediary/library-content/products/fund-data/etfs/us/navhist-us-en-{ticker.lower()}.xlsx"
    resp = _request_with_fallback(url, timeout=22, retries=2)
    if resp is None or not resp.content:
        return {}, 0.0, {}

    try:
        wb = openpyxl.load_workbook(io.BytesIO(resp.content), read_only=True, data_only=True)
        ws = wb.active
        header_idx: dict[str, int] | None = None
        by_date: dict[str, tuple[float, float, float | None]] = {}

        for row in ws.iter_rows(values_only=True):
            if header_idx is None:
                norm = [str(c).strip() if c is not None else "" for c in row]
                if "Date" in norm and "NAV" in norm and "Shares Outstanding" in norm:
                    header_idx = {
                        "date": norm.index("Date"),
                        "nav": norm.index("NAV"),
                        "shares": norm.index("Shares Outstanding"),
                        "assets": norm.index("Total Net Assets") if "Total Net Assets" in norm else -1,
                    }
                continue

            d_idx = header_idx["date"]
            n_idx = header_idx["nav"]
            s_idx = header_idx["shares"]
            a_idx = header_idx["assets"]
            if max(d_idx, n_idx, s_idx) >= len(row):
                continue

            d_str = _parse_ssga_date(row[d_idx])
            nav = _to_float_cell(row[n_idx])
            shares = _to_float_cell(row[s_idx])
            assets = _to_float_cell(row[a_idx]) if (a_idx >= 0 and a_idx < len(row)) else None
            if not d_str or nav is None or nav <= 0 or shares is None or shares <= 0:
                continue
            if d_str not in by_date:
                by_date[d_str] = (nav, shares, assets)
        wb.close()
    except Exception:
        return {}, 0.0, {}

    sorted_dates = sorted(by_date.keys())
    if len(sorted_dates) < 2:
        return {}, 0.0, {}

    flows_all: dict[str, float] = {}
    for i in range(1, len(sorted_dates)):
        prev_d = sorted_dates[i - 1]
        cur_d = sorted_dates[i]
        prev_nav, prev_shares, _ = by_date[prev_d]
        _, cur_shares, _ = by_date[cur_d]
        flows_all[cur_d] = round((cur_shares - prev_shares) * prev_nav / 1_000_000.0, 4)

    tail_dates = sorted(flows_all.keys())[-lookback_points:]
    flows_map = {d: flows_all[d] for d in tail_dates}
    shares_dates = sorted_dates[-lookback_points:]
    shares_map_wan = {d: round(by_date[d][1] / 10_000.0, 4) for d in shares_dates}

    latest_d = sorted_dates[-1]
    latest_nav, latest_shares, latest_assets = by_date[latest_d]
    if latest_assets and latest_assets > 0:
        latest_aum = round(latest_assets / 1_000_000.0, 2)
    else:
        latest_aum = round(latest_shares * latest_nav / 1_000_000.0, 2)

    return flows_map, latest_aum, shares_map_wan


def _parse_us_date_any(val: Any) -> str | None:
    """Normalize common US issuer date strings to YYYY-MM-DD."""
    if isinstance(val, dt.datetime):
        return val.strftime("%Y-%m-%d")
    if isinstance(val, dt.date):
        return val.strftime("%Y-%m-%d")
    if not val:
        return None
    s = str(val).strip()
    for fmt in ("%b %d, %Y", "%B %d, %Y", "%m/%d/%Y", "%Y-%m-%d", "%d-%b-%Y"):
        try:
            return dt.datetime.strptime(s, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return None


def _parse_ishares_json_block(page_html: str, key: str) -> dict[str, Any] | None:
    """Extract an embedded shallow JSON object for a metric key from an iShares product page."""
    m = re.search(rf'"{re.escape(key)}"\s*:\s*(\{{[^{{}}]*\}})', page_html)
    if not m:
        return None
    raw_json = m.group(1)
    for candidate in (raw_json, html.unescape(raw_json)):
        try:
            data = json.loads(candidate)
            if isinstance(data, dict):
                return data
        except Exception:
            continue
    return None


def _fetch_ishares_latest_snapshot(
    ticker: str,
    bars: list[dict[str, Any]],
) -> tuple[str, float, float, str] | None:
    """Fetch latest official Shares Outstanding and AUM ($M) from iShares product page."""
    url = ISHARES_URLS.get(ticker.upper())
    if not url:
        return None
    resp = _request_with_fallback(url, timeout=22, retries=2)
    if resp is None or not resp.text:
        return None

    shares_blk = _parse_ishares_json_block(resp.text, "sharesOutstanding")
    if not shares_blk:
        return None

    shares_raw = _to_float_cell(shares_blk.get("raw")) or _to_float_cell(shares_blk.get("formattedValue"))
    as_of_date = _parse_us_date_any(shares_blk.get("formattedAsOfDate"))
    if not shares_raw or shares_raw <= 0 or not as_of_date:
        return None

    shares_wan = round(shares_raw / 10_000.0, 4)
    aum_m = 0.0

    # Derive AUM directly from embedded navAmount or totalNetAssets when exposed
    nav_blk = _parse_ishares_json_block(resp.text, "navAmount")
    nav_val = (
        _to_float_cell(nav_blk.get("value") if nav_blk else None)
        or _to_float_cell(nav_blk.get("raw") if nav_blk else None)
        or _to_float_cell(nav_blk.get("formattedValue") if nav_blk else None)
    )
    if nav_val and nav_val > 0:
        aum_m = round(shares_raw * nav_val / 1_000_000.0, 2)
    if aum_m <= 0:
        tna_blk = _parse_ishares_json_block(resp.text, "totalNetAssets")
        tna_raw = _to_float_cell(tna_blk.get("raw") if tna_blk else None) or _to_float_cell(
            tna_blk.get("value") if tna_blk else None
        )
        if tna_raw and tna_raw > 0:
            aum_m = round(tna_raw / 1_000_000.0, 2)
    if aum_m <= 0 and bars:
        bar_close = next((b["close"] for b in bars if b["trade_date"] == as_of_date), None) or bars[-1]["close"]
        if bar_close and bar_close > 0:
            aum_m = round(shares_wan * bar_close / 100.0, 2)

    return as_of_date, shares_wan, aum_m, "ishares"


def _fetch_vaneck_smh_snapshot(bars: list[dict[str, Any]]) -> tuple[str, float, float, str] | None:
    """Fetch official daily TNA and NAV from VanEck SMH XLSX downloads to derive Shares Outstanding."""
    holdings_url = "https://www.vaneck.com/us/en/etf/equity/smh/holdings/download/xlsx/"
    hist_url = "https://www.vaneck.com/us/en/investments/semiconductor-etf-smh/downloads/fundhistoprices/"

    h_resp = _request_with_fallback(holdings_url, timeout=22, retries=2)
    if h_resp is None or not h_resp.content:
        return None

    as_of_date: str | None = None
    total_assets = 0.0
    try:
        wb = openpyxl.load_workbook(io.BytesIO(h_resp.content), read_only=True, data_only=True)
        ws = wb.active
        mv_idx = -1
        for row_idx, row in enumerate(ws.iter_rows(values_only=True)):
            if row_idx < 3 and as_of_date is None:
                joined = " ".join(str(c) for c in row if c is not None)
                m = re.search(r"(\d{2}/\d{2}/\d{4})", joined)
                if m:
                    as_of_date = _parse_us_date_any(m.group(1))
            if mv_idx < 0:
                norm = [str(c).strip().lower() if c is not None else "" for c in row]
                for idx, col_name in enumerate(norm):
                    if "market value" in col_name and "us$" in col_name:
                        mv_idx = idx
                        break
                continue
            if mv_idx >= len(row):
                continue
            # Skip summary/total rows so holdings market values are not double-counted
            lead_text = " ".join(str(c).strip().lower() for c in row[:3] if c is not None)
            if "total" in lead_text or "net assets" in lead_text:
                continue
            mv = _to_float_cell(row[mv_idx])
            if mv is not None and mv > 0:
                total_assets += mv
        wb.close()
    except Exception:
        return None

    if not as_of_date or total_assets <= 0:
        return None

    nav_val: float | None = None
    n_resp = _request_with_fallback(hist_url, timeout=22, retries=2)
    if n_resp is not None and n_resp.content:
        try:
            wb = openpyxl.load_workbook(io.BytesIO(n_resp.content), read_only=True, data_only=True)
            ws = wb.active
            d_idx = -1
            n_idx = -1
            for row in ws.iter_rows(values_only=True):
                if d_idx < 0 or n_idx < 0:
                    norm = [str(c).strip() if c is not None else "" for c in row]
                    if "Date" in norm and "NAV" in norm:
                        d_idx = norm.index("Date")
                        n_idx = norm.index("NAV")
                    continue
                if max(d_idx, n_idx) >= len(row):
                    continue
                d_str = _parse_us_date_any(row[d_idx])
                if d_str == as_of_date:
                    nav_val = _to_float_cell(row[n_idx])
                    break
            wb.close()
        except Exception:
            nav_val = None

    if (nav_val is None or nav_val <= 0) and bars:
        nav_val = next((b["close"] for b in bars if b["trade_date"] == as_of_date), None)
    if nav_val is None or nav_val <= 0:
        return None

    shares = total_assets / nav_val
    return as_of_date, round(shares / 10_000.0, 4), round(total_assets / 1_000_000.0, 2), "vaneck"


def _fetch_arkk_snapshot(bars: list[dict[str, Any]]) -> tuple[str, float, float, str] | None:
    """Fetch official daily ARKK holdings CSV and compute Total Net Assets and Shares Outstanding."""
    url = "https://assets.ark-funds.com/fund-documents/funds-etf-csv/ARK_INNOVATION_ETF_ARKK_HOLDINGS.csv"
    resp = _request_with_fallback(url, timeout=22, retries=2)
    if resp is None or not resp.text:
        return None

    as_of_date: str | None = None
    total_assets = 0.0
    try:
        reader = csv.DictReader(io.StringIO(resp.text.lstrip("\ufeff")))
        for row in reader:
            norm_row = {str(k).strip().lower(): (v or "").strip() for k, v in row.items() if k}
            if norm_row.get("fund", "").upper() != "ARKK":
                continue
            if as_of_date is None:
                as_of_date = _parse_us_date_any(norm_row.get("date"))
            mv = _to_float_cell(norm_row.get("market value ($)"))
            if mv is not None and mv > 0:
                total_assets += mv
    except Exception:
        return None

    if not as_of_date or total_assets <= 0:
        return None

    px = next((b["close"] for b in bars if b["trade_date"] == as_of_date), None)
    if (px is None or px <= 0) and bars:
        # Match most recent trading bar if issuer report leads/lags by holiday ordering
        px = bars[-1]["close"] if as_of_date >= bars[-1]["trade_date"] else None
    if px is None or px <= 0:
        return None

    shares = total_assets / px
    return as_of_date, round(shares / 10_000.0, 4), round(total_assets / 1_000_000.0, 2), "ark"


def _fetch_nasdaq_etf_snapshot(
    ticker: str,
    bars: list[dict[str, Any]],
) -> tuple[str, float, float, str] | None:
    """Fetch official MarketCap and PreviousClose from Nasdaq Summary API for QQQ/QQQM."""
    if not bars:
        return None
    url = f"https://api.nasdaq.com/api/quote/{ticker.upper()}/summary?assetclass=etf"
    resp = _request_with_fallback(
        url,
        timeout=20,
        retries=2,
        extra_headers={
            "Accept": "application/json, text/plain, */*",
            "Referer": "https://www.nasdaq.com/",
        },
    )
    if resp is None:
        return None
    try:
        payload = resp.json()
        summary = payload["data"]["summaryData"]
        market_cap = _to_float_cell(summary.get("MarketCap", {}).get("value"))
        prev_close = _to_float_cell(summary.get("PreviousClose", {}).get("value"))
    except Exception:
        return None

    if not market_cap or market_cap <= 0 or not prev_close or prev_close <= 0:
        return None

    # Match Nasdaq PreviousClose to the nearest recent Yahoo bar within 0.5% to anchor as_of_date
    best_bar: dict[str, Any] | None = None
    best_err = 1.0
    for b in bars[-5:]:
        close_px = b.get("close") or 0.0
        if close_px <= 0:
            continue
        err = abs(close_px - prev_close) / prev_close
        if err <= 0.005 and err < best_err:
            best_err = err
            best_bar = b

    if best_bar is None:
        return None

    as_of_date = best_bar["trade_date"]
    shares = market_cap / prev_close
    return as_of_date, round(shares / 10_000.0, 4), round(market_cap / 1_000_000.0, 2), "nasdaq"


def _fetch_official_snapshot(
    ticker: str,
    bars: list[dict[str, Any]],
) -> tuple[str, float, float, str] | None:
    """Dispatch non-SPDR US tickers to their official issuer/exchange daily snapshot endpoint."""
    t = ticker.upper()
    if t in ISHARES_URLS:
        return _fetch_ishares_latest_snapshot(t, bars)
    if t == "SMH":
        return _fetch_vaneck_smh_snapshot(bars)
    if t == "ARKK":
        return _fetch_arkk_snapshot(bars)
    if t in NASDAQ_SUMMARY_TICKERS:
        return _fetch_nasdaq_etf_snapshot(t, bars)
    return None


def _compute_snapshot_flow_m(
    snap_date: str,
    snap_shares_wan: float,
    prior_by_date: dict[str, tuple[float, float]] | None,
) -> float | None:
    """Compute daily net flow ($M) from consecutive official shares snapshots with sanity guards."""
    if not prior_by_date or snap_shares_wan <= 0:
        return None
    prev_dates = [d for d in prior_by_date if d < snap_date]
    if not prev_dates:
        return None
    prev_d = max(prev_dates)
    prev_sh, prev_px = prior_by_date[prev_d]
    try:
        day_gap = (dt.date.fromisoformat(snap_date) - dt.date.fromisoformat(prev_d)).days
    except ValueError:
        return None
    if day_gap <= 0 or day_gap > 5 or prev_sh <= 0 or prev_px <= 0:
        return None
    if abs(snap_shares_wan - prev_sh) / prev_sh > 0.20:
        return None
    return round((snap_shares_wan - prev_sh) * prev_px / 100.0, 4)


def _fetch_single_us_etf(
    etf: dict[str, Any],
    lookback_days: int,
    prior_official: dict[str, tuple[float, float]] | None = None,
) -> tuple[str, list[dict[str, Any]], float]:
    """Fetch price bars and ETFdb flow series (with official issuer shares fallbacks) for a US ETF."""
    code = etf["code"]
    bars = _fetch_yahoo_bars(code, range_str="6mo")
    bars = bars[-lookback_days:] if len(bars) > lookback_days else bars
    flows_map, latest_aum = _fetch_etfdb_flows_and_aum(code, lookback_points=lookback_days + 20)
    shares_map_wan: dict[str, float] = {}
    shares_sources_map: dict[str, str] = {}
    snap_date: str | None = None

    if not flows_map:
        ticker = code.upper()
        if ticker in SSGA_TICKERS:
            flows_map, latest_aum, shares_map_wan = _fetch_ssga_flows_and_aum(
                code, lookback_points=lookback_days + 20
            )
            for d in shares_map_wan:
                shares_sources_map[d] = "ssga"
        else:
            snap = _fetch_official_snapshot(ticker, bars)
            if snap is not None:
                snap_date, snap_shares_wan, snap_aum, snap_src = snap
                shares_map_wan[snap_date] = snap_shares_wan
                shares_sources_map[snap_date] = snap_src
                if snap_aum > 0:
                    latest_aum = snap_aum
                computed_flow = _compute_snapshot_flow_m(snap_date, snap_shares_wan, prior_official)
                if computed_flow is not None:
                    flows_map[snap_date] = computed_flow

    bar_dates = {b["trade_date"] for b in bars}
    latest_bar_date = bars[-1]["trade_date"] if bars else ""
    aum_date = snap_date if (snap_date and snap_date in bar_dates) else latest_bar_date
    rows: list[dict[str, Any]] = []

    for b in bars:
        d = b["trade_date"]
        flow_m = flows_map.get(d)
        aum_val = latest_aum if (d == aum_date and latest_aum > 0) else None
        if d in shares_map_wan:
            shares_val: float | None = shares_map_wan[d]
            shares_src: str | None = shares_sources_map.get(d)
        elif aum_val and b["close"] > 0 and not shares_map_wan:
            shares_val = round(latest_aum * 100.0 / b["close"], 4)
            shares_src = "approx"
        else:
            shares_val = None
            shares_src = None
        rows.append(
            {
                "market": "US",
                "code": code,
                "trade_date": d,
                "close": b["close"],
                "pct_chg": b["pct_chg"],
                "volume": b["volume"],
                "amount": b["amount"],
                "nav": b["close"],
                "shares": shares_val,
                "share_chg": round(flow_m * 100.0 / b["close"], 4) if (flow_m is not None and b["close"] > 0) else None,
                "net_flow": flow_m,
                "aum": aum_val,
                "shares_source": shares_src,
            }
        )

    # Also ensure any valid non-zero flow date or official snapshot date missing from Yahoo bars
    # is preserved while skipping non-trading holiday zero-flow placeholders (e.g. 2026-11-26)
    extra_dates = {d for d, f in flows_map.items() if abs(f) >= 1e-6} | set(shares_map_wan.keys())
    for d in sorted(extra_dates):
        if d not in bar_dates and bars and d >= bars[0]["trade_date"]:
            rows.append(
                {
                    "market": "US",
                    "code": code,
                    "trade_date": d,
                    "close": None,
                    "pct_chg": None,
                    "volume": None,
                    "amount": None,
                    "nav": None,
                    "shares": shares_map_wan.get(d),
                    "share_chg": None,
                    "net_flow": flows_map.get(d),
                    "aum": latest_aum if (d == snap_date and latest_aum > 0) else None,
                    "shares_source": shares_sources_map.get(d),
                }
            )

    return code, rows, latest_aum


def _seed_us_history_from_file() -> int:
    """Load repository baseline US ETF flow history to fill empty slots without overwriting newer data."""
    if not US_HISTORY_SEED_PATH.exists():
        return 0
    try:
        payload = json.loads(US_HISTORY_SEED_PATH.read_text(encoding="utf-8"))
    except Exception:
        return 0
    if not isinstance(payload, dict):
        return 0

    raw_rows = payload.get("rows") or []
    seed_rows: list[dict[str, Any]] = []
    for r in raw_rows:
        if not isinstance(r, dict):
            continue
        code = str(r.get("code") or "").strip().upper()
        trade_date = str(r.get("trade_date") or "").strip()
        if not code or not trade_date:
            continue
        seed_rows.append({"market": "US", **r, "code": code, "trade_date": trade_date})

    inserted = seed_etf_daily_missing(seed_rows) if seed_rows else 0
    latest_aum_map = payload.get("latest_aum") or {}
    if isinstance(latest_aum_map, dict):
        for code, val in latest_aum_map.items():
            try:
                num = float(val)
            except (TypeError, ValueError):
                continue
            if num > 0:
                seed_etf_latest_aum_missing("US", str(code).upper(), num)
    return inserted


def _backfill_us_history_from_live_api(etf_codes: list[str]) -> int:
    """Backfill missing non-SPDR US ETF history from the public endpoint when CI cache lacks recent rows."""
    candidates = [c for c in etf_codes if c.upper() not in SSGA_TICKERS]
    if not candidates:
        return 0

    cutoff_recent = (dt.date.today() - dt.timedelta(days=14)).strftime("%Y-%m-%d")
    need_backfill: list[str] = []
    placeholders = ",".join("?" for _ in candidates)
    with get_conn() as conn:
        stats_rows = conn.execute(
            f"""
            SELECT code,
                   SUM(CASE WHEN net_flow IS NOT NULL THEN 1 ELSE 0 END) AS flow_cnt,
                   MAX(CASE WHEN net_flow IS NOT NULL THEN trade_date ELSE '' END) AS max_flow_date
            FROM etf_daily
            WHERE market = 'US' AND code IN ({placeholders})
            GROUP BY code
            """,
            candidates,
        ).fetchall()
        stats_map = {r["code"]: (int(r["flow_cnt"] or 0), str(r["max_flow_date"] or "")) for r in stats_rows}

    for code in candidates:
        flow_cnt, max_d = stats_map.get(code, (0, ""))
        if flow_cnt < 30 or max_d < cutoff_recent:
            need_backfill.append(code)

    if not need_backfill:
        return 0

    base_url = os.getenv("ROOFTOP_SEED_BASE_URL", "https://flow.rooftopquant.com").rstrip("/")
    all_rows: list[dict[str, Any]] = []
    for code in need_backfill:
        url = f"{base_url}/api/v1/etf-flow/etf/US/{urllib.parse.quote(code)}"
        resp = _request_with_fallback(url, timeout=10, retries=1)
        if resp is None:
            continue
        try:
            data = resp.json()
        except Exception:
            continue
        meta_aum = _to_float_cell((data.get("meta") or {}).get("latest_aum"))
        if meta_aum and meta_aum > 0:
            seed_etf_latest_aum_missing("US", code, meta_aum)
        for h in data.get("history") or []:
            if not isinstance(h, dict):
                continue
            d_str = str(h.get("trade_date") or "").strip()
            if not d_str:
                continue
            if h.get("net_flow") is None and h.get("shares") is None:
                continue
            all_rows.append(
                {
                    "market": "US",
                    "code": code,
                    "trade_date": d_str,
                    "close": h.get("close"),
                    "pct_chg": h.get("pct_chg"),
                    "volume": h.get("volume"),
                    "amount": h.get("amount"),
                    "nav": h.get("nav"),
                    "shares": h.get("shares"),
                    "share_chg": h.get("share_chg"),
                    "net_flow": h.get("net_flow"),
                    "aum": h.get("aum"),
                    "shares_source": h.get("shares_source"),
                }
            )
    return seed_etf_daily_missing(all_rows) if all_rows else 0


def sync_us_data(lookback_days: int = 85, target_codes: list[str] | None = None) -> dict[str, Any]:
    """Synchronize US benchmark indices, ETF prices, official issuer/ETFdb flows ($M), and AUM."""
    init_db()
    _seed_us_history_from_file()
    universe = load_universe()
    us_cfg = universe["US"]
    indices = us_cfg["indices"]
    all_etfs = us_cfg["etfs"]
    if target_codes:
        target_set = set(target_codes)
        etfs = [e for e in all_etfs if e["code"] in target_set]
    else:
        etfs = all_etfs

    _backfill_us_history_from_live_api([e["code"] for e in etfs])

    # 1. Fetch US benchmark indices
    index_rows: list[dict[str, Any]] = []
    for idx in indices:
        bars = _fetch_yahoo_bars(idx["code"], range_str="6mo")
        bars = bars[-lookback_days:] if len(bars) > lookback_days else bars
        for b in bars:
            index_rows.append(
                {
                    "market": "US",
                    "code": idx["code"],
                    "name": idx["name"],
                    "trade_date": b["trade_date"],
                    "open": b["open"],
                    "high": b["high"],
                    "low": b["low"],
                    "close": b["close"],
                    "pct_chg": b["pct_chg"],
                    "amount": b["amount"],
                }
            )
    upsert_index_daily(index_rows)

    # Load prior official issuer shares before spawning worker threads for delta flow calculation
    prior_official: dict[str, dict[str, tuple[float, float]]] = {}
    placeholders = ",".join("?" for _ in OFFICIAL_SHARES_SOURCES)
    with get_conn() as conn:
        rows_prev = conn.execute(
            f"""
            SELECT code, trade_date, shares, COALESCE(nav, close) AS px
            FROM etf_daily
            WHERE market = 'US'
              AND shares IS NOT NULL AND shares > 0
              AND COALESCE(nav, close) IS NOT NULL AND COALESCE(nav, close) > 0
              AND shares_source IN ({placeholders})
            ORDER BY code, trade_date ASC
            """,
            OFFICIAL_SHARES_SOURCES,
        ).fetchall()
        for r in rows_prev:
            prior_official.setdefault(r["code"], {})[r["trade_date"]] = (
                float(r["shares"]),
                float(r["px"]),
            )

    # 2. Concurrently fetch ETF bars & flows/shares with polite worker pool
    all_etf_rows: list[dict[str, Any]] = []
    aum_updates: list[tuple[str, float]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as executor:
        futures = {
            executor.submit(
                _fetch_single_us_etf,
                etf,
                lookback_days,
                prior_official.get(etf["code"]),
            ): etf["code"]
            for etf in etfs
        }
        for fut in concurrent.futures.as_completed(futures):
            code, rows, latest_aum = fut.result()
            all_etf_rows.extend(rows)
            if latest_aum > 0:
                aum_updates.append((code, latest_aum))

    upsert_etf_daily(all_etf_rows)
    for code, aum_val in aum_updates:
        update_etf_latest_aum("US", code, aum_val)

    with get_conn() as conn:
        # Purge legacy non-trading holiday zero-flow ghost rows (e.g., 2026-11-26)
        conn.execute(
            """
            DELETE FROM etf_daily
            WHERE market = 'US' AND close IS NULL
              AND shares_source IS NULL
              AND (net_flow IS NULL OR ABS(net_flow) < 1e-6)
            """
        )
        row_price = conn.execute(
            "SELECT MAX(trade_date) AS d FROM index_daily WHERE market = 'US'"
        ).fetchone()
        row_flow = conn.execute(
            "SELECT MAX(trade_date) AS d FROM etf_daily WHERE market = 'US' AND net_flow IS NOT NULL"
        ).fetchone()
        latest_price_date = row_price["d"] if row_price and row_price["d"] else ""
        latest_flow_date = row_flow["d"] if row_flow and row_flow["d"] else ""

    msg = f"Synced {len(etfs)} US ETFs and {len(indices)} indices."
    log_sync("US", "ok", msg, latest_price_date, latest_flow_date)
    return {
        "market": "US",
        "status": "ok",
        "message": msg,
        "etf_count": len(etfs),
        "latest_price_date": latest_price_date,
        "latest_flow_date": latest_flow_date,
    }
