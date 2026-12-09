"""Realtime intraday fund flow engine for CN (A-share) and US markets (by sector, theme, and ETF)."""

from __future__ import annotations

import concurrent.futures
import datetime as dt
import json
import math
import os
import re
import threading
import time
from io import StringIO
from typing import Any
from zoneinfo import ZoneInfo

import pandas as pd
import requests
try:
    # akshare >= 1.20 moved fund-flow helpers to akshare.stock.flow
    from akshare.stock.flow.stock_fund_flow import _get_file_content_ths, py_mini_racer
except ImportError:  # legacy akshare layout
    from akshare.stock_feature.stock_fund_flow import _get_file_content_ths, py_mini_racer

from backend.db import BASE_DIR, load_universe

CACHE_TTL_SECONDS = 30.0
INTRADAY_CACHE_TTL_SECONDS = 60.0
INTRADAY_CLOSED_MAX_TTL_SECONDS = 3600.0
FORCE_REFRESH_COOLDOWN_SECONDS = float(os.getenv("ROOFTOP_RT_FORCE_COOLDOWN", "15.0"))
THS_CONCEPT_MAP_BASE_PATH = BASE_DIR / "config" / "ths_concept_map.json"
THS_CONCEPT_MAP_CACHE_PATH = BASE_DIR / "data" / "ths_concept_map.json"
_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_INTRADAY_CACHE: dict[str, tuple[float, float, dict[str, Any]]] = {}
_THS_CONCEPT_QUOTE_MAP: dict[str, str] = {}
_THS_CONCEPT_NAME_MAP: dict[str, str] = {}
_THS_GN_MAP_LOADED_AT: float = 0.0
_LAST_GOOD_CN_BOARDS: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_CACHE_LOCK = threading.Lock()
_MARKET_FETCH_LOCKS: dict[str, threading.Lock] = {
    "CN": threading.Lock(),
    "US": threading.Lock(),
}
_THS_LOCK = threading.Lock()
_THS_JS_CTX: Any = None


def _get_ths_v_code() -> str:
    """Generate a Tonghuashun hexin-v token using a singleton MiniRacer V8 context."""
    global _THS_JS_CTX
    with _THS_LOCK:
        if _THS_JS_CTX is None:
            ctx = py_mini_racer.MiniRacer()
            ctx.eval(_get_file_content_ths("ths.js"))
            _THS_JS_CTX = ctx
        return str(_THS_JS_CTX.call("v"))

HEADERS_BROWSER = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    )
}

CONCEPT_NOISE_KEYWORDS = (
    "融资融券",
    "转融券",
    "深股通",
    "沪股通",
    "标普",
    "MSCI",
    "富时",
    "同花顺漂亮",
    "昨日",
    "预增",
    "预亏",
    "基金重仓",
    "保险重仓",
    "社保重仓",
    "QFII",
    "百元股",
    "低价股",
    "ST板块",
    "含H股",
    "AH股",
    "AB股",
    "注册制",
)

US_REALTIME_SECTORS: list[dict[str, Any]] = [
    {"code": "XLK", "name": "信息技术 (XLK)", "leaders": ["NVDA", "AAPL", "MSFT"]},
    {"code": "XLF", "name": "金融服务 (XLF)", "leaders": ["JPM", "BAC", "GS"]},
    {"code": "XLV", "name": "医疗保健 (XLV)", "leaders": ["LLY", "UNH", "JNJ"]},
    {"code": "XLE", "name": "能源化工 (XLE)", "leaders": ["XOM", "CVX", "COP"]},
    {"code": "XLY", "name": "可选消费 (XLY)", "leaders": ["AMZN", "TSLA", "HD"]},
    {"code": "XLP", "name": "必选消费 (XLP)", "leaders": ["WMT", "COST", "PG"]},
    {"code": "XLI", "name": "工业制造 (XLI)", "leaders": ["GE", "CAT", "RTX"]},
    {"code": "XLU", "name": "公用事业与电力 (XLU)", "leaders": ["NEE", "CEG", "SO"]},
    {"code": "XLC", "name": "通信与流媒体 (XLC)", "leaders": ["META", "GOOGL", "NFLX"]},
    {"code": "XLB", "name": "基础材料 (XLB)", "leaders": ["LIN", "NEM", "FCX"]},
    {"code": "XLRE", "name": "房地产信托 (XLRE)", "leaders": ["PLD", "AMT", "EQIX"]},
    {"code": "KRE", "name": "区域性银行 (KRE)", "leaders": ["USB", "PNC", "TFC"]},
    {"code": "ITB", "name": "房屋建筑与家居 (ITB)", "leaders": ["DHI", "LEN", "PHM"]},
    {"code": "ITA", "name": "航空航天与国防 (ITA)", "leaders": ["LMT", "RTX", "BA"]},
    {"code": "XOP", "name": "油气勘探与开采 (XOP)", "leaders": ["EOG", "DVN", "FANG"]},
    {"code": "XRT", "name": "商业零售连锁 (XRT)", "leaders": ["WMT", "TGT", "COST"]},
    {"code": "XME", "name": "金属与采矿 (XME)", "leaders": ["NEM", "FCX", "AA"]},
    {"code": "XHB", "name": "建筑与家居零售 (XHB)", "leaders": ["HD", "LOW", "DHI"]},
    {"code": "IYT", "name": "交通运输与物流 (IYT)", "leaders": ["UNP", "UPS", "FDX"]},
    {"code": "KIE", "name": "保险行业 (KIE)", "leaders": ["TRV", "CB", "PGR"]},
]

US_REALTIME_THEMES: list[dict[str, Any]] = [
    {"code": "SMH", "name": "AI算力与芯片 (SMH)", "leaders": ["NVDA", "TSM", "AVGO"]},
    {"code": "SOXX", "name": "费城半导体硬件 (SOXX)", "leaders": ["AMD", "QCOM", "MU"]},
    {"code": "IGV", "name": "企业软件与SaaS (IGV)", "leaders": ["MSFT", "CRM", "ORCL"]},
    {"code": "BOTZ", "name": "机器人与具身智能 (BOTZ)", "leaders": ["ISRG", "NVDA", "ABB"]},
    {"code": "CIBR", "name": "网络安全概念 (CIBR)", "leaders": ["CRWD", "PANW", "FTNT"]},
    {"code": "SKYY", "name": "云计算与数据中心 (SKYY)", "leaders": ["AMZN", "GOOGL", "ANET"]},
    {"code": "ARKK", "name": "颠覆式创新高Beta (ARKK)", "leaders": ["TSLA", "COIN", "ROKU"]},
    {"code": "XBI", "name": "生物科技与基因编辑 (XBI)", "leaders": ["VRTX", "REGN", "MRNA"]},
    {"code": "IBIT", "name": "比特币与加密生态 (IBIT)", "leaders": ["MSTR", "COIN", "MARA"]},
    {"code": "URA", "name": "核电与AI能源基建 (URA)", "leaders": ["CCJ", "CEG", "VST"]},
    {"code": "TAN", "name": "光伏与清洁能源 (TAN)", "leaders": ["FSLR", "ENPH", "NXT"]},
    {"code": "LIT", "name": "锂电池与智能电车 (LIT)", "leaders": ["TSLA", "ALB", "RIVN"]},
    {"code": "GDX", "name": "黄金矿业与贵金属 (GDX)", "leaders": ["NEM", "AEM", "GOLD"]},
    {"code": "KWEB", "name": "中概互联网科技 (KWEB)", "leaders": ["BABA", "PDD", "JD"]},
    {"code": "JETS", "name": "全球航空与旅游 (JETS)", "leaders": ["DAL", "UAL", "AAL"]},
    {"code": "FINX", "name": "金融科技与数字支付 (FINX)", "leaders": ["PYPL", "AFRM", "SOFI"]},
    {"code": "AIQ", "name": "生成式AI与大数据 (AIQ)", "leaders": ["NVDA", "MSFT", "PLTR"]},
    {"code": "PAVE", "name": "美国基建与电网升级 (PAVE)", "leaders": ["ETN", "PWR", "URI"]},
    {"code": "ICLN", "name": "全球清洁能源 (ICLN)", "leaders": ["ENPH", "FSLR", "NEE"]},
    {"code": "BLOK", "name": "区块链与数字资产 (BLOK)", "leaders": ["COIN", "MSTR", "RIOT"]},
]


def _direct_session() -> requests.Session:
    """Create a requests session bypassing system proxy for CN/Tencent gateways."""
    sess = requests.Session()
    sess.trust_env = False
    sess.headers.update(HEADERS_BROWSER)
    return sess


def _safe_float(val: Any, default: float = 0.0) -> float:
    """Parse float safely from strings possibly containing % or commas."""
    if val is None:
        return default
    try:
        s = str(val).replace("%", "").replace(",", "").strip()
        if not s or s in ("-", "--", "nan", "None"):
            return default
        return float(s)
    except (ValueError, TypeError):
        return default


def _classify_quadrant(pct_chg: float, net_flow: float) -> str:
    """Classify intraday price-flow movement into four quadrants."""
    if pct_chg >= 0 and net_flow >= 0:
        return "主线共振"
    if pct_chg >= 0 and net_flow < 0:
        return "逢高兑现"
    if pct_chg < 0 and net_flow >= 0:
        return "逆势抄底"
    return "资金撤离"


