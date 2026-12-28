"""Long-horizon national-team (core broad CN ETF) history backfill, incremental merge, and payload builder."""

from __future__ import annotations

import concurrent.futures
import datetime as dt
import json
from pathlib import Path
from typing import Any

import requests

from backend.db import BASE_DIR, get_conn, load_universe
from backend.fetcher_cn import (
    _create_direct_session,
    _fetch_eastmoney_nav,
    _fetch_kline_bars,
    _fetch_sse_shares_for_date,
    _fetch_szse_shares_history,
    _infer_cn_prefix,
)

ARCHIVE_PATH = BASE_DIR / "data" / "national_team_history.json"
DEFAULT_START_DATE = "2023-10-09"
DEFAULT_BASE_DATE = "2023-10-20"  # Last trading day before Huijin's 2023-10-23 ETF purchase announcement

MILESTONES: list[dict[str, str]] = [
    {"date": "2023-10-23", "label_zh": "汇金首宣增持ETF", "label_en": "Huijin ETF Buy Ann."},
    {"date": "2024-02-06", "label_zh": "汇金扩大增持范围", "label_en": "Huijin Expands Buying"},
    {"date": "2024-09-24", "label_zh": "924政策拐点", "label_en": "924 Policy Pivot"},
    {"date": "2025-04-07", "label_zh": "汇金再宣坚定增持", "label_en": "Huijin Reaffirms Buying"},
]


def _get_national_team_etfs() -> list[dict[str, Any]]:
    """Return CN ETFs marked national_team_core=true from etf_universe.json."""
    universe = load_universe()
    return [
        e for e in universe.get("CN", {}).get("etfs", []) if bool(e.get("national_team_core"))
    ]


def _load_archive_raw(path: Path = ARCHIVE_PATH) -> dict[str, Any]:
    """Load persisted national-team history archive if present."""
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _fetch_remote_nt_history(seed_url: str | None) -> dict[str, Any]:
    """Fetch existing nt_history from deployed Worker to keep long history unbroken across CI runs."""
    if not seed_url:
        return {}
    url = f"{seed_url.rstrip('/')}/api/v1/etf-flow/national-team/history"
    try:
        resp = requests.get(
            url,
            headers={"User-Agent": "RooftopETFSync/1.7"},
            timeout=20,
        )
        if resp.status_code == 200:
            data = resp.json()
            if isinstance(data, dict) and data.get("dates") and data.get("etfs"):
                return data
    except Exception:
        pass
    return {}


def _iter_date_chunks(start_date: str, end_date: str, step_days: int = 150) -> list[tuple[str, str]]:
    """Split [start_date, end_date] into chunks safe for SZSE Excel export limits."""
    cur = dt.date.fromisoformat(start_date)
    end = dt.date.fromisoformat(end_date)
    out: list[tuple[str, str]] = []
    while cur <= end:
        nxt = min(end, cur + dt.timedelta(days=step_days - 1))
        out.append((cur.isoformat(), nxt.isoformat()))
        cur = nxt + dt.timedelta(days=1)
    return out


def _payload_to_row_maps(payload: dict[str, Any]) -> tuple[
    dict[str, dict[str, float]],
    dict[str, dict[str, dict[str, float | None]]],
]:
    """Convert columnar nt_history payload into mutable per-date maps for merging."""
    idx_map: dict[str, dict[str, float]] = {}
    etf_map: dict[str, dict[str, dict[str, float | None]]] = {}
    dates = payload.get("dates") or []
    hs300 = payload.get("hs300") or []
    sh_idx = payload.get("sh_index") or []
    for i, d in enumerate(dates):
        idx_map[d] = {
            "hs300": float(hs300[i]) if i < len(hs300) and hs300[i] is not None else 0.0,
            "sh_index": float(sh_idx[i]) if i < len(sh_idx) and sh_idx[i] is not None else 0.0,
        }
    for e in payload.get("etfs") or []:
        code = str(e.get("code", "")).strip()
        if not code:
            continue
        cmap = etf_map.setdefault(code, {})
        closes = e.get("close") or []
        navs = e.get("nav") or []
        shares = e.get("shares") or []
        for i, d in enumerate(dates):
            c_v = closes[i] if i < len(closes) else None
            n_v = navs[i] if i < len(navs) else None
            s_v = shares[i] if i < len(shares) else None
            if c_v is not None or n_v is not None or s_v is not None:
                cmap[d] = {
                    "close": float(c_v) if c_v is not None else None,
                    "nav": float(n_v) if n_v is not None else None,
                    "shares": float(s_v) if s_v is not None else None,
                }
    return idx_map, etf_map


