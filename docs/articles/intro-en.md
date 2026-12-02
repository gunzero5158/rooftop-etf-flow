# Why Primary-Market ETF Flows Matter More Than Trading Volume — Introducing Rooftop ETF Flow

- **Live English Dashboard:** [https://flow.rooftopquant.com/en/](https://flow.rooftopquant.com/en/)
- **中文版官网:** [https://flow.rooftopquant.com/](https://flow.rooftopquant.com/)

Most retail market terminals display **secondary-market trading volume** or intraday order-book sweeps when claiming "money is flowing into an ETF." Yet because ETFs rely on market makers, authorized participants (APs), and continuous creation/redemption arbitrage, high trading turnover does not necessarily mean net new capital entered the fund.

**Rooftop ETF Flow** ([flow.rooftopquant.com/en/](https://flow.rooftopquant.com/en/)) is built to separate authentic primary-market capital commitments from intraday market-making noise—while pairing that institutional compass with live intraday sector and theme rotation across both **US and China A-share equities**.

---

## 1. Secondary-Market Volume vs. Primary-Market Creation/Redemption

When volatility spikes in `SPY`, `QQQ`, or China CSI 300 ETFs, market makers and statistical arbitrage desks continuously quote and hedge both sides of the book. Secondary-market dollar volume can surge 3x on a choppy day even while total fund shares outstanding remain flat—or worse, decline due to end-of-day redemptions.

In **Post-Market Official Flows** mode, Rooftop ETF Flow strips away secondary-market chatter:
- **US Market**: Pulls primary-market Creation/Redemption net flows (`$M`) from ETFdb across core broad-market benchmarks (`SPY`, `VOO`, `IVV`, `QQQ`, `QQQM`, `IWM`, `DIA`, `TLT`, `GLD`), all 11 SPDR sectors, and leading thematic ETFs (`SMH`, `IGV`, `URA`, `XBI`, `ITA`).
- **China A-Shares**: Collects daily official share count changes published directly by the Shanghai Stock Exchange (SSE) and Shenzhen Stock Exchange (SZSE), multiplied by daily fund NAV (`RMB 100M`).

Switch seamlessly across **`1D / 5D / 20D / 60D`** windows to spot single-day reversals or multi-month institutional accumulation regimes.

---

## 2. Weighted Index Price Anchors: Knowing Where Size Actually Stepped In

Tracking a single ETF ticker can hide the bigger picture—S&P 500 passive capital splits across `SPY`, `VOO`, and `IVV`, just as China CSI 300 flows split across several multi-hundred-billion-RMB funds.

Rooftop ETF Flow groups peer ETFs into **Broad-Index Clusters** and computes a **flow-weighted index price anchor**: the average index level weighted by daily net inflows over your chosen horizon (`5D`, `20D`, `60D`), alongside current spot deviation (`%`). Instead of guessing whether a bounce is real or dead-cat, you can see whether price is reclaiming or breaking below where primary-market buyers actually deployed capital.

---

## 3. Four-Quadrant Sector Rotation: Separating Chase Flows from Dip Buying

Sometimes price drops for five straight days while institutional ETF shares steadily rise—a classic **contrarian accumulation** footprint that price charts alone hide.

The dashboard's interactive **4-Quadrant Rotation Chart** maps every sector and thematic ETF by **Horizon Return (%)** vs. **Cumulative Net Flow**:
- **Uptrend Tailwind**: Positive price momentum backed by net share creations.
- **Dip Buying / Accumulation**: Price pullback met with steady primary-market inflows.
- **Profit Taking**: Rallying price accompanied by net redemptions into strength.
- **Weak Outflow**: Falling price paired with ongoing redemptions.

Click any ETF in the table or bar chart to drill down into a **60-day daily flow vs. price overlay** modal.

---

## 4. Intraday Money Flow Engine for Active Trading Hours

Post-market creation/redemption reveals strategic positioning; intraday money flow reveals live rotation:
- **US Intraday Engine**: Applies a **Money Flow Multiplier (MFM)** model across **20 US sectors**, **20 thematic groups** (Semiconductors, AI/Software, Uranium/Nuclear, Defense, Cloud, Biotech, etc.), and watchlist ETFs.
- **China A-Share Panoramic Scan**: Scans **90 A-share industries**, **350+ concept themes** with top-gaining bellwethers, and active ETF bid/ask imbalances.
- Supports **30-second auto-refresh**, instant **CN / EN language switching**, **Green-Up / Red-Down vs. Red-Up / Green-Down** theme toggling, and downloadable **Markdown recap reports**.

---

## Try Live Shareable Views

- **English Home (Default):** [https://flow.rooftopquant.com/en/](https://flow.rooftopquant.com/en/)
- **US 20-Day Primary-Market Flows:** [https://flow.rooftopquant.com/en/?market=US&period=20d](https://flow.rooftopquant.com/en/?market=US&period=20d)
- **US Live Intraday Sectors & Themes:** [https://flow.rooftopquant.com/en/?view=realtime&market=US](https://flow.rooftopquant.com/en/?view=realtime&market=US)
- **China A-Share Flows (Chinese UI):** [https://flow.rooftopquant.com/](https://flow.rooftopquant.com/)

*Disclaimer: Rooftop ETF Flow publishes deterministic analytics derived from public exchange and market data for research purposes only. Nothing herein constitutes investment advice.*