def _fetch_tencent_quotes(symbols: list[str]) -> dict[str, list[str]]:
    """Batch fetch real-time quote arrays from Tencent qt.gtimg.cn."""
    if not symbols:
        return {}
    sess = _direct_session()
    parsed: dict[str, list[str]] = {}
    chunk_size = 30
    for i in range(0, len(symbols), chunk_size):
        chunk = symbols[i : i + chunk_size]
        url = f"http://qt.gtimg.cn/q={','.join(chunk)}"
        for attempt in range(2):
            try:
                resp = sess.get(url, timeout=10)
                resp.encoding = "gbk"
                got = 0
                for line in resp.text.strip().splitlines():
                    if "=" not in line or "~" not in line:
                        continue
                    key_part, val_part = line.split("=", 1)
                    sym = key_part.strip().removeprefix("v_")
                    fields = val_part.strip().strip('";').split("~")
                    if len(fields) > 35:
                        parsed[sym] = fields
                        got += 1
                if got > 0:
                    break
            except Exception:
                if attempt == 0:
                    time.sleep(0.2)
    return parsed


def _fetch_ths_board_page_with_retry(
    sess: requests.Session,
    board: str,
    order: str,
    page: int,
    field: str = "je",
    retries: int = 3,
) -> tuple[list[dict[str, Any]], int]:
    """Fetch one page of Tonghuashun realtime industry (hyzjl) or concept (gnzjl) fund flow."""
    for attempt in range(retries):
        try:
            v_code = _get_ths_v_code()

            headers = {
                "Accept": "text/html, */*; q=0.01",
                "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
                "hexin-v": v_code,
                "Host": "data.10jqka.com.cn",
                "Referer": f"http://data.10jqka.com.cn/funds/{board}/",
                "User-Agent": HEADERS_BROWSER["User-Agent"],
                "X-Requested-With": "XMLHttpRequest",
            }
            url = f"http://data.10jqka.com.cn/funds/{board}/field/{field}/order/{order}/page/{page}/ajax/1/free/1/"
            resp = sess.get(url, headers=headers, timeout=12)
            resp.raise_for_status()

            m_page = re.search(r'class="page_info"[^>]*>\s*\d+\s*/\s*(\d+)\s*<', resp.text)
            total_pages = int(m_page.group(1)) if m_page else 1

            dfs = pd.read_html(StringIO(resp.text))
            if not dfs:
                raise ValueError(f"No table on {board} page {page}")

            df = dfs[0]
            if df.empty:
                # Server intermittently returns an empty table on middle pages; refresh session once before giving up
                if attempt == 0:
                    sess = _direct_session()
                    time.sleep(0.3)
                    continue
                return [], total_pages

            code_map = {
                nm.strip(): cd
                for cd, nm in re.findall(r'href="[^"]*?/code/(\d{6})/"[^>]*>([^<]+)<', resp.text)
            }

            items: list[dict[str, Any]] = []
            for _, row in df.iterrows():
                name = str(row.iloc[1]).strip()
                if not name or name == "nan":
                    continue
                pct_chg = _safe_float(row.iloc[3])
                inflow = round(_safe_float(row.iloc[4]), 2)
                outflow = round(_safe_float(row.iloc[5]), 2)
                net_flow = round(_safe_float(row.iloc[6]), 2)
                company_cnt = int(_safe_float(row.iloc[7], 0))
                lead_stock = str(row.iloc[8]).strip() if len(row) > 8 else ""
                lead_pct = round(_safe_float(row.iloc[9]), 2) if len(row) > 9 else 0.0
                total_turnover = inflow + outflow
                net_ratio = round(net_flow / total_turnover * 100.0, 2) if total_turnover > 0 else 0.0
                items.append(
                    {
                        "code": name,
                        "board_code": code_map.get(name, ""),
                        "name": name,
                        "pct_chg": round(pct_chg, 2),
                        "inflow": inflow,
                        "outflow": outflow,
                        "net_flow": net_flow,
                        "net_ratio": net_ratio,
                        "turnover": round(total_turnover, 2),
                        "company_count": company_cnt,
                        "lead_stock": lead_stock,
                        "lead_pct": lead_pct,
                        "quadrant": _classify_quadrant(pct_chg, net_flow),
                    }
                )
            if items:
                return items, total_pages
        except Exception:
            if attempt < retries - 1:
                time.sleep(0.2 * (attempt + 1))
    return [], 1


def _fetch_sina_sector_fallback(sess: requests.Session, fenlei: int) -> list[dict[str, Any]]:
    """Fallback fetcher for CN industry (fenlei=0) or concept (fenlei=1) money flows via Sina."""
    merged: dict[str, dict[str, Any]] = {}
    for asc in (0, 1):
        url = (
            f"https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/"
            f"MoneyFlow.ssl_bkzj_bk?page=1&num=200&sort=netamount&asc={asc}&fenlei={fenlei}"
        )
        try:
            resp = sess.get(url, timeout=12)
            rows = resp.json()
            if not isinstance(rows, list):
                continue
            for x in rows:
                name = str(x.get("name", "")).strip()
                if not name:
                    continue
                pct_chg = round(_safe_float(x.get("avg_changeratio")) * 100.0, 2)
                inflow = round(_safe_float(x.get("inamount")) / 1e8, 2)
                outflow = round(_safe_float(x.get("outamount")) / 1e8, 2)
                net_flow = round(_safe_float(x.get("netamount")) / 1e8, 2)
                turnover = inflow + outflow
                net_ratio = round(net_flow / turnover * 100.0, 2) if turnover > 0 else 0.0
                merged[name] = {
                    "code": str(x.get("category") or name),
                    "name": name,
                    "pct_chg": pct_chg,
                    "inflow": inflow,
                    "outflow": outflow,
                    "net_flow": net_flow,
                    "net_ratio": net_ratio,
                    "turnover": round(turnover, 2),
                    "company_count": 0,
                    "lead_stock": str(x.get("ts_name") or "").strip(),
                    "lead_pct": round(_safe_float(x.get("ts_changeratio")) * 100.0, 2),
                    "quadrant": _classify_quadrant(pct_chg, net_flow),
                }
        except Exception:
            continue
    out = list(merged.values())
    out.sort(key=lambda r: r["net_flow"], reverse=True)
    return out


def _get_cn_industries_and_concepts() -> tuple[list[dict[str, Any]], list[dict[str, Any]], str]:
    """Fetch complete realtime CN industry (90) and concept (all pages) fund flows."""
    sess = _direct_session()
    now_ts = time.time()
    industries: list[dict[str, Any]] = []
    concepts: list[dict[str, Any]] = []
    ind_src = "同花顺"
    con_src = "同花顺"

    # 1. Industries: desc page 1 + asc page 1 covers all 90 industries cleanly
    ind_map: dict[str, dict[str, Any]] = {}
    for order in ("desc", "asc"):
        rows, _ = _fetch_ths_board_page_with_retry(sess, "hyzjl", order, 1)
        for row in rows:
            ind_map[row["name"]] = row
        time.sleep(0.14)

    if len(ind_map) >= 70:
        industries = sorted(ind_map.values(), key=lambda x: x["net_flow"], reverse=True)
        _LAST_GOOD_CN_BOARDS["industries"] = (now_ts, industries)
    elif _LAST_GOOD_CN_BOARDS.get("industries") and (now_ts - _LAST_GOOD_CN_BOARDS["industries"][0] < 300):
        industries = _LAST_GOOD_CN_BOARDS["industries"][1]
        ind_src = "同花顺(缓存)"
    else:
        industries = _fetch_sina_sector_fallback(sess, fenlei=0)
        ind_src = "新浪"

    # 2. Concepts: fetch ALL pages + asc back-fill + tradezdf extremes
    con_map: dict[str, dict[str, Any]] = {}
    first_rows, total_pages = _fetch_ths_board_page_with_retry(sess, "gnzjl", "desc", 1)
    for row in first_rows:
        if not any(k in row["name"] for k in CONCEPT_NOISE_KEYWORDS):
            con_map[row["name"]] = row

    has_empty_page = False
    if first_rows and total_pages > 1:
        for page in range(2, min(total_pages + 1, 15)):
            time.sleep(0.14)
            p_rows, _ = _fetch_ths_board_page_with_retry(sess, "gnzjl", "desc", page)
            if not p_rows:
                has_empty_page = True
            for row in p_rows:
                if not any(k in row["name"] for k in CONCEPT_NOISE_KEYWORDS):
                    con_map[row["name"]] = row

    if has_empty_page or len(con_map) < 350:
        for asc_p in (1, 2):
            time.sleep(0.14)
            a_rows, _ = _fetch_ths_board_page_with_retry(sess, "gnzjl", "asc", asc_p)
            for row in a_rows:
                if not any(k in row["name"] for k in CONCEPT_NOISE_KEYWORDS):
                    con_map[row["name"]] = row
        for zdf_ord in ("desc", "asc"):
            time.sleep(0.14)
            z_rows, _ = _fetch_ths_board_page_with_retry(sess, "gnzjl", zdf_ord, 1, field="tradezdf")
            for row in z_rows:
                if not any(k in row["name"] for k in CONCEPT_NOISE_KEYWORDS):
                    con_map.setdefault(row["name"], row)
        for zdf_p in (1, 2, 3):
            time.sleep(0.14)
            z_rows2, _ = _fetch_ths_board_page_with_retry(sess, "gnzjl", "desc", zdf_p, field="zdf")
            for row in z_rows2:
                if not any(k in row["name"] for k in CONCEPT_NOISE_KEYWORDS):
                    con_map.setdefault(row["name"], row)

    prev_snap = _LAST_GOOD_CN_BOARDS.get("concepts")
    has_fresh_snap = bool(prev_snap and (now_ts - prev_snap[0] < 300))

    if (has_empty_page or len(con_map) < 350) and has_fresh_snap and len(con_map) >= 150:
        # Overlay partial fresh quotes onto the recent full snapshot to cover intermittent empty THS pages
        merged = {r["name"]: r for r in prev_snap[1] if not any(k in r["name"] for k in CONCEPT_NOISE_KEYWORDS)}
        merged.update(con_map)
        concepts = sorted(merged.values(), key=lambda x: x["net_flow"], reverse=True)
        _LAST_GOOD_CN_BOARDS["concepts"] = (now_ts, concepts)
    elif len(con_map) >= 250:
        concepts = sorted(con_map.values(), key=lambda x: x["net_flow"], reverse=True)
        _LAST_GOOD_CN_BOARDS["concepts"] = (now_ts, concepts)
    elif has_fresh_snap:
        concepts = prev_snap[1]
        con_src = "同花顺(缓存)"
    else:
        raw_con = _fetch_sina_sector_fallback(sess, fenlei=1)
        concepts = [
            row for row in raw_con if not any(k in row["name"] for k in CONCEPT_NOISE_KEYWORDS)
        ]
        con_src = "新浪"

    # Public-facing label stays vendor-neutral; ind_src/con_src are kept for internal fallback tracking only.
    cached = "缓存" in ind_src or "缓存" in con_src
    source = "公开行情接口 · 板块资金流（含缓存）" if cached else "公开行情接口 · 板块资金流"
    return industries, concepts, source