def _merge_sqlite_recent(
    idx_map: dict[str, dict[str, float]],
    etf_map: dict[str, dict[str, dict[str, float | None]]],
    nt_codes: set[str],
    start_date: str = DEFAULT_START_DATE,
) -> None:
    """Overlay latest SQLite index_daily and etf_daily rows onto the long-history maps."""
    try:
        with get_conn() as conn:
            idx_rows = conn.execute(
                """
                SELECT code, trade_date, close
                FROM index_daily
                WHERE market = 'CN' AND code IN ('000300', '000001') AND trade_date >= ?
                ORDER BY trade_date ASC
                """,
                (start_date,),
            ).fetchall()
            for r in idx_rows:
                d = r["trade_date"]
                entry = idx_map.setdefault(d, {"hs300": 0.0, "sh_index": 0.0})
                if r["code"] == "000300" and r["close"]:
                    entry["hs300"] = float(r["close"])
                elif r["code"] == "000001" and r["close"]:
                    entry["sh_index"] = float(r["close"])

            if not nt_codes:
                return
            placeholders = ",".join("?" for _ in nt_codes)
            etf_rows = conn.execute(
                f"""
                SELECT code, trade_date, close, nav, shares
                FROM etf_daily
                WHERE market = 'CN' AND code IN ({placeholders}) AND trade_date >= ?
                ORDER BY trade_date ASC
                """,
                (*sorted(nt_codes), start_date),
            ).fetchall()
            for r in etf_rows:
                code = str(r["code"])
                d = r["trade_date"]
                cmap = etf_map.setdefault(code, {})
                cur = cmap.setdefault(d, {"close": None, "nav": None, "shares": None})
                if r["close"] is not None and float(r["close"]) > 0:
                    cur["close"] = float(r["close"])
                if r["nav"] is not None and float(r["nav"]) > 0:
                    cur["nav"] = float(r["nav"])
                if r["shares"] is not None and float(r["shares"]) > 0:
                    cur["shares"] = float(r["shares"])
    except Exception:
        # SQLite may be uninitialized in read-only environments; keep archive data intact
        return


