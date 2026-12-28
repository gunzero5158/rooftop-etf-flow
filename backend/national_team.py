"""Long-horizon (since Oct 2023) history backfill, split calibration, and incremental merge
for all monitored CN ETFs (62 ETFs -> cn_all_history) and National Team core pool (9 ETFs -> nt_history).
"""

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

CN_ALL_ARCHIVE_PATH = BASE_DIR / "data" / "cn_all_history.json"
NT_ARCHIVE_PATH = BASE_DIR / "data" / "national_team_history.json"
ARCHIVE_PATH = NT_ARCHIVE_PATH  # Backward-compatible alias
DEFAULT_START_DATE = "2023-10-09"
DEFAULT_BASE_DATE = "2023-10-20"  # Last trading day before Huijin's 2023-10-23 ETF purchase announcement

MILESTONES: list[dict[str, str]] = [
    {"date": "2023-10-23", "label_zh": "汇金首宣增持ETF", "label_en": "Huijin ETF Buy Ann."},
    {"date": "2024-02-06", "label_zh": "汇金扩大增持范围", "label_en": "Huijin Expands Buying"},
    {"date": "2024-09-24", "label_zh": "924政策拐点", "label_en": "924 Policy Pivot"},
    {"date": "2025-04-07", "label_zh": "汇金再宣坚定增持", "label_en": "Huijin Reaffirms Buying"},
]


def _get_all_cn_etfs() -> list[dict[str, Any]]:
    """Return all CN ETFs configured in etf_universe.json."""
    universe = load_universe()
    return list(universe.get("CN", {}).get("etfs", []))


def _get_national_team_etfs() -> list[dict[str, Any]]:
    """Return CN ETFs marked national_team_core=true from etf_universe.json."""
    return [e for e in _get_all_cn_etfs() if bool(e.get("national_team_core"))]