def _get_cn_realtime_etfs_and_indices() -> tuple[list[dict[str, Any]], list[dict[str, Any]], str]:
    """Fetch realtime CN benchmark indices and monitored ETF intraday active flow via Tencent."""
    universe = load_universe()
    cn_cfg = universe["CN"]
    indices_cfg = cn_cfg["indices"]
    etfs_cfg = cn_cfg["etfs"]

    sym_list: list[str] = [f"{idx['prefix']}{idx['code']}" for idx in indices_cfg]
    etf_sym_map: dict[str, dict[str, Any]] = {}
    for e in etfs_cfg:
        prefix = "sh" if e.get("exchange") == "SSE" or e["code"].startswith(("5", "6")) else "sz"
        sym = f"{prefix}{e['code']}"
        sym_list.append(sym)
        etf_sym_map[sym] = e

    quotes = _fetch_tencent_quotes(sym_list)
    latest_time = ""

    indices_out: list[dict[str, Any]] = []
    for idx in indices_cfg:
        sym = f"{idx['prefix']}{idx['code']}"
        p = quotes.get(sym)
        if not p:
            continue
        raw_t = p[30] if len(p) > 30 else ""
        if len(raw_t) == 14:
            latest_time = f"{raw_t[:4]}-{raw_t[4:6]}-{raw_t[6:8]} {raw_t[8:10]}:{raw_t[10:12]}:{raw_t[12:14]}"
        indices_out.append(
            {
                "code": idx["code"],
                "name": idx["name"],
                "close": round(_safe_float(p[3]), 2),
                "pct_chg": round(_safe_float(p[32]), 2),
            }
        )

    etfs_out: list[dict[str, Any]] = []
    for sym, meta in etf_sym_map.items():
        p = quotes.get(sym)
        if not p:
            continue
        price = round(_safe_float(p[3]), 3)
        pct_chg = round(_safe_float(p[32]), 2)
        total_vol = _safe_float(p[6])
        outer_vol = _safe_float(p[7])
        inner_vol = _safe_float(p[8])

        turnover_yuan = 0.0
        if len(p) > 35 and "/" in p[35]:
            parts_35 = p[35].split("/")
            if len(parts_35) >= 3:
                turnover_yuan = _safe_float(parts_35[2])
        if turnover_yuan <= 0 and len(p) > 37:
            turnover_yuan = _safe_float(p[37]) * 10000.0
        turnover_yi = round(turnover_yuan / 1e8, 2)

        active_ratio = (
            round((outer_vol - inner_vol) / total_vol * 100.0, 2) if total_vol > 0 else 0.0
        )
        active_net_flow = round(turnover_yi * active_ratio / 100.0, 2)
        inflow_yi = round((turnover_yi + active_net_flow) / 2.0, 2)
        outflow_yi = round((turnover_yi - active_net_flow) / 2.0, 2)

        turnover_rate = round(_safe_float(p[38]), 2) if len(p) > 38 else 0.0
        vol_ratio = round(_safe_float(p[49], 1.0), 2) if len(p) > 49 else 1.0
        discount_pct = round(_safe_float(p[77]), 2) if len(p) > 77 else 0.0
        iopv = round(_safe_float(p[78], price), 3) if len(p) > 78 else price

        etfs_out.append(
            {
                "code": meta["code"],
                "name": meta["name"],
                "category": meta["category"],
                "cluster_name": meta["cluster_name"],
                "price": price,
                "pct_chg": pct_chg,
                "net_flow": active_net_flow,
                "net_ratio": active_ratio,
                "inflow": inflow_yi,
                "outflow": outflow_yi,
                "turnover": turnover_yi,
                "vol_ratio": vol_ratio,
                "turnover_rate": turnover_rate,
                "discount_pct": discount_pct,
                "iopv": iopv,
                "quadrant": _classify_quadrant(pct_chg, active_net_flow),
            }
        )

    etfs_out.sort(key=lambda x: x["net_flow"], reverse=True)
    return indices_out, etfs_out, latest_time


def _compute_us_etf_flow_metrics(fields: list[str]) -> dict[str, float]:
    """Derive Chaikin/intraday money flow metrics (USD Millions) from Tencent US quote fields."""
    price = _safe_float(fields[3])
    pct_chg = _safe_float(fields[32])
    high = _safe_float(fields[33], price)
    low = _safe_float(fields[34], price)
    amount_usd = _safe_float(fields[37])
    turnover_m = round(amount_usd / 1e6, 2)

    spread = max(high - low, 0.0001)
    clv = ((price - low) - (high - price)) / spread
    clv = max(-1.0, min(1.0, clv))
    pct_comp = max(-1.0, min(1.0, pct_chg / 2.5))
    mfm = max(-0.85, min(0.85, 0.55 * clv + 0.45 * pct_comp))

    net_flow = round(turnover_m * mfm * 0.4, 2)
    inflow = round((turnover_m + net_flow) / 2.0, 2)
    outflow = round((turnover_m - net_flow) / 2.0, 2)
    net_ratio = round(net_flow / turnover_m * 100.0, 2) if turnover_m > 0 else 0.0
    amp = round(_safe_float(fields[43]), 2) if len(fields) > 43 else 0.0

    return {
        "price": round(price, 2),
        "pct_chg": round(pct_chg, 2),
        "turnover": turnover_m,
        "inflow": inflow,
        "outflow": outflow,
        "net_flow": net_flow,
        "net_ratio": net_ratio,
        "amplitude": amp,
    }


