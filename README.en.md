# Rooftop ETF Flow `v1.2.1`

**Language:** [中文](README.md) | English

**Live English Dashboard:** [https://flow.rooftopquant.com/en/](https://flow.rooftopquant.com/en/) ｜ **中文官网:** [https://flow.rooftopquant.com/](https://flow.rooftopquant.com/)

![Rooftop ETF Flow Dashboard Preview](frontend/og-card-en.png)

> A dual-mode quantitative dashboard tracking **authentic primary-market ETF creation/redemption net flows** and **live intraday sector & theme rotation** across **US and China A-share markets**—filtering out secondary-market volume noise to reveal institutional positioning and intraday leadership.

---

## Key Features

### 1. Post-Market Primary-Market Net Flows (Creation / Redemption)
- **Authentic Flow Measurement**:
  - **US Market**: Tracks ETFdb primary-market Creation/Redemption net flows (`$M`), eliminating secondary-market market-maker block trade distortion.
  - **China A-Shares**: Computes daily net inflows/outflows (`RMB 100M`) directly from official SSE & SZSE daily fund share count changes multiplied by daily NAV.
- **Multi-Horizon Windows**: Switch instantly across `1D / 5D / 20D / 60D` windows to compare daily inflection points with quarterly accumulation trends.
- **Broad-Index Cluster Weighted Price Anchors**: Aggregates peer ETFs tracking the same benchmark (e.g., `SPY/VOO/IVV` S&P 500, `QQQ/QQQM` Nasdaq 100, `IWM/DIA`, `TLT/GLD` macro anchors, plus China CSI 300, SSE 50, CSI 500/1000, CSI A500, and ChiNext/STAR clusters) to compute capital-weighted institutional buy levels and distance from current spot price.
- **Style Spread & Deterministic Insights**: Automatically calculates large-cap core vs. small/growth style divergence and generates concise market summaries.

### 2. Four-Quadrant Sector Rotation & ETF Drilldown
- **Flow vs. Return 4-Quadrant Scatter Chart**: Categorizes sector and thematic ETFs into:
  - **Uptrend Tailwind** (positive return + net inflows)
  - **Dip Buying / Contrarian Accumulation** (negative return + net inflows)
  - **Profit Taking** (positive return + net redemptions)
  - **Weak Outflow** (negative return + net redemptions)
- **60-Day Individual ETF Drilldown**: Click any ETF row or bar chart item to inspect daily net flows, price vs. cumulative flow overlay, and weighted anchor member breakdowns.

### 3. Live Intraday Money Flow Monitor
- **US Intraday Engine (MFM Model)**: Tracks **20 US sectors**, **20 thematic clusters** (Semiconductors, AI Software, Nuclear/Uranium, Defense, Biotech, Crypto/Bitcoin, etc.), and watchlist ETFs using a Money Flow Multiplier intraday model alongside live returns and anchor tickers.
- **China A-Share Panoramic Scan**: Monitors **90 A-share industries**, **350+ concept themes** with top-gaining bellwether stocks, and watchlist ETF active buy/sell imbalances.
- **30-Second Auto-Refresh**: Toggle automatic 30-second polling or trigger manual force refreshes during active market hours.

### 4. Bilingual UI, Market Themes & Productivity Tools
- **Instant CN / EN Switching**: Seamless header language toggle between Chinese and English, backed by dedicated SSR entry points (`/en/` and `/`) and shareable deep-link parameters (such as `/en/?market=US&period=20d` or `/en/?view=realtime`).
- **Global Color Scheme Switch**: Toggle between **Green-Up / Red-Down** and **Red-Up / Green-Down** across all charts, KPIs, and tables.
- **Custom Watchlist Expansion**: Add new ETF symbols dynamically right inside the UI with index cluster mapping.
- **Markdown Recap Reports**: Preview and download multi-horizon Markdown review reports for both US and China A-share markets.

---

## Featured Articles

- [Why Primary-Market ETF Flows Matter More Than Trading Volume — Introducing Rooftop ETF Flow](docs/articles/intro-en.md)
- [为什么我看重 ETF“一级市场份额”而不是成交额？—— 天台ETF资金流设计思路与实战用法](docs/articles/intro-zh.md)

---

## Local Quick Start

```bash
# 1. Install dependencies
pip install -r requirements.txt

# 2. Sync latest US & China A-share ETF flows and generate Markdown report
python sync_and_report.py --market ALL --days 85

# 3. Launch the local dashboard server
uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

Once running, open:
- English UI: `http://127.0.0.1:8000/en/`
- Chinese UI: `http://127.0.0.1:8000/`

---

## Disclaimer

All charts, weighted price anchors, and generated insights in this project are produced deterministically from public exchange and market data sources for research and informational purposes only. Nothing on this site constitutes financial advice or a recommendation to buy or sell any security.
