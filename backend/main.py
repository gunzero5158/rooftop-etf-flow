"""FastAPI web server for Rooftop ETF Flow (天台ETF资金流)."""

from __future__ import annotations

import datetime as dt
import os
import re
import secrets
import threading
import time
from typing import Any, Literal
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, PlainTextResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend import __version__
from backend.analyzer import (
    generate_markdown_report,
    get_dashboard_data,
    get_etf_detail_history,
)
from backend.db import (
    BASE_DIR,
    get_latest_sync,
    init_db,
    load_universe,
    save_universe,
    sync_meta_from_universe,
)
from backend.fetcher_cn import sync_cn_data
from backend.fetcher_us import sync_us_data
from backend.national_team import build_cn_all_history_payload, build_national_team_payload
from backend.realtime import get_realtime_flow_data, get_realtime_intraday_series

FRONTEND_DIR = BASE_DIR / "frontend"
REPORT_PATH = BASE_DIR / "docs" / "reports" / "latest_analysis_report.md"
TZ_CN = ZoneInfo("Asia/Shanghai")
AUTO_SYNC_SLOTS = ((8, 40), (17, 30), (21, 0))

_SYNC_LOCK = threading.Lock()
_SYNC_STATE: dict[str, Any] = {
    "running": False,
    "last_trigger": "",
    "last_started_at": "",
    "last_finished_at": "",
    "last_error": "",
    "results": {},
}
_SCHEDULER_STARTED = False