def _get_us_realtime_all() -> tuple[
    list[dict[str, Any]],
    list[dict[str, Any]],
    list[dict[str, Any]],
    list[dict[str, Any]],
    str,
]:
    """Fetch realtime US benchmark indices, 16 sectors, 16 themes, and monitored US ETFs."""
    universe = load_universe()
    us_etfs_cfg = universe["US"]["etfs"]

    sym_set: set[str] = {"us.INX", "us.IXIC", "us.DJI"}
    for item in US_REALTIME_SECTORS + US_REALTIME_THEMES:
        sym_set.add(f"us{item['code']}")
        for leader in item["leaders"]:
            sym_set.add(f"us{leader}")
    for e in us_etfs_cfg:
        sym_set.add(f"us{e['code']}")

    quotes = _fetch_tencent_quotes(sorted(sym_set))
    latest_time = ""

    index_defs = [
        ("us.INX", "^GSPC", "标普500"),
        ("us.IXIC", "^IXIC", "纳斯达克综合"),
        ("us.DJI", "^DJI", "道琼斯工业"),
        ("usIWM", "IWM", "罗素2000 ETF"),
    ]
    indices_out: list[dict[str, Any]] = []
    for q_sym, code, name in index_defs:
        p = quotes.get(q_sym)
        if not p:
            continue
        if len(p) > 30 and p[30]:
            latest_time = str(p[30]).strip()
        indices_out.append(
            {
                "code": code,
                "name": name,
                "close": round(_safe_float(p[3]), 2),
                "pct_chg": round(_safe_float(p[32]), 2),
            }
        )

    def _build_board_items(defs: list[dict[str, Any]]) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for item in defs:
            p = quotes.get(f"us{item['code']}")
            if not p:
                continue
            m = _compute_us_etf_flow_metrics(p)
            best_leader = ""
            best_leader_pct = -999.0
            for l_sym in item["leaders"]:
                lp = quotes.get(f"us{l_sym}")
                if not lp:
                    continue
                l_pct = round(_safe_float(lp[32]), 2)
                if l_pct > best_leader_pct:
                    best_leader_pct = l_pct
                    best_leader = l_sym
            if best_leader_pct == -999.0:
                best_leader_pct = 0.0

            out.append(
                {
                    "code": item["code"],
                    "name": item["name"],
                    "price": m["price"],
                    "pct_chg": m["pct_chg"],
                    "inflow": m["inflow"],
                    "outflow": m["outflow"],
                    "net_flow": m["net_flow"],
                    "net_ratio": m["net_ratio"],
                    "turnover": m["turnover"],
                    "company_count": len(item["leaders"]),
                    "lead_stock": best_leader,
                    "lead_pct": best_leader_pct,
                    "quadrant": _classify_quadrant(m["pct_chg"], m["net_flow"]),
                }
            )
        out.sort(key=lambda x: x["net_flow"], reverse=True)
        return out

    industries = _build_board_items(US_REALTIME_SECTORS)
    concepts = _build_board_items(US_REALTIME_THEMES)

    etfs_out: list[dict[str, Any]] = []
    for meta in us_etfs_cfg:
        p = quotes.get(f"us{meta['code']}")
        if not p:
            continue
        m = _compute_us_etf_flow_metrics(p)
        etfs_out.append(
            {
                "code": meta["code"],
                "name": meta["name"],
                "category": meta["category"],
                "cluster_name": meta["cluster_name"],
                "price": m["price"],
                "pct_chg": m["pct_chg"],
                "net_flow": m["net_flow"],
                "net_ratio": m["net_ratio"],
                "inflow": m["inflow"],
                "outflow": m["outflow"],
                "turnover": m["turnover"],
                "vol_ratio": 1.0,
                "turnover_rate": m["amplitude"],
                "discount_pct": 0.0,
                "iopv": m["price"],
                "quadrant": _classify_quadrant(m["pct_chg"], m["net_flow"]),
            }
        )
    etfs_out.sort(key=lambda x: x["net_flow"], reverse=True)
    return indices_out, industries, concepts, etfs_out, latest_time


WEEKDAY_ZH = ("周一", "周二", "周三", "周四", "周五", "周六", "周日")


def _evaluate_market_session_status(market: str, quote_time: str) -> dict[str, Any]:
    """Determine market session state and whether displayed realtime data is from the previous trading day."""
    tz = ZoneInfo("Asia/Shanghai") if market == "CN" else ZoneInfo("America/New_York")
    now_local = dt.datetime.now(tz)
    today_local = now_local.strftime("%Y-%m-%d")
    hhmm = now_local.hour * 100 + now_local.minute
    is_weekday = now_local.weekday() < 5

    data_date = quote_time[:10] if quote_time and len(quote_time) >= 10 else today_local
    try:
        parsed_dt = dt.datetime.strptime(data_date, "%Y-%m-%d")
        wd = WEEKDAY_ZH[parsed_dt.weekday()]
    except ValueError:
        wd = ""
        data_date = today_local

    short_date = data_date[5:]

    if market == "CN":
        if data_date != today_local:
            if is_weekday and hhmm < 930:
                return {
                    "state": "PRE_MARKET_PREV_DAY",
                    "is_live": False,
                    "is_previous_day": True,
                    "data_date": data_date,
                    "weekday": wd,
                    "badge_text": f"⏸ 盘前未开盘 · 上一交易日 {short_date}({wd})",
                    "short_tag": f"上一交易日 {data_date} ({wd}) 收盘定格",
                    "banner_title": f"A股盘前尚未开盘 — 当前展示为上一交易日【{data_date} {wd}】收盘定格资金流",
                    "banner_desc": "A股交易时段为北京时间 09:30-11:30、13:00-15:00。开盘集合竞价结束后将自动切换为今日盘中实时数据。",
                }
            return {
                "state": "CLOSED_PREV_DAY",
                "is_live": False,
                "is_previous_day": True,
                "data_date": data_date,
                "weekday": wd,
                "badge_text": f"⏸ 休市中 · 上一交易日 {short_date}({wd})",
                "short_tag": f"上一交易日 {data_date} ({wd}) 收盘定格",
                "banner_title": f"当前A股休市中 — 当前展示为上一交易日【{data_date} {wd}】全天收盘定格资金流",
                "banner_desc": "非交易时段行情静止，所有行业、题材与ETF主动资金流均为上一交易日 15:00 收盘最终定格数据。",
            }

        if is_weekday and ((925 <= hhmm <= 1130) or (1300 <= hhmm <= 1500)):
            return {
                "state": "LIVE_TRADING",
                "is_live": True,
                "is_previous_day": False,
                "data_date": data_date,
                "weekday": wd,
                "badge_text": f"● 盘中交易中 · {short_date}({wd})实时",
                "short_tag": f"今日 {data_date} ({wd}) 盘中实时",
                "banner_title": f"A股盘中交易进行中【{data_date} {wd}】— 实时追踪行业、题材与场内ETF主动资金流",
                "banner_desc": "支持每 30 秒自动刷新；分行业/题材统计日内主力资金，监控池ETF基于内外盘主动买卖差额实时测算。",
            }
        if is_weekday and (1130 < hhmm < 1300):
            return {
                "state": "LUNCH_BREAK",
                "is_live": False,
                "is_previous_day": False,
                "data_date": data_date,
                "weekday": wd,
                "badge_text": f"⏸ 午间休市 · {short_date}({wd})早盘定格",
                "short_tag": f"今日 {data_date} ({wd}) 早盘定格",
                "banner_title": f"A股午间休市中【{data_date} {wd}】— 展示截至 11:30 早盘收盘资金流",
                "banner_desc": "13:00 午盘开市后将继续实时跳动更新。",
            }
        return {
            "state": "POST_CLOSE_TODAY",
            "is_live": False,
            "is_previous_day": False,
            "data_date": data_date,
            "weekday": wd,
            "badge_text": f"⏹ 今日已收盘 · {short_date}({wd})收盘定格",
            "short_tag": f"今日 {data_date} ({wd}) 收盘定格",
            "banner_title": f"A股今日已收盘 — 当前展示为今日【{data_date} {wd}】15:00 全天收盘定格资金流",
            "banner_desc": "今日盘中交易已结束（数据定格于 15:00），官方一级市场申赎份额预计于晚间至次日早间公布，可在「盘后份额流向」页核验。",
        }

    # US Market (America/New_York)
    ny_clock = now_local.strftime("%m-%d %H:%M %Z")
    if data_date != today_local:
        if is_weekday and hhmm < 930:
            return {
                "state": "PRE_MARKET_PREV_DAY",
                "is_live": False,
                "is_previous_day": True,
                "data_date": data_date,
                "weekday": wd,
                "badge_text": f"⏸ 美股未开盘 · 上一交易日 {short_date}({wd})",
                "short_tag": f"上一交易日 {data_date} ({wd}) 收盘定格",
                "banner_title": f"当前美股尚未开盘 — 页面展示为上一交易日【{data_date} {wd}】全天收盘定格资金流",
                "banner_desc": f"美股常规交易时段为美东 09:30-16:00（当前美东 {ny_clock}）。此时所有板块与ETF均为上一交易日收盘最终汇总。",
            }
        return {
            "state": "CLOSED_PREV_DAY",
            "is_live": False,
            "is_previous_day": True,
            "data_date": data_date,
            "weekday": wd,
            "badge_text": f"⏸ 美股休市中 · 上一交易日 {short_date}({wd})",
            "short_tag": f"上一交易日 {data_date} ({wd}) 收盘定格",
            "banner_title": f"当前美股休市中 — 页面展示为上一交易日【{data_date} {wd}】全天收盘定格资金流",
            "banner_desc": f"当前为美股休市时段（美东 {ny_clock}），页面数值为上一交易日 16:00 收盘最终定格数据。",
        }

    if is_weekday and (930 <= hhmm <= 1600):
        return {
            "state": "LIVE_TRADING",
            "is_live": True,
            "is_previous_day": False,
            "data_date": data_date,
            "weekday": wd,
            "badge_text": f"● 美股交易中 · {short_date}({wd})实时",
            "short_tag": f"当期 {data_date} ({wd}) 盘中实时",
            "banner_title": f"美股盘中交易进行中【{data_date} {wd}】— 实时追踪16大行业与16大热门题材",
            "banner_desc": f"当前美东时间 {ny_clock}，支持每 30 秒自动刷新估算日内资金流向。",
        }
    return {
        "state": "POST_CLOSE_TODAY",
        "is_live": False,
        "is_previous_day": False,
        "data_date": data_date,
        "weekday": wd,
        "badge_text": f"⏹ 美股已收盘 · {short_date}({wd})收盘定格",
        "short_tag": f"当期 {data_date} ({wd}) 收盘定格",
        "banner_title": f"美股当期交易日已收盘 — 当前展示为【{data_date} {wd}】16:00 收盘定格资金流",
        "banner_desc": f"当前美东时间 {ny_clock}，当期盘中已结束，数值已定格为该交易日全天收盘汇总。",
    }