def _load_archive_raw(path: Path) -> dict[str, Any]:
    """Load persisted JSON history archive if present."""
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _fetch_remote_history(seed_url: str | None, endpoint_path: str) -> dict[str, Any]:
    """Fetch existing long-horizon history from deployed Worker so CI stays unbroken."""
    if not seed_url:
        return {}
    url = f"{seed_url.rstrip('/')}{endpoint_path}"
    try:
        resp = requests.get(
            url,
            headers={"User-Agent": "RooftopETFSync/1.8"},
            timeout=25,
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
    """Convert columnar history payload into mutable per-date maps for merging."""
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
        # Prefer raw unadjusted shares if present; otherwise unscale adj_shares via split_events
        shares = e.get("shares")
        if shares is None:
            adj_sh = e.get("adj_shares") or []
            split_events = e.get("split_events") or []
            if split_events and adj_sh:
                # Reconstruct raw shares by dividing out cumulative forward split factors
                step_f = {ev["date"]: float(ev["factor"]) for ev in split_events if ev.get("date") and ev.get("factor")}
                n = len(dates)
                cum = [1.0] * n
                run = 1.0
                for i in range(n - 1, -1, -1):
                    cum[i] = run
                    if dates[i] in step_f:
                        run *= step_f[dates[i]]
                shares = [
                    round(float(adj_sh[i]) / cum[i], 2) if i < len(adj_sh) and adj_sh[i] is not None and cum[i] > 0 else None
                    for i in range(n)
                ]
            else:
                shares = adj_sh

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


def _merge_maps(
    dst_idx: dict[str, dict[str, float]],
    dst_etf: dict[str, dict[str, dict[str, float | None]]],
    src_idx: dict[str, dict[str, float]],
    src_etf: dict[str, dict[str, dict[str, float | None]]],
) -> None:
    """Overlay non-null source values onto destination per-date maps."""
    for d, vals in src_idx.items():
        cur = dst_idx.setdefault(d, {"hs300": 0.0, "sh_index": 0.0})
        if vals.get("hs300"):
            cur["hs300"] = vals["hs300"]
        if vals.get("sh_index"):
            cur["sh_index"] = vals["sh_index"]
    for c, cmap in src_etf.items():
        dst_c = dst_etf.setdefault(c, {})
        for d, vals in cmap.items():
            cur = dst_c.setdefault(d, {"close": None, "nav": None, "shares": None})
            for k in ("close", "nav", "shares"):
                if vals.get(k) is not None and vals[k] > 0:
                    cur[k] = vals[k]


def _merge_sqlite_recent(
    idx_map: dict[str, dict[str, float]],
    etf_map: dict[str, dict[str, dict[str, float | None]]],
    target_codes: set[str],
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

            if not target_codes:
                return
            placeholders = ",".join("?" for _ in target_codes)
            etf_rows = conn.execute(
                f"""
                SELECT code, trade_date, close, nav, shares
                FROM etf_daily
                WHERE market = 'CN' AND code IN ({placeholders}) AND trade_date >= ?
                ORDER BY trade_date ASC
                """,
                (*sorted(target_codes), start_date),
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
        return


def _compile_columnar_payload(
    idx_map: dict[str, dict[str, float]],
    etf_map: dict[str, dict[str, dict[str, float | None]]],
    target_etfs: list[dict[str, Any]],
    start_date: str = DEFAULT_START_DATE,
    base_date: str = DEFAULT_BASE_DATE,
    compact: bool = False,
) -> dict[str, Any]:
    """Build split-adjusted columnar JSON payload for target_etfs.
    When compact=True (used for 62-ETF bundle), omits redundant raw shares and aum arrays
    since frontend computes aum = adj_shares * nav / 10000 on the fly.
    """
    dates = sorted(d for d in idx_map.keys() if d >= start_date and idx_map[d].get("hs300", 0) > 0)
    if not dates:
        return {}

    hs300_arr = [round(float(idx_map[d].get("hs300") or 0.0), 2) for d in dates]
    sh_arr = [round(float(idx_map[d].get("sh_index") or 0.0), 2) for d in dates]

    base_idx = 0
    for i, d in enumerate(dates):
        if d <= base_date:
            base_idx = i
        else:
            break
    eff_base_date = dates[base_idx]

    etf_entries: list[dict[str, Any]] = []
    for meta in target_etfs:
        code = str(meta["code"])
        cmap = etf_map.get(code, {})
        n = len(dates)

        raw_close: list[float | None] = [None] * n
        raw_nav: list[float | None] = [None] * n
        raw_shares: list[float | None] = [None] * n

        last_close: float | None = None
        last_nav: float | None = None
        last_shares: float | None = None
        first_valid_date: str | None = None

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
                if first_valid_date is None:
                    first_valid_date = d

            # Keep pre-listing dates strictly null until shares/quotes exist
            if first_valid_date is not None:
                raw_close[i] = last_close
                raw_nav[i] = last_nav if last_nav is not None else last_close
                raw_shares[i] = last_shares

        # Detect share split / consolidation events where shares jump inversely with NAV
        split_events: list[dict[str, Any]] = []
        step_factors = [1.0] * n
        for i in range(1, n):
            ps, cs = raw_shares[i - 1], raw_shares[i]
            pn, cn = raw_nav[i - 1], raw_nav[i]
            if ps and cs and pn and cn and ps > 0 and pn > 0 and cn > 0:
                sh_ratio = cs / ps
                nav_inv_ratio = pn / cn
                if (sh_ratio >= 1.45 or sh_ratio <= 0.68) and abs(sh_ratio / nav_inv_ratio - 1.0) <= 0.12:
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

        # Express historical shares in today's unit basis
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

        entry_obj: dict[str, Any] = {
            "code": code,
            "name": meta["name"],
            "category": meta.get("category", "broad"),
            "cluster_id": meta.get("cluster_id", ""),
            "cluster_name": meta.get("cluster_name", ""),
            "style": meta.get("style", ""),
            "exchange": meta.get("exchange", ""),
            "national_team_core": bool(meta.get("national_team_core")),
            "first_date": first_valid_date or dates[0],
            "split_events": split_events,
            "close": raw_close,
            "nav": raw_nav,
            "adj_shares": adj_shares,
            "net_flow": net_flow,
        }
        if not compact:
            entry_obj["shares"] = raw_shares
            entry_obj["aum"] = aum
        etf_entries.append(entry_obj)

    # Precompute National Team core summary (since base_date) for inspection
    nt_entries = [e for e in etf_entries if e["national_team_core"]]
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
    for e in nt_entries:
        b_sh = e["adj_shares"][base_idx] or 0.0
        l_sh = e["adj_shares"][last_i] or 0.0
        l_nav = e["nav"][last_i] or 0.0
        total_base_shares_yi += b_sh / 10000.0
        total_latest_shares_yi += l_sh / 10000.0
        total_aum_latest += l_sh * l_nav / 10000.0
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

    return {
        "schema_version": 2,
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
            "est_total_gain_yi": round(est_holding_mv - total_net_buy, 2),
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


def backfill_cn_all_history(
    start_date: str = DEFAULT_START_DATE,
    max_workers: int = 6,
    save_archives: bool = True,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Backfill all 62 CN ETFs since start_date and persist both cn_all_history and nt_history archives."""
    all_etfs = _get_all_cn_etfs()
    nt_etfs = [e for e in all_etfs if bool(e.get("national_team_core"))]
    all_codes = {e["code"] for e in all_etfs}

    idx_map: dict[str, dict[str, float]] = {}
    etf_map: dict[str, dict[str, dict[str, float | None]]] = {}

    # Seed from existing archives to avoid redundant fetches
    for path in (NT_ARCHIVE_PATH, CN_ALL_ARCHIVE_PATH):
        ex = _load_archive_raw(path)
        if ex:
            e_idx, e_etf = _payload_to_row_maps(ex)
            _merge_maps(idx_map, etf_map, e_idx, e_etf)

    session = _create_direct_session()

    # 1. Fetch CSI 300 & SSE Composite long K-line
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
        raise RuntimeError("Failed to fetch CSI 300 trading dates for CN all-history backfill.")
    end_date = trade_dates[-1]

    sse_codes = {e["code"] for e in all_etfs if e.get("exchange", "SSE") == "SSE"}
    szse_codes = [e["code"] for e in all_etfs if e.get("exchange", "SSE") == "SZSE"]

    # 2. Fetch K-line & Eastmoney NAV in parallel for all 62 ETFs
    def _fetch_price_nav(meta: dict[str, Any]) -> tuple[str, list[dict[str, Any]], dict[str, float]]:
        s_local = _create_direct_session()
        code = meta["code"]
        prefix = _infer_cn_prefix(code, meta.get("exchange", "SSE"))
        bars = _fetch_kline_bars(s_local, f"{prefix}{code}", datalen=1000)
        nav_map = _fetch_eastmoney_nav(s_local, code)
        return code, bars, nav_map

    print(f"[CN-All-Backfill] Fetching price & NAV for {len(all_etfs)} CN ETFs...", flush=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as pool:
        for code, bars, nav_map in pool.map(_fetch_price_nav, all_etfs):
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

    # 3. Fetch SSE shares for dates missing any listed SSE ETF (skip newly listed ETFs before their first bar)
    first_bar_by_code: dict[str, str] = {}
    for c in sse_codes:
        ds = sorted(d for d, v in etf_map.get(c, {}).items() if v.get("close") or v.get("nav"))
        first_bar_by_code[c] = ds[0] if ds else end_date

    recent_recheck = set(trade_dates[-5:])
    missing_sse_dates: list[str] = []
    for d in trade_dates:
        if d in recent_recheck:
            missing_sse_dates.append(d)
            continue
        expected = [c for c in sse_codes if first_bar_by_code.get(c, end_date) <= d]
        have = sum(1 for c in expected if (etf_map.get(c, {}).get(d) or {}).get("shares"))
        if have < len(expected):
            missing_sse_dates.append(d)

    print(
        f"[CN-All-Backfill] Dates={len(trade_dates)} ({trade_dates[0]}..{end_date}), "
        f"SSE dates to fetch={len(missing_sse_dates)} (41 SSE ETFs), SZSE ETFs={len(szse_codes)}",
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
                    print(f"[CN-All-Backfill] SSE progress: {done_cnt}/{len(missing_sse_dates)}", flush=True)

    # 4. Fetch SZSE shares in 150-day chunks across 21 SZSE ETFs in parallel
    szse_tasks: list[tuple[str, str, str]] = []
    for code in szse_codes:
        cmap = etf_map.get(code, {})
        ds = sorted(d for d, v in cmap.items() if v.get("close") or v.get("nav"))
        eff_start = max(start_date, ds[0]) if ds else start_date
        for c_start, c_end in _iter_date_chunks(eff_start, end_date, step_days=150):
            chunk_dates = [d for d in trade_dates if c_start <= d <= c_end]
            if c_end != end_date and chunk_dates:
                have = sum(1 for d in chunk_dates if (cmap.get(d) or {}).get("shares"))
                if have >= len(chunk_dates):
                    continue
            szse_tasks.append((code, c_start, c_end))

    print(f"[CN-All-Backfill] SZSE chunk tasks={len(szse_tasks)}", flush=True)
    if szse_tasks:
        def _fetch_szse_chunk(task: tuple[str, str, str]) -> tuple[str, dict[str, float]]:
            code, c_start, c_end = task
            s_local = _create_direct_session()
            return code, _fetch_szse_shares_history(s_local, code, c_start, c_end)

        done_sz = 0
        with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as pool:
            for code, sh_hist in pool.map(_fetch_szse_chunk, szse_tasks):
                done_sz += 1
                cmap = etf_map.setdefault(code, {})
                for d_str, val in sh_hist.items():
                    if d_str >= start_date:
                        cmap.setdefault(d_str, {"close": None, "nav": None, "shares": None})["shares"] = float(val)
                if done_sz % 30 == 0 or done_sz == len(szse_tasks):
                    print(f"[CN-All-Backfill] SZSE progress: {done_sz}/{len(szse_tasks)}", flush=True)

    # 5. Merge SQLite recent rows and compile both archives
    _merge_sqlite_recent(idx_map, etf_map, all_codes, start_date=start_date)

    cn_all_payload = _compile_columnar_payload(
        idx_map, etf_map, all_etfs, start_date=start_date, compact=True
    )
    nt_payload = _compile_columnar_payload(
        idx_map, etf_map, nt_etfs, start_date=start_date, compact=False
    )

    if save_archives:
        CN_ALL_ARCHIVE_PATH.parent.mkdir(parents=True, exist_ok=True)
        if cn_all_payload:
            CN_ALL_ARCHIVE_PATH.write_text(
                json.dumps(cn_all_payload, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )
            print(
                f"[CN-All-Backfill] Saved {CN_ALL_ARCHIVE_PATH} "
                f"({CN_ALL_ARCHIVE_PATH.stat().st_size / 1024:.1f} KB, {cn_all_payload['etf_count']} ETFs)",
                flush=True,
            )
        if nt_payload:
            NT_ARCHIVE_PATH.write_text(
                json.dumps(nt_payload, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )
            print(
                f"[CN-All-Backfill] Saved {NT_ARCHIVE_PATH} "
                f"({NT_ARCHIVE_PATH.stat().st_size / 1024:.1f} KB, {nt_payload['etf_count']} ETFs)",
                flush=True,
            )

    return cn_all_payload, nt_payload


def _load_merged_maps(
    target_codes: set[str],
    remote_seed_url: str | None = None,
    prefer_all_archive: bool = True,
) -> tuple[dict[str, dict[str, float]], dict[str, dict[str, dict[str, float | None]]]]:
    """Merge Git archives + optional remote KV snapshot + latest SQLite incremental rows."""
    idx_map: dict[str, dict[str, float]] = {}
    etf_map: dict[str, dict[str, dict[str, float | None]]] = {}

    # Layer 1: Local Git base archives
    paths = [NT_ARCHIVE_PATH, CN_ALL_ARCHIVE_PATH] if prefer_all_archive else [CN_ALL_ARCHIVE_PATH, NT_ARCHIVE_PATH]
    for p in paths:
        arch = _load_archive_raw(p)
        if arch:
            a_idx, a_etf = _payload_to_row_maps(arch)
            _merge_maps(idx_map, etf_map, a_idx, a_etf)

    # Layer 2: Remote live KV snapshot (keeps history unbroken across CI runs)
    if remote_seed_url:
        ep = "/api/v1/etf-flow/history/cn-all" if prefer_all_archive else "/api/v1/etf-flow/national-team/history"
        rem = _fetch_remote_history(remote_seed_url, ep)
        if rem:
            r_idx, r_etf = _payload_to_row_maps(rem)
            _merge_maps(idx_map, etf_map, r_idx, r_etf)

    # Layer 3: Local SQLite latest sync rows
    _merge_sqlite_recent(idx_map, etf_map, target_codes, start_date=DEFAULT_START_DATE)
    return idx_map, etf_map


def build_cn_all_history_payload(remote_seed_url: str | None = None) -> dict[str, Any]:
    """Build compact long-horizon payload covering all 62 CN ETFs."""
    all_etfs = _get_all_cn_etfs()
    all_codes = {e["code"] for e in all_etfs}
    idx_map, etf_map = _load_merged_maps(all_codes, remote_seed_url=remote_seed_url, prefer_all_archive=True)
    return _compile_columnar_payload(idx_map, etf_map, all_etfs, start_date=DEFAULT_START_DATE, compact=True)


def build_national_team_payload(remote_seed_url: str | None = None) -> dict[str, Any]:
    """Build long-horizon payload covering the 9 National Team core CN ETFs."""
    nt_etfs = _get_national_team_etfs()
    nt_codes = {e["code"] for e in nt_etfs}
    idx_map, etf_map = _load_merged_maps(nt_codes, remote_seed_url=remote_seed_url, prefer_all_archive=True)
    return _compile_columnar_payload(idx_map, etf_map, nt_etfs, start_date=DEFAULT_START_DATE, compact=False)


def backfill_national_team_history(
    start_date: str = DEFAULT_START_DATE,
    max_workers: int = 6,
    save_archive: bool = True,
) -> dict[str, Any]:
    """Backward-compatible helper delegating to full 62-ETF backfill."""
    _, nt_payload = backfill_cn_all_history(
        start_date=start_date,
        max_workers=max_workers,
        save_archives=save_archive,
    )
    return nt_payload


if __name__ == "__main__":
    backfill_cn_all_history()