def _compile_columnar_payload(
    idx_map: dict[str, dict[str, float]],
    etf_map: dict[str, dict[str, dict[str, float | None]]],
    nt_etfs: list[dict[str, Any]],
    start_date: str = DEFAULT_START_DATE,
    base_date: str = DEFAULT_BASE_DATE,
) -> dict[str, Any]:
    """Build split-adjusted columnar JSON payload with precomputed full-horizon summary."""
    dates = sorted(d for d in idx_map.keys() if d >= start_date and idx_map[d].get("hs300", 0) > 0)
    if not dates:
        return {}

    hs300_arr = [round(float(idx_map[d].get("hs300") or 0.0), 2) for d in dates]
    sh_arr = [round(float(idx_map[d].get("sh_index") or 0.0), 2) for d in dates]

    # Resolve effective base_date index (on or immediately before DEFAULT_BASE_DATE)
    base_idx = 0
    for i, d in enumerate(dates):
        if d <= base_date:
            base_idx = i
        else:
            break
    eff_base_date = dates[base_idx]

    etf_entries: list[dict[str, Any]] = []
    for meta in nt_etfs:
        code = str(meta["code"])
        cmap = etf_map.get(code, {})
        n = len(dates)

        raw_close: list[float | None] = [None] * n
        raw_nav: list[float | None] = [None] * n
        raw_shares: list[float | None] = [None] * n

        # Forward-fill occasional single-day missing quotes/shares while preserving true nulls before listing
        last_close: float | None = None
        last_nav: float | None = None
        last_shares: float | None = None
        for i, d in enumerate(dates):
            row = cmap.get(d) or {}
            c_v = row.get("close")
            n_v = row.get("nav")
            s_v = row.get("shares")
            if c_v is not None and c_v > 0:
                last_close = round(float(c_v), 4)
            if n_v is not None and n_v > 0:
                last_nav = round(float(n_v), 4)
            elif c_v is not None and c_v > 0 and last_nav is None:
                last_nav = round(float(c_v), 4)
            if s_v is not None and s_v > 0:
                last_shares = round(float(s_v), 2)

            raw_close[i] = last_close
            raw_nav[i] = last_nav if last_nav is not None else last_close
            raw_shares[i] = last_shares

        # Detect ETF share split / reverse-split events where shares jump inversely with NAV
        # while total AUM remains nearly continuous (e.g., 2:1 split -> shares x2, NAV /2).
        split_events: list[dict[str, Any]] = []
        step_factors = [1.0] * n
        for i in range(1, n):
            ps, cs = raw_shares[i - 1], raw_shares[i]
            pn, cn = raw_nav[i - 1], raw_nav[i]
            if ps and cs and pn and cn and ps > 0 and pn > 0 and cn > 0:
                sh_ratio = cs / ps
                nav_inv_ratio = pn / cn
                if (sh_ratio >= 1.45 or sh_ratio <= 0.68) and abs(sh_ratio / nav_inv_ratio - 1.0) <= 0.12:
                    # Snap to clean standard split/consolidation ratios (e.g., 0.5, 2.0, 0.25, 4.0) when close
                    factor = round(nav_inv_ratio, 4)
                    for clean_r in (0.2, 0.25, 1.0 / 3.0, 0.5, 2.0, 3.0, 4.0, 5.0):
                        if abs(nav_inv_ratio / clean_r - 1.0) <= 0.03:
                            factor = round(clean_r, 6)
                            break
                    step_factors[i] = factor
                    split_events.append({
                        "date": dates[i],
                        "factor": factor,
                        "shares_ratio": round(sh_ratio, 4),
                        "nav_inv_ratio": round(nav_inv_ratio, 4),
                    })

        # Compute backward cumulative factor to express historical shares in today's unit basis
        cum_to_latest = [1.0] * n
        running = 1.0
        for i in range(n - 1, -1, -1):
            cum_to_latest[i] = running
            if step_factors[i] != 1.0:
                running *= step_factors[i]

        adj_shares: list[float | None] = [
            round(raw_shares[i] * cum_to_latest[i], 2) if raw_shares[i] is not None else None
            for i in range(n)
        ]

        net_flow: list[float] = [0.0] * n
        aum: list[float] = [0.0] * n
        for i in range(n):
            cs = raw_shares[i]
            cn = raw_nav[i]
            if cs is not None and cn is not None:
                aum[i] = round(cs * cn / 10000.0, 2)
            if i > 0:
                ps = raw_shares[i - 1]
                pn = raw_nav[i - 1]
                if cs is not None and ps is not None and cn is not None:
                    eff_prev_shares = ps * step_factors[i]
                    eff_price = cn if step_factors[i] != 1.0 else (pn or cn)
                    net_flow[i] = round((cs - eff_prev_shares) * eff_price / 10000.0, 3)

        etf_entries.append({
            "code": code,
            "name": meta["name"],
            "cluster_name": meta.get("cluster_name", ""),
            "exchange": meta.get("exchange", ""),
            "split_events": split_events,
            "close": raw_close,
            "nav": raw_nav,
            "shares": raw_shares,
            "adj_shares": adj_shares,
            "net_flow": net_flow,
            "aum": aum,
        })

    # Precompute full-horizon (base_date -> latest) summary for quick inspection & validation
    last_i = len(dates) - 1
    total_net_buy = 0.0
    gross_buy_yi = 0.0
    gross_sell_yi = 0.0
    est_holding_mv = 0.0
    total_aum_latest = 0.0
    total_base_shares_yi = 0.0
    total_latest_shares_yi = 0.0
    pos_w_num = 0.0
    pos_w_den = 0.0
    neg_w_num = 0.0
    neg_w_den = 0.0

    daily_pool_flow = [0.0] * len(dates)
    for e in etf_entries:
        b_sh = e["adj_shares"][base_idx] or 0.0
        l_sh = e["adj_shares"][last_i] or 0.0
        l_nav = e["nav"][last_i] or 0.0
        total_base_shares_yi += b_sh / 10000.0
        total_latest_shares_yi += l_sh / 10000.0
        total_aum_latest += e["aum"][last_i] or 0.0
        delta_sh = max(0.0, l_sh - b_sh)
        est_holding_mv += delta_sh * l_nav / 10000.0
        for i in range(base_idx + 1, len(dates)):
            f = e["net_flow"][i]
            daily_pool_flow[i] += f
            total_net_buy += f

    for i in range(base_idx + 1, len(dates)):
        f = daily_pool_flow[i]
        if f > 0:
            gross_buy_yi += f
            if hs300_arr[i] > 0:
                pos_w_num += f * hs300_arr[i]
                pos_w_den += f
        elif f < 0:
            gross_sell_yi += abs(f)
            if hs300_arr[i] > 0:
                neg_w_num += abs(f) * hs300_arr[i]
                neg_w_den += abs(f)

    est_total_gain = est_holding_mv - total_net_buy

    return {
        "schema_version": 1,
        "updated_at": dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "start_date": dates[0],
        "end_date": dates[-1],
        "base_date": eff_base_date,
        "base_idx": base_idx,
        "trading_days": len(dates),
        "etf_count": len(etf_entries),
        "milestones": [m for m in MILESTONES if dates[0] <= m["date"] <= dates[-1]],
        "summary_since_base": {
            "base_date": eff_base_date,
            "end_date": dates[-1],
            "cum_net_buy_yi": round(total_net_buy, 2),
            "gross_buy_yi": round(gross_buy_yi, 2),
            "gross_sell_yi": round(gross_sell_yi, 2),
            "est_holding_value_yi": round(est_holding_mv, 2),
            "est_total_gain_yi": round(est_total_gain, 2),
            "pool_total_aum_yi": round(total_aum_latest, 2),
            "base_shares_yi_units": round(total_base_shares_yi, 2),
            "latest_shares_yi_units": round(total_latest_shares_yi, 2),
            "net_added_shares_yi_units": round(total_latest_shares_yi - total_base_shares_yi, 2),
            "weighted_hs300_anchor": round(pos_w_num / pos_w_den, 2) if pos_w_den > 0 else None,
            "weighted_sell_hs300_anchor": round(neg_w_num / neg_w_den, 2) if neg_w_den > 0 else None,
        },
        "dates": dates,
        "hs300": hs300_arr,
        "sh_index": sh_arr,
        "etfs": etf_entries,
    }