def _build_realtime_insights(
    market: str,
    unit: str,
    indices: list[dict[str, Any]],
    industries: list[dict[str, Any]],
    concepts: list[dict[str, Any]],
    etfs: list[dict[str, Any]],
    session_info: dict[str, Any],
) -> list[dict[str, str]]:
    """Build four concise intraday realtime commentary blocks."""
    idx_text = "；".join(
        f"{x['name']} **{x['close']}**（**{x['pct_chg']:+.2f}%**）" for x in indices[:3]
    )
    ind_in = "、".join(
        f"{x['name']}({x['net_flow']:+.2f}{unit}, {x['pct_chg']:+.2f}%)" for x in industries[:3]
    )
    ind_out = "、".join(
        f"{x['name']}({x['net_flow']:+.2f}{unit}, {x['pct_chg']:+.2f}%)"
        for x in sorted(industries, key=lambda r: r["net_flow"])[:3]
    )
    con_in = "、".join(
        f"{x['name']}({x['net_flow']:+.2f}{unit}, {x['pct_chg']:+.2f}%)" for x in concepts[:3]
    )
    con_out = "、".join(
        f"{x['name']}({x['net_flow']:+.2f}{unit}, {x['pct_chg']:+.2f}%)"
        for x in sorted(concepts, key=lambda r: r["net_flow"])[:3]
    )

    broad_etfs = [e for e in etfs if e["category"] == "broad"]
    broad_sum = round(sum(e["net_flow"] for e in broad_etfs), 2)
    top_etf = etfs[0] if etfs else None
    bot_etf = etfs[-1] if etfs else None

    ind_up_cnt = sum(1 for x in industries if x["net_flow"] > 0)
    con_up_cnt = sum(1 for x in concepts if x["net_flow"] > 0)
    etf_detail = ""
    if top_etf and bot_etf:
        etf_detail = (
            f"主动净买入居首的是 **{top_etf['name']}**（{top_etf['net_flow']:+.2f}{unit}，"
            f"涨跌 {top_etf['pct_chg']:+.2f}%）；承压居前的是 **{bot_etf['name']}**（{bot_etf['net_flow']:+.2f}{unit}）。"
        )

    method_note = (
        "行业/概念为公开行情接口主力净额；场内ETF采用内外盘主动买卖额口径"
        if market == "CN"
        else "基于公开实时行情与日内量价资金流乘数（MFM × 成交额）测算"
    )
    tag = session_info.get("short_tag", "")

    return [
        {
            "title": f"大盘走势与资金广度（{tag}）",
            "body": (
                f"{idx_text}。资金广度：行业净流入 **{ind_up_cnt}/{len(industries)}** 个，"
                f"概念题材净流入 **{con_up_cnt}/{len(concepts)}** 个（{method_note}）。"
            ),
        },
        {
            "title": "分行业资金主线",
            "body": f"主力净流入前三行业：{ind_in or '暂无'}；净流出前三行业：{ind_out or '暂无'}。",
        },
        {
            "title": "分题材 / 概念热点",
            "body": f"资金抢筹前三题材：{con_in or '暂无'}；资金撤离前三题材：{con_out or '暂无'}。",
        },
        {
            "title": "监控池 ETF 主动资金动向",
            "body": f"宽基 ETF 主动净流向合计 **{broad_sum:+.2f}{unit}**。{etf_detail}",
        },
    ]


def _serve_cached_realtime(
    market: str,
    cached_ts: float,
    cached_payload: dict[str, Any],
    now_ts: float,
    throttled: bool = False,
) -> dict[str, Any]:
    """Clone cached realtime payload with fresh session metadata and cache/cooldown flags."""
    payload_cached = dict(cached_payload)
    payload_cached["session"] = _evaluate_market_session_status(
        market, payload_cached.get("quote_time", "")
    )
    payload_cached["from_cache"] = True
    payload_cached["cooldown_throttled"] = throttled
    payload_cached["cooldown_remaining"] = (
        round(max(0.0, FORCE_REFRESH_COOLDOWN_SECONDS - (now_ts - cached_ts)), 1)
        if throttled
        else 0.0
    )
    return payload_cached


def get_realtime_flow_data(market: str = "CN", force: bool = False) -> dict[str, Any]:
    """Fetch and assemble realtime sector, theme, and ETF flow data with short TTL cache and force-refresh cooldown."""
    market = market.upper()
    if market not in ("CN", "US"):
        market = "CN"

    now_ts = time.time()
    with _CACHE_LOCK:
        cached = _CACHE.get(market)
        if cached:
            age = now_ts - cached[0]
            if not force and age < CACHE_TTL_SECONDS:
                return _serve_cached_realtime(market, cached[0], cached[1], now_ts, throttled=False)
            if force and age < FORCE_REFRESH_COOLDOWN_SECONDS:
                return _serve_cached_realtime(market, cached[0], cached[1], now_ts, throttled=True)

    with _MARKET_FETCH_LOCKS[market]:
        check_ts = time.time()
        with _CACHE_LOCK:
            cached = _CACHE.get(market)
            if cached:
                age = check_ts - cached[0]
                if not force and age < CACHE_TTL_SECONDS:
                    return _serve_cached_realtime(market, cached[0], cached[1], check_ts, throttled=False)
                if force and age < FORCE_REFRESH_COOLDOWN_SECONDS:
                    return _serve_cached_realtime(market, cached[0], cached[1], check_ts, throttled=True)

        if market == "CN":
            unit = "亿元"
            currency = "RMB"
            indices, etfs, quote_time = _get_cn_realtime_etfs_and_indices()
            industries, concepts, source = _get_cn_industries_and_concepts()
        else:
            unit = "百万美元"
            currency = "USD"
            indices, industries, concepts, etfs, quote_time = _get_us_realtime_all()
            source = "公开行情接口 · 日内资金流模型 (MFM)"

        if not quote_time:
            quote_time = dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")

        session_info = _evaluate_market_session_status(market, quote_time)

        total_etf_active = round(sum(e["net_flow"] for e in etfs), 2)
        total_broad_active = round(sum(e["net_flow"] for e in etfs if e["category"] == "broad"), 2)
        ind_in_cnt = sum(1 for x in industries if x["net_flow"] > 0)
        con_in_cnt = sum(1 for x in concepts if x["net_flow"] > 0)

        quadrant_points = [
            {**x, "kind": "行业"} for x in industries
        ] + [
            {**x, "kind": "题材"} for x in concepts
        ]
        # Deduplicate quadrant points by name + kind
        seen_qp: set[tuple[str, str]] = set()
        dedup_qp: list[dict[str, Any]] = []
        for pt in quadrant_points:
            key = (pt["kind"], pt["name"])
            if key not in seen_qp:
                seen_qp.add(key)
                dedup_qp.append(pt)

        payload = {
            "market": market,
            "currency": currency,
            "unit": unit,
            "source": source,
            "quote_time": quote_time,
            "fetched_at": dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "from_cache": False,
            "cooldown_throttled": False,
            "cooldown_remaining": 0.0,
            "session": session_info,
            "indices": indices,
            "summary": {
                "top_industry": industries[0] if industries else None,
                "bottom_industry": industries[-1] if industries else None,
                "top_concept": concepts[0] if concepts else None,
                "bottom_concept": concepts[-1] if concepts else None,
                "total_etf_active_flow": total_etf_active,
                "total_broad_active_flow": total_broad_active,
                "industry_in_count": ind_in_cnt,
                "industry_total": len(industries),
                "concept_in_count": con_in_cnt,
                "concept_total": len(concepts),
            },
            "insights": _build_realtime_insights(
                market, unit, indices, industries, concepts, etfs, session_info
            ),
            "industries": industries,
            "concepts": concepts,
            "quadrant_points": dedup_qp,
            "etfs": etfs,
        }

        with _CACHE_LOCK:
            _CACHE[market] = (time.time(), payload)
        return payload


def _build_anchored_intraday_curve(
    points: list[tuple[str, float, float]],
    target_net_flow: float,
    pre_close: float | None = None,
) -> list[tuple[str, float]]:
    """Convert intraday (time_hhmm, price, amount) points into a cumulative flow curve anchored to target_net_flow."""
    if not points:
        return []

    raw_cum: list[float] = []
    cum_amt: list[float] = []
    acc_flow = 0.0
    acc_amt = 0.0
    prev_price = pre_close if (pre_close is not None and pre_close > 0) else points[0][1]

    for _, price, amt in points:
        ret = (price - prev_price) / prev_price if prev_price > 0 else 0.0
        delta = amt * math.tanh(ret * 220.0)
        acc_flow += delta
        acc_amt += max(0.0, amt)
        raw_cum.append(acc_flow)
        cum_amt.append(acc_amt)
        if price > 0:
            prev_price = price

    max_abs = max((abs(x) for x in raw_cum), default=0.0)
    if max_abs > 0:
        amp = max(abs(target_net_flow) * 0.45, 0.5)
        scaled = [x / max_abs * amp for x in raw_cum]
    else:
        scaled = [0.0 for _ in raw_cum]

    total_amt = cum_amt[-1]
    scaled_end = scaled[-1]
    n = len(points)
    out: list[tuple[str, float]] = []
    for i, (t_str, _, _) in enumerate(points):
        w = (cum_amt[i] / total_amt) if total_amt > 0 else ((i + 1) / n)
        val = round(scaled[i] + w * (target_net_flow - scaled_end), 2)
        out.append((t_str, val))
    out[-1] = (out[-1][0], round(target_net_flow, 2))
    return out