app = FastAPI(
    title="Rooftop ETF Flow API",
    description="天台ETF资金流 - A股与美股宽基/行业ETF真实份额资金流向看板",
    version=__version__,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_api_noindex_header(request: Request, call_next):
    """Prevent search engines from indexing JSON/API endpoints directly."""
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers.setdefault("X-Robots-Tag", "noindex, nofollow")
    return response


def _run_sync_locked(
    market: Literal["CN", "US", "ALL"] = "ALL",
    days: int = 30,
    trigger: str = "manual",
) -> dict[str, Any]:
    """Execute market sync under a mutex lock and track execution status."""
    with _SYNC_LOCK:
        _SYNC_STATE["running"] = True
        _SYNC_STATE["last_trigger"] = trigger
        _SYNC_STATE["last_started_at"] = dt.datetime.now(TZ_CN).strftime("%Y-%m-%d %H:%M:%S")
        _SYNC_STATE["last_error"] = ""
        results: dict[str, Any] = {}
        try:
            if market in ("CN", "ALL"):
                results["CN"] = sync_cn_data(lookback_days=days)
            if market in ("US", "ALL"):
                results["US"] = sync_us_data(lookback_days=days)
            report_path = generate_markdown_report(REPORT_PATH)
            _SYNC_STATE["results"] = results
            _SYNC_STATE["last_finished_at"] = dt.datetime.now(TZ_CN).strftime("%Y-%m-%d %H:%M:%S")
            return {
                "status": "ok",
                "results": results,
                "report_path": str(report_path),
            }
        except Exception as exc:
            _SYNC_STATE["last_error"] = str(exc)
            raise
        finally:
            _SYNC_STATE["running"] = False


def _has_missed_weekday_since(last_date_str: str, today_cn: dt.date) -> bool:
    """Return True if at least one full weekday passed after last_date_str before today_cn."""
    if not last_date_str:
        return True
    try:
        last_d = dt.date.fromisoformat(last_date_str[:10])
    except ValueError:
        return True
    cur = last_d + dt.timedelta(days=1)
    while cur < today_cn:
        if cur.weekday() < 5:
            return True
        cur += dt.timedelta(days=1)
    return False


def _auto_sync_scheduler() -> None:
    """Background daemon that catches up stale data on boot and runs scheduled daily syncs."""
    try:
        today_cn = dt.datetime.now(TZ_CN).date()
        cn_sync = get_latest_sync("CN")
        us_sync = get_latest_sync("US")
        cn_stale = not cn_sync or _has_missed_weekday_since(cn_sync.get("latest_flow_date", ""), today_cn)
        us_stale = not us_sync or _has_missed_weekday_since(us_sync.get("latest_flow_date", ""), today_cn)
        if cn_stale or us_stale:
            _run_sync_locked(market="ALL", days=20, trigger="startup_catchup")
    except Exception:
        pass

    executed_slots: set[str] = set()
    while True:
        time.sleep(30)
        try:
            now_cn = dt.datetime.now(TZ_CN)
            # Run scheduled slots Mon-Fri, plus Sat 08:40 for US Friday night settlement
            if now_cn.weekday() == 6:
                continue
            for slot_h, slot_m in AUTO_SYNC_SLOTS:
                if now_cn.weekday() == 5 and (slot_h, slot_m) != (8, 40):
                    continue
                slot_key = f"{now_cn.strftime('%Y-%m-%d')}_{slot_h:02d}:{slot_m:02d}"
                if slot_key in executed_slots:
                    continue
                slot_dt = now_cn.replace(hour=slot_h, minute=slot_m, second=0, microsecond=0)
                diff_sec = (now_cn - slot_dt).total_seconds()
                if 0 <= diff_sec <= 180:
                    executed_slots.add(slot_key)
                    _run_sync_locked(market="ALL", days=20, trigger=f"cron_{slot_h:02d}{slot_m:02d}")
        except Exception:
            continue


@app.on_event("startup")
def _on_startup() -> None:
    """Ensure SQLite schema, ETF metadata, and background sync scheduler are started."""
    global _SCHEDULER_STARTED
    init_db()
    if not _SCHEDULER_STARTED:
        _SCHEDULER_STARTED = True
        t = threading.Thread(target=_auto_sync_scheduler, name="rooftop-auto-sync", daemon=True)
        t.start()


class SyncRequest(BaseModel):
    market: Literal["CN", "US", "ALL"] = "ALL"
    days: int = Field(default=30, ge=5, le=120)


class AddEtfRequest(BaseModel):
    market: Literal["CN", "US"]
    code: str = Field(..., min_length=1, max_length=16)
    name: str = Field(..., min_length=1, max_length=64)
    sector_name: str = ""
    exchange: str = ""
    category: Literal["broad", "sector", "theme", "macro"] = "theme"
    cluster_id: str = "custom_watch"
    cluster_name: str = "自定义关注"
    style: str = "growth"
    national_team_core: bool = False


def _get_admin_token() -> str:
    """Return optional admin token from environment; empty string disables auth for local dev."""
    return os.getenv("ROOFTOP_ADMIN_TOKEN", "").strip()


def _verify_admin_token(
    x_admin_token: str | None = Header(default=None, alias="X-Admin-Token"),
) -> None:
    """Require matching X-Admin-Token header when ROOFTOP_ADMIN_TOKEN is configured."""
    expected = _get_admin_token()
    if not expected:
        return
    if not x_admin_token or not secrets.compare_digest(x_admin_token.strip(), expected):
        raise HTTPException(
            status_code=401,
            detail="管理员口令错误或未提供，请先输入口令后再执行此操作",
        )


@app.get("/api/health")
def health() -> dict[str, Any]:
    """Health check endpoint."""
    return {
        "status": "ok",
        "version": __version__,
        "admin_protected": bool(_get_admin_token()),
    }


@app.get("/api/v1/etf-flow/dashboard")
def api_dashboard(
    market: Literal["CN", "US"] = Query(default="CN"),
    period: Literal["1d", "5d", "20d", "60d"] = Query(default="5d"),
) -> dict:
    """Return aggregated dashboard analytics for a market and period."""
    return get_dashboard_data(market=market, period=period)


@app.get("/api/v1/etf-flow/national-team/history")
def api_national_team_history() -> dict:
    """Return long-horizon (2023-10 to present) national-team core ETF pool history."""
    payload = build_national_team_payload()
    if not payload or not payload.get("dates"):
        raise HTTPException(status_code=503, detail="国家队长周期历史尚未初始化，请先执行历史回填")
    return payload


@app.get("/api/v1/etf-flow/history/cn-all")
def api_cn_all_history() -> dict:
    """Return compact long-horizon (2023-10 to present) history for all monitored CN ETFs."""
    payload = build_cn_all_history_payload()
    if not payload or not payload.get("dates"):
        raise HTTPException(status_code=503, detail="A股全市场长周期历史尚未初始化，请先执行历史回填")
    return payload


@app.get("/api/v1/etf-flow/realtime")
def api_realtime(
    market: Literal["CN", "US"] = Query(default="CN"),
    force: bool = Query(default=False),
) -> dict:
    """Return realtime intraday sector, theme, and monitored ETF fund flow data."""
    return get_realtime_flow_data(market=market, force=force)


@app.get("/api/v1/etf-flow/realtime/intraday")
def api_realtime_intraday(
    market: Literal["CN", "US"] = Query(default="CN"),
    scope: Literal["industries", "concepts", "etfs"] = Query(default="industries"),
    each: int = Query(default=10, ge=3, le=20),
    force: bool = Query(default=False),
) -> dict:
    """Return intraday cumulative fund flow series for top inflows and outflows."""
    return get_realtime_intraday_series(market=market, scope=scope, each=each, force=force)


@app.get("/api/v1/etf-flow/etf/{market}/{code}")
def api_etf_detail(
    market: Literal["CN", "US"],
    code: str,
    limit: int = Query(default=90, ge=10, le=200),
) -> dict:
    """Return daily historical price, share, and net flow series for one ETF."""
    detail = get_etf_detail_history(market=market, code=code.upper(), limit=limit)
    if not detail:
        raise HTTPException(status_code=404, detail=f"ETF {market}:{code} not found")
    return detail


@app.get("/api/v1/etf-flow/universe")
def api_universe() -> dict:
    """Return current configured ETF and benchmark index universe."""
    return load_universe()


@app.get("/api/v1/etf-flow/sync/status")
def api_sync_status() -> dict[str, Any]:
    """Return current background/manual sync state and latest sync records for CN and US."""
    return {
        **_SYNC_STATE,
        "CN": get_latest_sync("CN"),
        "US": get_latest_sync("US"),
    }


@app.post("/api/v1/etf-flow/sync", dependencies=[Depends(_verify_admin_token)])
def api_sync(req: SyncRequest) -> dict:
    """Trigger incremental or lookback data synchronization and regenerate report."""
    return _run_sync_locked(market=req.market, days=req.days, trigger="manual")


@app.post("/api/v1/etf-flow/universe/add", dependencies=[Depends(_verify_admin_token)])
def api_add_etf(req: AddEtfRequest) -> dict:
    """Add a new ETF to config/etf_universe.json, sync its historical data, and return status."""
    market = req.market.upper()
    code = req.code.strip().upper() if market == "US" else req.code.strip()

    universe = load_universe()
    etf_list = universe[market]["etfs"]
    if any(e["code"] == code for e in etf_list):
        raise HTTPException(status_code=400, detail=f"标的 {code} 已在 {market} 监控池中")

    exchange = req.exchange.strip().upper()
    if not exchange:
        if market == "CN":
            exchange = "SSE" if code.startswith(("5", "6")) else "SZSE"
        else:
            exchange = "NYSE"

    new_item = {
        "code": code,
        "name": req.name.strip(),
        "sector_name": req.sector_name.strip() or req.name.strip(),
        "exchange": exchange,
        "category": req.category,
        "cluster_id": req.cluster_id.strip() or "custom_watch",
        "cluster_name": req.cluster_name.strip() or "自定义关注",
        "style": req.style.strip() or "growth",
        "national_team_core": req.national_team_core,
    }
    etf_list.append(new_item)
    save_universe(universe)
    sync_meta_from_universe()

    if market == "CN":
        sync_res = sync_cn_data(lookback_days=75, target_codes=[code])
    else:
        sync_res = sync_us_data(lookback_days=75, target_codes=[code])

    generate_markdown_report(REPORT_PATH)
    return {
        "status": "ok",
        "added": new_item,
        "sync": sync_res,
    }


@app.get("/api/v1/etf-flow/report")
def api_get_report() -> dict[str, str]:
    """Return latest generated Markdown analysis report."""
    if not REPORT_PATH.exists():
        generate_markdown_report(REPORT_PATH)
    return {
        "path": str(REPORT_PATH),
        "content": REPORT_PATH.read_text(encoding="utf-8"),
    }


@app.get("/api/v1/etf-flow/report/download", response_class=PlainTextResponse)
def api_download_report() -> PlainTextResponse:
    """Download latest Markdown analysis report as .md attachment."""
    if not REPORT_PATH.exists():
        generate_markdown_report(REPORT_PATH)
    content = REPORT_PATH.read_text(encoding="utf-8")
    return PlainTextResponse(
        content=content,
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": "attachment; filename=rooftop_etf_flow_report.md"},
    )


if FRONTEND_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")

    _EN_SEO_HEAD = """<!-- SEO_HEAD_START -->
  <title>Rooftop ETF Flow — US &amp; China ETF Primary-Market Net Flows &amp; Intraday Sector Rotation</title>
  <meta name="description" content="Rooftop ETF Flow tracks official primary-market ETF creation/redemption net flows from SSE, SZSE, and ETFdb alongside live intraday sector and theme money flows across US &amp; China A-share markets, weighted index buy-level anchors, and 4-quadrant rotation." />
  <meta name="keywords" content="ETF fund flow,US ETF creation redemption,SPY QQQ ETF flow,China A-share ETF flow,CSI 300 ETF flow,intraday sector money flow,sector rotation dashboard,ETFdb flow tracker,Rooftop ETF Flow" />
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1" />
  <meta name="theme-color" content="#0b1018" />
  <link rel="canonical" href="https://flow.rooftopquant.com/en/" />
  <link rel="alternate" hreflang="zh-CN" href="https://flow.rooftopquant.com/" />
  <link rel="alternate" hreflang="en" href="https://flow.rooftopquant.com/en/" />
  <link rel="alternate" hreflang="x-default" href="https://flow.rooftopquant.com/" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Rooftop ETF Flow" />
  <meta property="og:locale" content="en_US" />
  <meta property="og:locale:alternate" content="zh_CN" />
  <meta property="og:url" content="https://flow.rooftopquant.com/en/" />
  <meta property="og:title" content="Rooftop ETF Flow — US &amp; China ETF Primary-Market Flows &amp; Intraday Sector Rotation" />
  <meta property="og:description" content="Track authentic primary-market ETF creation/redemption net flows, broad-index cluster weighted price anchors, large/small-cap style spreads, and 4-quadrant sector rotation." />
  <meta property="og:image" content="https://flow.rooftopquant.com/og-card-en.png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="Rooftop ETF Flow US &amp; China ETF Fund Flow Dashboard Preview" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="Rooftop ETF Flow | US &amp; China ETF Flow Dashboard" />
  <meta name="twitter:description" content="Official primary-market ETF creation/redemption net flows + intraday sector and theme rotation monitor for US &amp; China equities." />
  <meta name="twitter:image" content="https://flow.rooftopquant.com/og-card-en.png" />
  <link rel="preconnect" href="https://cdn.tailwindcss.com" crossorigin />
  <link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin />
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%23111822'/%3E%3Cpath d='M7 7v18h18M22.7 12l-5.1 5.2-2.8-2.7L11 18.3' fill='none' stroke='%232dd4bf' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E" />
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebApplication",
        "name": "Rooftop ETF Flow",
        "alternateName": "天台ETF资金流",
        "url": "https://flow.rooftopquant.com/en/",
        "applicationCategory": "FinanceApplication",
        "operatingSystem": "Web",
        "inLanguage": "en-US",
        "isAccessibleForFree": true,
        "description": "Combines exchange-official post-market ETF creation/redemption net flows with live intraday sector and theme money flow to track institutional allocation preferences, weighted index anchors, and 4-quadrant rotation across US and China A-share markets.",
        "publisher": {
          "@type": "Organization",
          "name": "Rooftop Quant",
          "url": "https://flow.rooftopquant.com/en/"
        }
      },
      {
        "@type": "FAQPage",
        "mainEntity": [
          {
            "@type": "Question",
            "name": "How are post-market ETF official net inflows calculated?",
            "acceptedAnswer": {
              "@type": "Answer",
              "text": "China A-share flows multiply daily official SSE/SZSE share count changes by daily NAV (in RMB 100M). US ETF flows use ETFdb primary-market creation/redemption net flows ($M), avoiding secondary-market block trade noise."
            }
          },
          {
            "@type": "Question",
            "name": "What is the difference between post-market share flow and intraday flow?",
            "acceptedAnswer": {
              "@type": "Answer",
              "text": "Post-market official flows reflect primary-market institutional and subscription demand across 1D/5D/20D/60D windows plus weighted index price anchors. Intraday flow tracks 20 US sectors & 20 US themes (Money Flow Multiplier model) and 90 A-share industries & 350+ concepts for real-time rotation."
            }
          },
          {
            "@type": "Question",
            "name": "Which core US and China ETFs & index clusters are covered?",
            "acceptedAnswer": {
              "@type": "Answer",
              "text": "US coverage includes SPY/VOO/IVV (S&P 500), QQQ/QQQM (Nasdaq 100), IWM/DIA, TLT/GLD macro anchors, SPDR 11 sectors, and thematic ETFs (SMH, IGV, URA, XBI, ITA). China A-share coverage spans CSI 300, SSE 50, CSI 500/1000, CSI A500, ChiNext/STAR clusters, and sector/thematic ETFs."
            }
          },
          {
            "@type": "Question",
            "name": "How often is data updated?",
            "acceptedAnswer": {
              "@type": "Answer",
              "text": "Post-market creation/redemption snapshots incrementally sync Monday-Saturday at 08:45, 09:15, 17:30, and 21:00 BJT. Intraday money flows refresh every 30 seconds with edge caching."
            }
          }
        ]
      }
    ]
  }
  </script>
  <!-- SEO_HEAD_END -->"""

    _EN_SEO_FAQ = """<!-- SEO_FAQ_START -->
    <!-- Collapsible SEO FAQ & Methodology Guide -->
    <details class="card-panel px-4 py-3 border-[#263244]/80 bg-[#0d141d]/90">
      <summary class="cursor-pointer select-none flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#d8e1ea]">
        <span class="flex items-center gap-2">
          <span class="badge-tag bg-[#2dd4bf]/15 text-[#5eead4] border border-[#2dd4bf]/35" data-i18n="faq_badge">Methodology &amp; FAQ</span>
          <span data-i18n="faq_summary">ETF Fund Flow Definitions &amp; Frequently Asked Questions</span>
        </span>
        <span class="text-[11px] font-normal text-[#8b98aa]" data-i18n="faq_expand">Expand for methodology &amp; ETF universe coverage</span>
      </summary>
      <div class="mt-3 pt-3 border-t border-[#263244]/70 grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px] text-[#9aa7b8] leading-relaxed">
        <div>
          <h2 class="text-xs font-semibold text-[#5eead4] mb-1" data-i18n="faq_q1_t">1. How are post-market ETF net inflows calculated?</h2>
          <p data-i18n="faq_q1_b">China A-share ETFs multiply official daily SSE/SZSE share changes by daily NAV (RMB 100M). US ETFs use ETFdb primary-market Creation/Redemption net flows ($M), filtering out market-maker secondary-market block trade noise.</p>
        </div>
        <div>
          <h2 class="text-xs font-semibold text-[#5eead4] mb-1" data-i18n="faq_q2_t">2. Post-market share flow vs. intraday money flow?</h2>
          <p data-i18n="faq_q2_b">Post-market share flows reveal 1D/5D/20D/60D primary-market allocation and weighted index buy-level anchors. Intraday money flows cover 20 US sectors &amp; 20 themes (MFM model) plus 90 China industries &amp; 350+ concepts for real-time rotation.</p>
        </div>
        <div>
          <h2 class="text-xs font-semibold text-[#5eead4] mb-1" data-i18n="faq_q3_t">3. Which core broad clusters and sectors are tracked?</h2>
          <p data-i18n="faq_q3_b">US coverage includes SPY/VOO/IVV, QQQ/QQQM, IWM/DIA, TLT/GLD, all 11 SPDR sectors, and thematic ETFs (SMH, IGV, URA). China A-shares track CSI 300, SSE 50, CSI 500/1000, CSI A500, ChiNext/STAR, and key sector ETFs.</p>
        </div>
        <div>
          <h2 class="text-xs font-semibold text-[#5eead4] mb-1" data-i18n="faq_q4_t">4. Update schedule and deep-link URL parameters</h2>
          <p data-i18n-html="faq_q4_b_html">Post-market snapshots sync Mon-Sat at 08:45, 09:15, 17:30, and 21:00 BJT; intraday flows refresh every 30s. Supports deep links such as <code class="text-[#cbd5e1]">/en/?market=US&amp;period=20d</code> or <code class="text-[#cbd5e1]">/en/?view=realtime</code>.</p>
        </div>
      </div>
      <noscript>
        <p class="mt-2 text-xs text-[#cbd5e1]">Note: Rooftop ETF Flow requires JavaScript to render ECharts visualizations and interactive filters; static Markdown reports are available via <a class="text-[#2dd4bf] underline" href="/api/v1/etf-flow/report/download">the Markdown Report API</a>.</p>
      </noscript>
    </details>
    <!-- SEO_FAQ_END -->"""

    def _localize_index_html_en(raw_html: str) -> str:
        """Render English SSR HTML metadata and FAQ for /en/ crawlers."""
        html = (
            raw_html.replace('<html lang="zh-CN">', '<html lang="en" data-lang="en">')
            .replace(">天台ETF资金流</h1>", ">Rooftop ETF Flow</h1>")
        )
        html = re.sub(
            r'<button type="button" class="seg-btn active" data-lang="zh">中文</button>\s*<button type="button" class="seg-btn" data-lang="en">EN</button>',
            '<button type="button" class="seg-btn" data-lang="zh">中文</button>\n          <button type="button" class="seg-btn active" data-lang="en">EN</button>',
            html,
            count=1,
        )
        html = re.sub(r"<!-- SEO_HEAD_START -->[\s\S]*?<!-- SEO_HEAD_END -->", _EN_SEO_HEAD, html, count=1)
        html = re.sub(r"<!-- SEO_FAQ_START -->[\s\S]*?<!-- SEO_FAQ_END -->", _EN_SEO_FAQ, html, count=1)
        html = re.sub(
            r'<span data-i18n="footer_text">[\s\S]*?</span>',
            f'<span data-i18n="footer_text">Rooftop ETF Flow v{__version__} · Post-Market Shares: SSE / SZSE / ETFdb · Intraday Flow: Public Quote APIs + Model Estimates · Auto-sync 08:40 / 17:30 / 21:00 BJT</span>',
            html,
            count=1,
        )
        return html

    @app.get("/robots.txt", response_class=PlainTextResponse)
    def serve_robots() -> PlainTextResponse:
        """Serve robots.txt for search engine crawlers."""
        content = (
            "User-agent: *\n"
            "Allow: /\n"
            "Allow: /en/\n"
            "Allow: /static/\n"
            "Allow: /og-card.png\n"
            "Allow: /og-card-en.png\n"
            "Allow: /api/v1/etf-flow/dashboard\n"
            "Allow: /api/v1/etf-flow/realtime\n"
            "Allow: /api/v1/etf-flow/report\n"
            "Disallow: /api/v1/etf-flow/realtime/intraday\n"
            "Disallow: /api/\n\n"
            "Sitemap: https://flow.rooftopquant.com/sitemap.xml\n"
        )
        return PlainTextResponse(content=content, media_type="text/plain; charset=utf-8")

    @app.get("/sitemap.xml")
    def serve_sitemap() -> PlainTextResponse:
        """Serve bilingual XML sitemap with hreflang annotations."""
        cn_sync = get_latest_sync("CN") or {}
        us_sync = get_latest_sync("US") or {}
        lastmod = (
            cn_sync.get("latest_flow_date")
            or us_sync.get("latest_flow_date")
            or dt.datetime.now(TZ_CN).strftime("%Y-%m-%d")
        )
        xml = (
            '<?xml version="1.0" encoding="UTF-8"?>\n'
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n'
            '        xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'
            "  <url>\n"
            "    <loc>https://flow.rooftopquant.com/</loc>\n"
            '    <xhtml:link rel="alternate" hreflang="zh-CN" href="https://flow.rooftopquant.com/" />\n'
            '    <xhtml:link rel="alternate" hreflang="en" href="https://flow.rooftopquant.com/en/" />\n'
            '    <xhtml:link rel="alternate" hreflang="x-default" href="https://flow.rooftopquant.com/" />\n'
            f"    <lastmod>{lastmod}</lastmod>\n"
            "    <changefreq>daily</changefreq>\n"
            "    <priority>1.0</priority>\n"
            "  </url>\n"
            "  <url>\n"
            "    <loc>https://flow.rooftopquant.com/en/</loc>\n"
            '    <xhtml:link rel="alternate" hreflang="zh-CN" href="https://flow.rooftopquant.com/" />\n'
            '    <xhtml:link rel="alternate" hreflang="en" href="https://flow.rooftopquant.com/en/" />\n'
            '    <xhtml:link rel="alternate" hreflang="x-default" href="https://flow.rooftopquant.com/" />\n'
            f"    <lastmod>{lastmod}</lastmod>\n"
            "    <changefreq>daily</changefreq>\n"
            "    <priority>0.9</priority>\n"
            "  </url>\n"
            "</urlset>\n"
        )
        return PlainTextResponse(content=xml, media_type="application/xml; charset=utf-8")

    @app.get("/og-card.png")
    def serve_og_card() -> FileResponse:
        """Serve Chinese Open Graph social share image."""
        og_path = FRONTEND_DIR / "og-card.png"
        if not og_path.exists():
            raise HTTPException(status_code=404, detail="og-card.png not found")
        return FileResponse(str(og_path), media_type="image/png")

    @app.get("/og-card-en.png")
    def serve_og_card_en() -> FileResponse:
        """Serve English Open Graph social share image."""
        og_path = FRONTEND_DIR / "og-card-en.png"
        if not og_path.exists():
            raise HTTPException(status_code=404, detail="og-card-en.png not found")
        return FileResponse(str(og_path), media_type="image/png")

    @app.get("/en")
    def redirect_en_slash(request: Request) -> RedirectResponse:
        """Redirect /en to canonical /en/ preserving query string."""
        qs = f"?{request.url.query}" if request.url.query else ""
        return RedirectResponse(url=f"/en/{qs}", status_code=301)

    @app.get("/en/", response_class=HTMLResponse)
    def serve_index_en() -> HTMLResponse:
        """Serve English SSR-localized dashboard SPA."""
        raw_html = (FRONTEND_DIR / "index.html").read_text(encoding="utf-8")
        return HTMLResponse(
            content=_localize_index_html_en(raw_html),
            headers={"Cache-Control": "no-cache, must-revalidate", "Content-Language": "en"},
        )

    @app.get("/")
    def serve_index() -> FileResponse:
        """Serve the Rooftop ETF Flow dashboard SPA."""
        return FileResponse(
            str(FRONTEND_DIR / "index.html"),
            headers={"Cache-Control": "no-cache, must-revalidate", "Content-Language": "zh-CN"},
        )