def backfill_national_team_history(
    start_date: str = DEFAULT_START_DATE,
    max_workers: int = 6,
    save_archive: bool = True,
) -> dict[str, Any]:
    """One-time or incremental backfill of all national-team core CN ETFs since start_date."""
    nt_etfs = _get_national_team_etfs()
    nt_codes = {e["code"] for e in nt_etfs}
    existing = _load_archive_raw()
    idx_map, etf_map = _payload_to_row_maps(existing) if existing else ({}, {})

    session = _create_direct_session()

    # 1. Fetch CSI 300 & SSE Composite long K-line (up to 1000 trading days, covers 2023-01+)
    hs300_bars = _fetch_kline_bars(session, "sh000300", datalen=1000)
    sh_bars = _fetch_kline_bars(session, "sh000001", datalen=1000)
    for b in hs300_bars:
        d = b["trade_date"]
        if d >= start_date:
            idx_map.setdefault(d, {"hs300": 0.0, "sh_index": 0.0})["hs300"] = float(b["close"])
    for b in sh_bars:
        d = b["trade_date"]
        if d >= start_date:
            idx_map.setdefault(d, {"hs300": 0.0, "sh_index": 0.0})["sh_index"] = float(b["close"])

    trade_dates = sorted(d for d in idx_map.keys() if d >= start_date and idx_map[d].get("hs300", 0) > 0)
    if not trade_dates:
        raise RuntimeError("Failed to fetch CSI 300 trading dates for national-team backfill.")
    end_date = trade_dates[-1]

    # 2. Fetch K-line & full Eastmoney NAV for each core ETF
    sse_codes: set[str] = set()
    szse_codes: list[str] = []
    for meta in nt_etfs:
        code = meta["code"]
        exchange = meta.get("exchange", "SSE")
        if exchange == "SSE":
            sse_codes.add(code)
        else:
            szse_codes.append(code)
        prefix = _infer_cn_prefix(code, exchange)
        bars = _fetch_kline_bars(session, f"{prefix}{code}", datalen=1000)
        nav_map = _fetch_eastmoney_nav(session, code)
        cmap = etf_map.setdefault(code, {})
        for b in bars:
            d = b["trade_date"]
            if d < start_date:
                continue
            row = cmap.setdefault(d, {"close": None, "nav": None, "shares": None})
            row["close"] = float(b["close"])
            if d in nav_map and nav_map[d] > 0:
                row["nav"] = float(nav_map[d])
        for d, nv in nav_map.items():
            if start_date <= d <= end_date and nv > 0:
                row = cmap.setdefault(d, {"close": None, "nav": None, "shares": None})
                row["nav"] = float(nv)

    # 3. Fetch SSE shares for missing dates (always recheck last 5 trading days)
    recent_recheck = set(trade_dates[-5:])
    missing_sse_dates: list[str] = []
    for d in trade_dates:
        if d in recent_recheck:
            missing_sse_dates.append(d)
            continue
        have = sum(1 for c in sse_codes if (etf_map.get(c, {}).get(d) or {}).get("shares"))
        if have < len(sse_codes):
            missing_sse_dates.append(d)

    print(
        f"[NT-Backfill] Dates={len(trade_dates)} ({trade_dates[0]}..{end_date}), "
        f"SSE dates to fetch={len(missing_sse_dates)}, SZSE codes={szse_codes}",
        flush=True,
    )

    if missing_sse_dates:
        def _fetch_one_sse(d_str: str) -> tuple[str, dict[str, float]]:
            s_local = _create_direct_session()
            return d_str, _fetch_sse_shares_for_date(s_local, d_str, sse_codes)

        done_cnt = 0
        with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as pool:
            for d_str, sh_map in pool.map(_fetch_one_sse, missing_sse_dates):
                done_cnt += 1
                for c, val in sh_map.items():
                    etf_map.setdefault(c, {}).setdefault(
                        d_str, {"close": None, "nav": None, "shares": None}
                    )["shares"] = float(val)
                if done_cnt % 100 == 0 or done_cnt == len(missing_sse_dates):
                    print(f"[NT-Backfill] SSE progress: {done_cnt}/{len(missing_sse_dates)}", flush=True)

    # 4. Fetch SZSE shares in 150-day chunks
    for code in szse_codes:
        cmap = etf_map.setdefault(code, {})
        for c_start, c_end in _iter_date_chunks(start_date, end_date, step_days=150):
            # Skip chunks already fully populated except the latest chunk
            chunk_dates = [d for d in trade_dates if c_start <= d <= c_end]
            if c_end != end_date and chunk_dates:
                have = sum(1 for d in chunk_dates if (cmap.get(d) or {}).get("shares"))
                if have >= len(chunk_dates):
                    continue
            sh_hist = _fetch_szse_shares_history(session, code, c_start, c_end)
            for d_str, val in sh_hist.items():
                if d_str >= start_date:
                    cmap.setdefault(d_str, {"close": None, "nav": None, "shares": None})["shares"] = float(val)

    # 5. Merge any newer SQLite rows and compile final columnar payload
    _merge_sqlite_recent(idx_map, etf_map, nt_codes, start_date=start_date)
    payload = _compile_columnar_payload(idx_map, etf_map, nt_etfs, start_date=start_date)

    if save_archive and payload:
        ARCHIVE_PATH.parent.mkdir(parents=True, exist_ok=True)
        ARCHIVE_PATH.write_text(
            json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        print(
            f"[NT-Backfill] Saved {ARCHIVE_PATH} ({ARCHIVE_PATH.stat().st_size / 1024:.1f} KB), "
            f"summary={payload.get('summary_since_base')}",
            flush=True,
        )

    return payload


def build_national_team_payload(remote_seed_url: str | None = None) -> dict[str, Any]:
    """Merge Git archive + optional remote KV archive + latest SQLite rows into nt_history payload."""
    nt_etfs = _get_national_team_etfs()
    nt_codes = {e["code"] for e in nt_etfs}

    idx_map: dict[str, dict[str, float]] = {}
    etf_map: dict[str, dict[str, dict[str, float | None]]] = {}

    # Layer 1: Git base archive (2023-10 -> snapshot date)
    base_archive = _load_archive_raw()
    if base_archive:
        b_idx, b_etf = _payload_to_row_maps(base_archive)
        idx_map.update(b_idx)
        for c, cmap in b_etf.items():
            etf_map.setdefault(c, {}).update(cmap)

    # Layer 2: Live deployed nt_history (prevents any gap if CI runs months after archive commit)
    remote_archive = _fetch_remote_nt_history(remote_seed_url)
    if remote_archive:
        r_idx, r_etf = _payload_to_row_maps(remote_archive)
        for d, vals in r_idx.items():
            cur = idx_map.setdefault(d, {"hs300": 0.0, "sh_index": 0.0})
            if vals.get("hs300"):
                cur["hs300"] = vals["hs300"]
            if vals.get("sh_index"):
                cur["sh_index"] = vals["sh_index"]
        for c, cmap in r_etf.items():
            dst = etf_map.setdefault(c, {})
            for d, vals in cmap.items():
                cur = dst.setdefault(d, {"close": None, "nav": None, "shares": None})
                for k in ("close", "nav", "shares"):
                    if vals.get(k) is not None:
                        cur[k] = vals[k]

    # Layer 3: Local SQLite latest sync rows (highest priority for recent days)
    _merge_sqlite_recent(idx_map, etf_map, nt_codes, start_date=DEFAULT_START_DATE)

    return _compile_columnar_payload(idx_map, etf_map, nt_etfs, start_date=DEFAULT_START_DATE)


if __name__ == "__main__":
    backfill_national_team_history()