def _compute_intraday_cache_ttl_seconds(
    market: str, now_dt: dt.datetime | None = None
) -> int:
    """Return dynamic intraday cache TTL: 60s during live/buffer windows, capped at 3600s when closed."""
    tz = ZoneInfo("Asia/Shanghai") if market.upper() == "CN" else ZoneInfo("America/New_York")
    if now_dt is None:
        now_local = dt.datetime.now(tz)
    elif now_dt.tzinfo is None:
        now_local = now_dt.replace(tzinfo=tz)
    else:
        now_local = now_dt.astimezone(tz)

    if now_local.weekday() >= 5:
        return int(INTRADAY_CLOSED_MAX_TTL_SECONDS)

    cur_sec = now_local.hour * 3600 + now_local.minute * 60 + now_local.second
    base_ttl = int(INTRADAY_CACHE_TTL_SECONDS)
    max_ttl = int(INTRADAY_CLOSED_MAX_TTL_SECONDS)

    if market.upper() == "CN":
        # Before morning auction (09:24:00)
        if cur_sec < 9 * 3600 + 24 * 60:
            rem = (9 * 3600 + 25 * 60) - cur_sec - 60
            return int(max(base_ttl, min(max_ttl, rem)))
        # Morning session + 5-min post-close stabilization buffer (09:24:00 .. 11:35:00)
        if cur_sec <= 11 * 3600 + 35 * 60:
            return base_ttl
        # Lunch break (11:35:01 .. 12:58:59)
        if cur_sec < 12 * 3600 + 59 * 60:
            rem = (13 * 3600) - cur_sec - 60
            return int(max(base_ttl, min(max_ttl, rem)))
        # Afternoon session + 10-min post-close stabilization buffer (12:59:00 .. 15:10:00)
        if cur_sec <= 15 * 3600 + 10 * 60:
            return base_ttl
        return max_ttl

    # US market (America/New_York)
    if cur_sec < 9 * 3600 + 29 * 60:
        rem = (9 * 3600 + 30 * 60) - cur_sec - 60
        return int(max(base_ttl, min(max_ttl, rem)))
    if cur_sec <= 16 * 3600 + 10 * 60:
        return base_ttl
    return max_ttl


def _load_local_ths_concept_map() -> tuple[dict[str, str], dict[str, str]]:
    """Load baseline and runtime-cached 30xxxx->88xxxx THS concept mappings from local JSON files."""
    by_code: dict[str, str] = {}
    by_name: dict[str, str] = {}
    for path in (THS_CONCEPT_MAP_BASE_PATH, THS_CONCEPT_MAP_CACHE_PATH):
        if not path.exists():
            continue
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        if not isinstance(raw, dict):
            continue
        for k, v in (raw.get("by_code") or {}).items():
            ks, vs = str(k).strip(), str(v).strip()
            if ks and vs.startswith("88"):
                by_code[ks] = vs
        for k, v in (raw.get("by_name") or {}).items():
            ks, vs = str(k).strip(), str(v).strip()
            if ks and vs.startswith("88"):
                by_name[ks] = vs
    return by_code, by_name


def _fetch_ths_concept_detail_code(cid: str) -> tuple[str, str]:
    """Fetch a single THS concept detail page to resolve its 88xxxx quote platecode."""
    if not cid or cid.startswith("88"):
        return cid, cid if cid.startswith("88") else ""
    sess = _direct_session()
    for proto in ("http", "https"):
        try:
            resp = sess.get(
                f"{proto}://q.10jqka.com.cn/gn/detail/code/{cid}/",
                headers={**HEADERS_BROWSER, "Referer": "http://q.10jqka.com.cn/gn/"},
                timeout=8,
            )
            if not resp.ok:
                continue
            m = re.search(r"(88\d{4})", resp.text)
            if m:
                return cid, m.group(1)
        except Exception:
            continue
    return cid, ""


def build_full_ths_concept_map(
    max_detail_fetch: int = 160, include_gnzjl: bool = True
) -> dict[str, Any]:
    """Build complete THS concept 30xxxx->88xxxx & name->88xxxx mapping and persist runtime cache."""
    by_code, by_name = _load_local_ths_concept_map()
    candidates: dict[str, str] = {}
    sess = _direct_session()

    for proto in ("http", "https"):
        try:
            resp = sess.get(
                f"{proto}://q.10jqka.com.cn/gn/",
                headers={**HEADERS_BROWSER, "Referer": "http://q.10jqka.com.cn/"},
                timeout=10,
            )
            if not resp.ok:
                continue
            resp.encoding = resp.apparent_encoding or "gbk"
            html = resp.text
            m_sec = re.search(r'id="gnSection"[^>]*value=\'([^\']+)\'', html)
            if m_sec:
                raw_map = json.loads(m_sec.group(1))
                for item in raw_map.values():
                    if not isinstance(item, dict):
                        continue
                    pcode = str(item.get("platecode") or "").strip()
                    cid = str(item.get("cid") or "").strip()
                    pname = str(item.get("platename") or "").strip()
                    if pcode.startswith("88"):
                        if cid:
                            by_code[cid] = pcode
                        if pname:
                            by_name[pname] = pcode
            for cid, nm in re.findall(r'/gn/detail/code/(\d{6})/"[^>]*>([^<]+)<', html):
                cid_s = cid.strip()
                nm_s = nm.strip()
                if cid_s and nm_s:
                    candidates[cid_s] = nm_s
            break
        except Exception:
            continue

    if include_gnzjl:
        for order in ("desc", "asc"):
            for page in (1, 2):
                try:
                    rows, _ = _fetch_ths_board_page_with_retry(sess, "gnzjl", order, page)
                    for row in rows:
                        bc = str(row.get("board_code") or "").strip()
                        nm = str(row.get("name") or "").strip()
                        if bc and nm:
                            candidates.setdefault(bc, nm)
                except Exception:
                    continue

    missing = [
        (cid, nm)
        for cid, nm in candidates.items()
        if cid and not cid.startswith("88") and cid not in by_code
    ][:max_detail_fetch]

    if missing:
        name_by_cid = dict(missing)
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
            for cid, qcode in ex.map(_fetch_ths_concept_detail_code, [c for c, _ in missing]):
                if qcode:
                    by_code[cid] = qcode
                    nm = name_by_cid.get(cid, "")
                    if nm:
                        by_name[nm] = qcode

    result = {
        "updated_at": dt.datetime.now(ZoneInfo("Asia/Shanghai")).strftime("%Y-%m-%d %H:%M:%S"),
        "count": len(by_code),
        "by_code": dict(sorted(by_code.items())),
        "by_name": dict(sorted(by_name.items())),
    }
    if len(by_code) >= 200:
        try:
            THS_CONCEPT_MAP_CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
            THS_CONCEPT_MAP_CACHE_PATH.write_text(
                json.dumps(result, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )
        except Exception:
            pass
        with _CACHE_LOCK:
            _THS_CONCEPT_QUOTE_MAP.update(by_code)
            _THS_CONCEPT_NAME_MAP.update(by_name)
    return result


def _ensure_ths_concept_bulk_map(sess: requests.Session) -> None:
    """Populate cid->platecode and platename->platecode maps from local cache/baseline or THS /gn/ (6h TTL)."""
    global _THS_GN_MAP_LOADED_AT
    now_ts = time.time()
    with _CACHE_LOCK:
        if _THS_GN_MAP_LOADED_AT > 0 and (now_ts - _THS_GN_MAP_LOADED_AT) < 21600.0 and _THS_CONCEPT_QUOTE_MAP:
            return

    local_codes, local_names = _load_local_ths_concept_map()
    if local_codes:
        with _CACHE_LOCK:
            _THS_CONCEPT_QUOTE_MAP.update(local_codes)
            _THS_CONCEPT_NAME_MAP.update(local_names)
            if len(_THS_CONCEPT_QUOTE_MAP) >= 250:
                _THS_GN_MAP_LOADED_AT = now_ts
                return

    try:
        resp = sess.get(
            "http://q.10jqka.com.cn/gn/",
            headers={**HEADERS_BROWSER, "Referer": "http://q.10jqka.com.cn/"},
            timeout=10,
        )
        if not resp.ok:
            return
        resp.encoding = resp.apparent_encoding or "gbk"
        m = re.search(r'id="gnSection"[^>]*value=\'([^\']+)\'', resp.text)
        if not m:
            return
        raw_map = json.loads(m.group(1))
        cid_updates: dict[str, str] = {}
        name_updates: dict[str, str] = {}
        for item in raw_map.values():
            if not isinstance(item, dict):
                continue
            pcode = str(item.get("platecode") or "").strip()
            cid = str(item.get("cid") or "").strip()
            pname = str(item.get("platename") or "").strip()
            if pcode.startswith("88"):
                if cid:
                    cid_updates[cid] = pcode
                if pname:
                    name_updates[pname] = pcode
        with _CACHE_LOCK:
            _THS_CONCEPT_QUOTE_MAP.update(cid_updates)
            _THS_CONCEPT_NAME_MAP.update(name_updates)
            _THS_GN_MAP_LOADED_AT = time.time()
    except Exception:
        pass


def _resolve_ths_concept_quote_code(sess: requests.Session, board_code: str, name: str = "") -> str:
    """Resolve THS 30xxxx concept code or name into its 88xxxx quote board code."""
    if board_code and board_code.startswith("88"):
        return board_code
    with _CACHE_LOCK:
        if board_code and board_code in _THS_CONCEPT_QUOTE_MAP:
            return _THS_CONCEPT_QUOTE_MAP[board_code]
        if name and name in _THS_CONCEPT_NAME_MAP:
            return _THS_CONCEPT_NAME_MAP[name]
    if not board_code:
        return ""
    try:
        resp = sess.get(
            f"http://q.10jqka.com.cn/gn/detail/code/{board_code}/",
            headers={**HEADERS_BROWSER, "Referer": "http://q.10jqka.com.cn/gn/"},
            timeout=8,
        )
        m = re.search(r"(88\d{4})", resp.text)
        if m:
            qcode = m.group(1)
            with _CACHE_LOCK:
                _THS_CONCEPT_QUOTE_MAP[board_code] = qcode
                if name:
                    _THS_CONCEPT_NAME_MAP[name] = qcode
            return qcode
    except Exception:
        pass
    return ""


def _parse_ths_time_node(node: dict[str, Any]) -> tuple[str, list[tuple[str, float, float]], float | None]:
    """Parse a single bk_xxxxxx node from THS d.10jqka.com.cn/v4/time/.../last.js."""
    raw_date = str(node.get("date") or "").strip()
    trade_date = (
        f"{raw_date[:4]}-{raw_date[4:6]}-{raw_date[6:8]}" if len(raw_date) == 8 else ""
    )
    pre_close = _safe_float(node.get("pre"), 0.0) or None
    raw_pts = [x for x in str(node.get("data") or "").split(";") if x]
    points: list[tuple[str, float, float]] = []
    for entry in raw_pts:
        cols = entry.split(",")
        if len(cols) < 3 or len(cols[0]) < 4:
            continue
        hhmm = f"{cols[0][:2]}:{cols[0][2:4]}"
        px = _safe_float(cols[1], 0.0)
        amt = _safe_float(cols[2], 0.0)
        if px > 0:
            points.append((hhmm, px, amt))
    return trade_date, points, pre_close


def _fetch_ths_boards_intraday_batch(
    qcodes: list[str],
) -> dict[str, tuple[str, list[tuple[str, float, float]], float | None]]:
    """Sequentially fetch THS 1-minute board intraday points with backoff and split-half backfill."""
    unique_codes = list(dict.fromkeys(c for c in qcodes if c))
    if not unique_codes:
        return {}
    results: dict[str, tuple[str, list[tuple[str, float, float]], float | None]] = {}

    def _try_chunk(chunk: list[str]) -> dict[str, tuple[str, list[tuple[str, float, float]], float | None]]:
        joined = ",".join(f"bk_{c}" for c in chunk)
        out_chunk: dict[str, tuple[str, list[tuple[str, float, float]], float | None]] = {}
        sess = _direct_session()
        for attempt, proto in enumerate(("https", "http", "https")):
            url = f"{proto}://d.10jqka.com.cn/v4/time/{joined}/last.js"
            try:
                resp = sess.get(
                    url,
                    headers={
                        **HEADERS_BROWSER,
                        "Referer": "http://q.10jqka.com.cn/",
                        "Connection": "close",
                    },
                    timeout=8,
                )
                if not resp.ok:
                    time.sleep(0.2 * (attempt + 1))
                    continue
                m = re.search(r"\((\{.*\})\)", resp.text)
                if not m:
                    time.sleep(0.2 * (attempt + 1))
                    continue
                payload = json.loads(m.group(1))
                if not isinstance(payload, dict):
                    time.sleep(0.2 * (attempt + 1))
                    continue
                for c in chunk:
                    node = payload.get(f"bk_{c}")
                    if isinstance(node, dict):
                        td, pts, pc = _parse_ths_time_node(node)
                        if pts:
                            out_chunk[c] = (td, pts, pc)
                if out_chunk:
                    return out_chunk
            except Exception:
                time.sleep(0.2 * (attempt + 1))
        return out_chunk

    # Pass 1: sequential batches of 10 with gentle pacing to avoid THS 502 rate-limits
    for idx, i in enumerate(range(0, len(unique_codes), 10)):
        if idx > 0:
            time.sleep(0.10)
        results.update(_try_chunk(unique_codes[i : i + 10]))

    # Pass 2: split-half (chunk=5) backfill for any missing codes
    missing = [c for c in unique_codes if c not in results]
    if missing:
        for idx, i in enumerate(range(0, len(missing), 5)):
            if idx > 0:
                time.sleep(0.18)
            results.update(_try_chunk(missing[i : i + 5]))
    return results


def _fetch_cn_etf_intraday(
    code: str, exchange: str = ""
) -> tuple[str, list[tuple[str, float, float]], float | None]:
    """Fetch 5-min intraday OHLCV points for a CN ETF from Sina, falling back to Tencent."""
    ex = exchange.upper()
    prefix = "sh" if ex == "SSE" or (ex != "SZSE" and code.startswith(("5", "6"))) else "sz"
    symbol = f"{prefix}{code}"
    sess = _direct_session()

    # Primary: Sina 5m KLine
    try:
        r = sess.get(
            f"https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol={symbol}&scale=5&ma=no&datalen=52",
            timeout=8,
        )
        arr = r.json()
        if isinstance(arr, list) and arr:
            last_day = str(arr[-1].get("day") or "")[:10]
            points: list[tuple[str, float, float]] = []
            for bar in arr:
                day_str = str(bar.get("day") or "")
                if not day_str.startswith(last_day) or len(day_str) < 16:
                    continue
                px = _safe_float(bar.get("close"), 0.0)
                amt = _safe_float(bar.get("amount"), 0.0)
                if px > 0:
                    points.append((day_str[11:16], px, amt))
            if points:
                return last_day, points, None
    except Exception:
        pass

    # Fallback: Tencent minute query (cumulative amounts -> diff per bar)
    try:
        r = sess.get(
            f"https://web.ifzq.gtimg.cn/appstock/app/minute/query?code={symbol}",
            timeout=8,
        )
        node = (r.json().get("data") or {}).get(symbol, {}).get("data") or {}
        raw_date = str(node.get("date") or "").strip()
        trade_date = (
            f"{raw_date[:4]}-{raw_date[4:6]}-{raw_date[6:8]}" if len(raw_date) == 8 else ""
        )
        pts = node.get("data") or []
        points = []
        prev_amt = 0.0
        for row in pts:
            parts = str(row).split()
            if len(parts) < 4 or len(parts[0]) < 4:
                continue
            hhmm = f"{parts[0][:2]}:{parts[0][2:4]}"
            px = _safe_float(parts[1], 0.0)
            cum_amt = _safe_float(parts[3], 0.0)
            delta_amt = max(0.0, cum_amt - prev_amt)
            prev_amt = cum_amt
            if px > 0:
                points.append((hhmm, px, delta_amt))
        return trade_date, points, None
    except Exception:
        return "", [], None


def _fetch_us_intraday(
    symbol: str,
) -> tuple[str, list[tuple[str, float, float]], float | None]:
    """Fetch 5-minute intraday points for a US stock/ETF from Yahoo Finance."""
    import urllib.parse

    encoded = urllib.parse.quote(symbol, safe="")
    url = f"https://query2.finance.yahoo.com/v8/finance/chart/{encoded}?range=1d&interval=5m"
    resp = None
    for trust_env in (False, True):
        try:
            sess = requests.Session()
            sess.trust_env = trust_env
            sess.headers.update(HEADERS_BROWSER)
            r = sess.get(url, timeout=10)
            if r.status_code == 200:
                resp = r
                break
        except Exception:
            continue
    if resp is None:
        return "", [], None

    try:
        res = resp.json()["chart"]["result"][0]
        meta = res.get("meta") or {}
        pre_close = _safe_float(meta.get("chartPreviousClose") or meta.get("previousClose"), 0.0) or None
        ts_list = res.get("timestamp") or []
        quote = (res.get("indicators") or {}).get("quote", [{}])[0]
        closes = quote.get("close") or []
        vols = quote.get("volume") or []

        ny_tz = ZoneInfo("America/New_York")
        raw_points: list[tuple[str, str, float, float]] = []
        for i, ts in enumerate(ts_list):
            c = closes[i] if i < len(closes) else None
            if c is None:
                continue
            px = float(c)
            if px <= 0:
                continue
            v = float(vols[i]) if i < len(vols) and vols[i] is not None else 0.0
            dt_ny = dt.datetime.fromtimestamp(ts, ny_tz)
            raw_points.append((dt_ny.strftime("%Y-%m-%d"), dt_ny.strftime("%H:%M"), px, v * px))
        if not raw_points:
            return "", [], pre_close
        last_day = raw_points[-1][0]
        points = [(hhmm, px, amt) for d, hhmm, px, amt in raw_points if d == last_day]
        return last_day, points, pre_close
    except Exception:
        return "", [], None


def get_realtime_intraday_series(
    market: str = "CN", scope: str = "industries", each: int = 10, force: bool = False
) -> dict[str, Any]:
    """Build intraday cumulative fund flow curves for Top N inflows + Top N outflows in the given scope."""
    m = "US" if market.upper() == "US" else "CN"
    sc = scope if scope in ("industries", "concepts", "etfs") else "industries"
    n_each = max(3, min(20, int(each)))
    cache_key = f"{m}:{sc}:{n_each}"
    now_ts = time.time()
    cur_ttl = _compute_intraday_cache_ttl_seconds(m)

    with _CACHE_LOCK:
        prev_cached = _INTRADAY_CACHE.get(cache_key)
    if not force and prev_cached:
        cached_ts, cached_ttl, cached_payload = prev_cached
        effective_ttl = min(cached_ttl, float(cur_ttl))
        if (now_ts - cached_ts) < effective_ttl:
            return {**cached_payload, "from_cache": True, "cache_ttl": int(effective_ttl)}

    rt = get_realtime_flow_data(market=m, force=False)
    unit = rt.get("unit", "亿元" if m == "CN" else "百万美元")
    raw_items: list[dict[str, Any]] = list(rt.get(sc) or [])
    items_desc = sorted(raw_items, key=lambda x: x.get("net_flow", 0.0), reverse=True)

    inflows = [x for x in items_desc if x.get("net_flow", 0.0) >= 0][:n_each]
    outflows = [x for x in reversed(items_desc) if x.get("net_flow", 0.0) < 0][:n_each]
    seen_codes: set[str] = set()
    targets: list[tuple[dict[str, Any], str]] = []
    for item in inflows:
        key = str(item.get("code") or item.get("name"))
        if key not in seen_codes:
            seen_codes.add(key)
            targets.append((item, "inflow"))
    for item in outflows:
        key = str(item.get("code") or item.get("name"))
        if key not in seen_codes:
            seen_codes.add(key)
            targets.append((item, "outflow"))

    if not targets:
        return {
            "market": m,
            "scope": sc,
            "each": n_each,
            "unit": unit,
            "trade_date": (rt.get("session") or {}).get("data_date", ""),
            "times": [],
            "series": [],
            "from_cache": False,
        }

    built_list: list[dict[str, Any]] = []

    if m == "CN" and sc in ("industries", "concepts"):
        sess = _direct_session()
        if sc == "concepts":
            _ensure_ths_concept_bulk_map(sess)

        qcode_by_target: dict[str, str] = {}
        unresolved: list[tuple[str, str, str]] = []
        for item, _ in targets:
            t_key = str(item.get("code") or item.get("name"))
            bcode = str(item.get("board_code") or "")
            name = str(item.get("name") or "")
            if bcode.startswith("88"):
                qcode_by_target[t_key] = bcode
            elif sc == "concepts":
                with _CACHE_LOCK:
                    qc = _THS_CONCEPT_QUOTE_MAP.get(bcode) or _THS_CONCEPT_NAME_MAP.get(name) or ""
                if qc:
                    qcode_by_target[t_key] = qc
                elif bcode and len(unresolved) < 25:
                    unresolved.append((t_key, bcode, name))

        if unresolved:
            def _res_one(args: tuple[str, str, str]) -> tuple[str, str]:
                tk, bc, nm = args
                return tk, _resolve_ths_concept_quote_code(sess, bc, nm)

            with concurrent.futures.ThreadPoolExecutor(max_workers=min(6, len(unresolved))) as ex:
                for tk, qc in ex.map(_res_one, unresolved):
                    if qc:
                        qcode_by_target[tk] = qc

        in_qcodes: list[str] = []
        out_qcodes: list[str] = []
        for item, direction in targets:
            t_key = str(item.get("code") or item.get("name"))
            qc = qcode_by_target.get(t_key, "")
            if not qc:
                continue
            if direction == "outflow":
                out_qcodes.append(qc)
            else:
                in_qcodes.append(qc)
        interleaved_qcodes: list[str] = []
        for i in range(max(len(in_qcodes), len(out_qcodes))):
            if i < len(in_qcodes):
                interleaved_qcodes.append(in_qcodes[i])
            if i < len(out_qcodes):
                interleaved_qcodes.append(out_qcodes[i])

        batch_map = _fetch_ths_boards_intraday_batch(interleaved_qcodes)
        for item, direction in targets:
            t_key = str(item.get("code") or item.get("name"))
            qc = qcode_by_target.get(t_key, "")
            if not qc or qc not in batch_map:
                continue
            t_date, pts, pre_c = batch_map[qc]
            if not pts:
                continue
            target_flow = float(item.get("net_flow", 0.0))
            full_curve = _build_anchored_intraday_curve(pts, target_flow, pre_c)
            sampled = [
                pt for idx, pt in enumerate(full_curve) if idx % 2 == 0 or idx == len(full_curve) - 1
            ]
            built_list.append(
                {
                    "code": t_key,
                    "name": str(item.get("name") or ""),
                    "direction": direction,
                    "net_flow": round(target_flow, 2),
                    "pct_chg": round(float(item.get("pct_chg", 0.0)), 2),
                    "trade_date": t_date,
                    "curve": sampled,
                }
            )
    else:
        universe = load_universe()
        cn_exchange_map = {
            str(e["code"]): str(e.get("exchange", "")) for e in universe.get("CN", {}).get("etfs", [])
        }

        def _worker(target_pair: tuple[dict[str, Any], str]) -> dict[str, Any] | None:
            item, direction = target_pair
            target_flow = float(item.get("net_flow", 0.0))
            code = str(item.get("code", ""))
            if m == "CN":
                t_date, pts, pre_c = _fetch_cn_etf_intraday(code, cn_exchange_map.get(code, ""))
            else:
                t_date, pts, pre_c = _fetch_us_intraday(code)
            if not pts:
                return None
            curve = _build_anchored_intraday_curve(pts, target_flow, pre_c)
            return {
                "code": str(item.get("code") or item.get("name")),
                "name": str(item.get("name") or ""),
                "direction": direction,
                "net_flow": round(target_flow, 2),
                "pct_chg": round(float(item.get("pct_chg", 0.0)), 2),
                "trade_date": t_date,
                "curve": curve,
            }

        with concurrent.futures.ThreadPoolExecutor(max_workers=min(10, len(targets))) as ex:
            for res in ex.map(_worker, targets):
                if res and res["curve"]:
                    built_list.append(res)

    all_times = sorted({t for s in built_list for t, _ in s["curve"]})
    trade_date = next((s["trade_date"] for s in built_list if s.get("trade_date")), "") or (
        rt.get("session") or {}
    ).get("data_date", "")

    series_out: list[dict[str, Any]] = []
    for s in built_list:
        val_map = dict(s["curve"])
        aligned: list[float] = []
        last_val = 0.0
        for t in all_times:
            if t in val_map:
                last_val = val_map[t]
            aligned.append(last_val)
        series_out.append(
            {
                "code": s["code"],
                "name": s["name"],
                "direction": s["direction"],
                "net_flow": s["net_flow"],
                "pct_chg": s["pct_chg"],
                "values": aligned,
            }
        )

    write_ttl = _compute_intraday_cache_ttl_seconds(m)
    expected_in = sum(1 for _, d in targets if d != "outflow")
    expected_out = sum(1 for _, d in targets if d == "outflow")
    actual_in = sum(1 for s in series_out if s.get("direction") != "outflow")
    actual_out = sum(1 for s in series_out if s.get("direction") == "outflow")
    is_healthy = (
        len(series_out) > 0
        and (expected_in == 0 or actual_in > 0)
        and (expected_out == 0 or actual_out > 0)
        and len(series_out) >= max(1, int(len(targets) * 0.75))
    )

    if not is_healthy and prev_cached:
        prev_payload = prev_cached[2]
        prev_series = prev_payload.get("series") or []
        prev_in = sum(1 for s in prev_series if s.get("direction") != "outflow")
        prev_out = sum(1 for s in prev_series if s.get("direction") == "outflow")
        if (
            prev_payload.get("trade_date") == trade_date
            and len(prev_series) > len(series_out)
            and (expected_in == 0 or prev_in > 0)
            and (expected_out == 0 or prev_out > 0)
        ):
            return {**prev_payload, "from_cache": True, "cache_ttl": write_ttl}

    payload = {
        "market": m,
        "scope": sc,
        "each": n_each,
        "unit": unit,
        "trade_date": trade_date,
        "times": all_times,
        "series": series_out,
        "cache_ttl": write_ttl,
        "from_cache": False,
    }
    if is_healthy:
        with _CACHE_LOCK:
            _INTRADAY_CACHE[cache_key] = (time.time(), float(write_ttl), payload)
    return payload

