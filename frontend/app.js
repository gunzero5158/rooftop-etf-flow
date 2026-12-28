(() => {
  const I18N = window.ROOFTOP_I18N;

  function detectInitialLang() {
    try {
      const params = new URLSearchParams(window.location.search);
      const qLang = (params.get("lang") || "").toLowerCase();
      if (qLang === "en") return "en";
      if (qLang === "zh" || qLang === "zh-cn") return "zh";
    } catch {
      // Ignore search parse failures
    }
    if (
      window.location.pathname.startsWith("/en") ||
      (document.documentElement.dataset.lang || "").toLowerCase() === "en" ||
      (document.documentElement.lang || "").toLowerCase().startsWith("en")
    ) {
      return "en";
    }
    return "zh";
  }

  const initialLang = detectInitialLang();
  let defaultScheme = initialLang === "en" ? "green-up" : "red-up";
  let savedToken = "";
  try {
    const savedScheme = localStorage.getItem("rooftop_color_scheme");
    if (savedScheme === "red-up" || savedScheme === "green-up") {
      defaultScheme = savedScheme;
    }
    savedToken = sessionStorage.getItem("rooftop_admin_token") || "";
  } catch {
    // Ignore storage access errors
  }

  const state = {
    lang: initialLang, // "zh" | "en"
    viewMode: "postmarket", // "postmarket" | "realtime"
    market: initialLang === "en" ? "US" : "CN",
    period: "5d",
    categoryFilter: "all",
    search: "",
    sortKey: "net_flow",
    sortDesc: true,
    tsFlowMode: "core", // "core" | "market_broad" | "sector"
    pmSectorMode: "group", // "group" | "cluster" | "etf"
    pmQMode: "matrix", // "matrix" | "scatter"
    data: null,

    // Full 62 CN ETFs multi-year history (loaded on demand for custom table ranges & single-ETF modal)
    cnAllData: null,
    cnAllLoading: null,
    detailRangePreset: "sync", // "sync" | "6m" | "1y" | "2y" | "all" | "custom"
    detailStartIdx: 0,
    detailEndIdx: 0,

    // National Team 9-ETF core pool long-horizon overview
    ntData: null,
    ntRangePreset: "all", // "all" | "2y" | "1y" | "6m" | "custom"
    ntStartIdx: 0,
    ntEndIdx: 0,
    ntChartMode: "value", // "value" | "shares"
    ntZoomSyncing: false,
    ntZoomTimer: null,

    // Single ETF Detail Modal state
    modalCode: null,
    modalIsLong: false,
    modalRangePreset: "1y", // "60d" | "6m" | "1y" | "2y" | "all" | "custom"
    modalStartIdx: 0,
    modalEndIdx: 0,
    modalChartMode: "flow", // "flow" | "shares"
    modalZoomSyncing: false,
    modalZoomTimer: null,

    rtData: null,
    rtTab: "industries", // "industries" | "concepts" | "etfs"
    rtSearch: "",
    rtSortKey: "net_flow",
    rtSortDesc: true,
    rtIndEach: 10, // 10 | 20
    rtConEach: 10, // 10 | 20
    rtEtfEach: 10, // 10 | 20
    rtIndChartType: "bar", // "bar" | "line"
    rtConChartType: "bar", // "bar" | "line"
    rtEtfChartType: "bar", // "bar" | "line"
    rtIntradayCache: {},
    rtQDim: "industries", // "industries" | "concepts"
    rtQMode: "matrix", // "matrix" | "scatter"
    rtAutoRefresh: false,
    rtTimer: null,
    colorScheme: defaultScheme, // "red-up" | "green-up"
    detailPayload: null,
    adminProtected: false,
    adminToken: savedToken,
  };

  function isEn() {
    return state.lang === "en";
  }

  function trName(name, code = null) {
    return I18N ? I18N.translateEntityName(name, code, state.lang) : name || "";
  }

  function trUnit(unit) {
    return I18N ? I18N.translateUnit(unit, state.lang) : unit;
  }

  function trQuad(q) {
    return I18N ? I18N.translateQuadrant(q, state.lang) : q || "";
  }

  function trText(key, fallback = "") {
    return I18N?.DICT?.[state.lang]?.[key] || fallback;
  }

  async function loadHealthInfo() {
    try {
      const res = await fetch("/api/health");
      if (!res.ok) return;
      const info = await res.json();
      state.adminProtected = Boolean(info.admin_protected);
      updateAdminControlsVisibility();
    } catch {
      // Ignore health probe failures
    }
  }

  function updateAdminControlsVisibility() {
    const showAdmin =
      !state.adminProtected ||
      new URLSearchParams(window.location.search).get("admin") === "1";
    ["btn-add-etf", "btn-sync"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.classList.toggle("hidden", !showAdmin);
    });
  }

  function ensureAdminToken(forcePrompt = false) {
    if (!state.adminProtected && !forcePrompt) {
      return state.adminToken || "";
    }
    if (!forcePrompt && state.adminToken) {
      return state.adminToken;
    }
    const promptMsg = isEn()
      ? "Public admin protection is enabled. Enter admin token (ROOFTOP_ADMIN_TOKEN):"
      : "当前站点已启用公网管理防护，请输入管理员口令 (ROOFTOP_ADMIN_TOKEN)：";
    const input = window.prompt(promptMsg);
    if (!input || !input.trim()) {
      return null;
    }
    const token = input.trim();
    state.adminToken = token;
    try {
      sessionStorage.setItem("rooftop_admin_token", token);
    } catch {
      // Ignore storage write errors
    }
    return token;
  }

  function clearAdminToken() {
    state.adminToken = "";
    try {
      sessionStorage.removeItem("rooftop_admin_token");
    } catch {
      // Ignore storage write errors
    }
  }

  const charts = {
    timeseries: null,
    clusters: null,
    sectors: null,
    quadrant: null,
    ntMain: null,
    detail: null,
    rtIndustries: null,
    rtConcepts: null,
    rtQuadrant: null,
    rtEtfs: null,
  };

  function isPositiveRed() {
    return state.colorScheme !== "green-up";
  }

  function colorForVal(val) {
    if (val > 0) return isPositiveRed() ? "#f23645" : "#089981";
    if (val < 0) return isPositiveRed() ? "#089981" : "#f23645";
    return "#8b98aa";
  }

  function colorUp() {
    return isPositiveRed() ? "#f23645" : "#089981";
  }

  function colorDown() {
    return isPositiveRed() ? "#089981" : "#f23645";
  }

  function classForVal(val) {
    if (val > 0) return isPositiveRed() ? "text-[#f23645]" : "text-[#089981]";
    if (val < 0) return isPositiveRed() ? "text-[#089981]" : "text-[#f23645]";
    return "text-[#8b98aa]";
  }

  function makeFlowLegendGradient() {
    const posColor = isPositiveRed() ? "#f23645" : "#089981";
    const negColor = isPositiveRed() ? "#089981" : "#f23645";
    return new echarts.graphic.LinearGradient(0, 0, 1, 0, [
      { offset: 0, color: posColor },
      { offset: 0.49, color: posColor },
      { offset: 0.51, color: negColor },
      { offset: 1, color: negColor },
    ]);
  }

  function fmtSigned(val, decimals = 2, suffix = "") {
    if (val === null || val === undefined || Number.isNaN(val)) return "--";
    const num = Number(val);
    const sign = num > 0 ? "+" : "";
    return `${sign}${num.toFixed(decimals)}${suffix}`;
  }

  function fmtNum(val, decimals = 2) {
    if (val === null || val === undefined || Number.isNaN(val)) return "--";
    return Number(val).toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }

  function escapeHtml(str) {
    return String(str)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  }

  function renderMarkdownBold(text) {
    return escapeHtml(text).replace(/\*\*(.+?)\*\*/g, '<strong class="text-white font-semibold">$1</strong>');
  }

  function getOrInitChart(key, domId) {
    if (!charts[key]) {
      const el = document.getElementById(domId);
      if (el) {
        charts[key] = echarts.init(el);
      }
    }
    return charts[key];
  }

  function resizeAllCharts() {
    Object.values(charts).forEach((c) => {
      if (c) c.resize();
    });
  }

  // ==================== POST-MARKET DASHBOARD ====================

  async function loadDashboard() {
    const res = await fetch(`/api/v1/etf-flow/dashboard?market=${state.market}&period=${state.period}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.data = await res.json();
    renderAll();
  }

  function renderAll() {
    const d = state.data;
    if (!d) return;
    const en = isEn();
    const u = trUnit(d.unit);
    const periodText = I18N ? I18N.translatePeriodLabel(d.period, d.period_label, state.lang) : d.period_label;

    document.getElementById("lbl-flow-window").textContent =
      d.flow_start_date && d.flow_end_date
        ? `${d.flow_start_date} ~ ${d.flow_end_date} (${periodText})`
        : "--";
    document.getElementById("lbl-price-date").textContent = d.latest_price_date || "--";
    const pmPill = document.getElementById("hero-pm-date-pill");
    if (pmPill) {
      pmPill.textContent = d.flow_end_date
        ? en
          ? `Settled ${d.flow_end_date}`
          : `份额结算至 ${d.flow_end_date}`
        : en
          ? "Official Share Settlement"
          : "官方份额结算";
    }

    document.getElementById("unit-badge-1").textContent = u;
    document.getElementById("unit-badge-2").textContent = u;
    document.getElementById("lbl-core-title").textContent =
      d.market === "CN"
        ? en
          ? "Core Broad Proxy (CSI 300 / SSE 50)"
          : "汪汪队宽基 (300/50)"
        : en
          ? "Core S&P 500 Pool (SPY/VOO/IVV)"
          : "标普500核心宽基 (SPY/VOO/IVV)";
    const mktBroadTitleEl = document.getElementById("lbl-mkt-broad-title");
    if (mktBroadTitleEl) {
      mktBroadTitleEl.textContent =
        d.market === "CN"
          ? en
            ? "Market Broad (A500/500/1000/STAR)"
            : "市场化宽基 (A500/500/1000/双创等)"
          : en
            ? "Growth & Small-Cap (QQQ/IWM/DIA)"
            : "成长与中小盘宽基 (QQQ/IWM/DIA)";
    }
    const pmInsightsSubEl = document.getElementById("pm-insights-sub");
    if (pmInsightsSubEl) {
      pmInsightsSubEl.textContent =
        d.market === "CN"
          ? en
            ? "Deterministic quantitative digest combining core broad proxy, market broad clusters, and sector share changes"
            : "结合汪汪队宽基、市场化宽基与全市场板块份额变动由规则引擎自动提炼"
          : en
            ? "Deterministic quantitative digest combining S&P 500 core, growth/small-cap broad clusters, and sector share changes"
            : "结合标普500核心宽基、成长与中小盘宽基及全市场行业板块份额变动由规则引擎自动提炼";
    }
    const tsCoreBtn = document.querySelector('#ts-flow-mode [data-tsmode="core"]');
    const tsBroadBtn = document.querySelector('#ts-flow-mode [data-tsmode="market_broad"]');
    if (tsCoreBtn) {
      tsCoreBtn.textContent =
        d.market === "CN" ? (en ? "Core Proxy" : "汪汪队") : en ? "S&P 500 Core" : "标普500核心";
    }
    if (tsBroadBtn) {
      tsBroadBtn.textContent =
        d.market === "CN" ? (en ? "Market Broad" : "市场宽基") : en ? "Growth/Small" : "纳指/中小盘";
    }
    const clsTitleEl = document.getElementById("chart-clusters-title");
    const clsSubEl = document.getElementById("chart-clusters-sub");
    if (clsTitleEl && clsSubEl) {
      clsTitleEl.textContent =
        d.market === "CN"
          ? en
            ? "Broad Index Clusters: Core Proxy vs Market Broad"
            : "宽基阵营拆解：汪汪队(300/50) vs 市场化宽基"
          : en
            ? "US Broad Index Cluster Net Flows"
            : "美股宽基簇净流向对比";
      clsSubEl.textContent =
        d.market === "CN"
          ? en
            ? "★ marks CSI 300 / SSE 50 core proxy pool (non-official public share data); others are market broad clusters"
            : "★ 为沪深300/上证50宽基簇（民间戏称“汪汪队”代理池，非官方持仓披露），其余为市场化宽基簇"
          : en
            ? "Compare primary-market net flows across S&P 500, Nasdaq 100, and Small-Cap / Dow clusters"
            : "对比标普500 (SPY/VOO/IVV)、纳指100 (QQQ/QQQM) 与中小盘道指 (IWM/DIA) 一级市场净申赎";
    }

    renderIndices(d);
    renderKpis(d);
    renderInsights(d, "insights-grid");
    renderTimeSeriesChart(d);
    renderClustersChart(d);
    renderSectorsChart(d);
    renderQuadrantChart(d);
    syncNationalTeamSectionVisibility();
    renderTable();
  }

  function renderIndices(d) {
    const en = isEn();
    const dayTag = en ? "1D" : "日";
    const chgPrefix = en ? `${d.period.toUpperCase()} Chg: ` : `${d.period.toUpperCase()}涨跌：`;
    const container = document.getElementById("indices-strip");
    container.innerHTML = d.indices
      .map((idx) => {
        const latestCls = classForVal(idx.latest_pct_chg, d.market);
        const periodCls = classForVal(idx.period_pct_chg, d.market);
        const dispName = trName(idx.name, idx.code);
        return `
          <div class="card-panel px-3.5 py-3">
            <div class="flex items-center justify-between text-xs">
              <span class="font-semibold text-[#d8e1ea]">${escapeHtml(dispName)}</span>
              <span class="text-[11px] text-[#787b86]">${escapeHtml(idx.code)}</span>
            </div>
            <div class="flex items-baseline justify-between mt-1.5 tabular-nums">
              <span class="text-lg font-bold text-white">${fmtNum(idx.latest_close, 2)}</span>
              <span class="text-xs font-semibold ${latestCls}">${fmtSigned(idx.latest_pct_chg, 2, "%")} <span class="text-[10px] text-[#787b86] font-normal">${dayTag}</span></span>
            </div>
            <div class="flex items-center justify-between mt-1 text-[11px] text-[#8b98aa] tabular-nums">
              <span>${chgPrefix}<strong class="${periodCls}">${fmtSigned(idx.period_pct_chg, 2, "%")}</strong></span>
              <span>${fmtNum(idx.period_low, 0)}~${fmtNum(idx.period_high, 0)}</span>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function renderKpis(d) {
    const s = d.summary;
    const en = isEn();
    const u = trUnit(d.unit);

    const mktBroadVal =
      s.total_market_broad_flow !== undefined
        ? s.total_market_broad_flow
        : Number((s.total_broad_flow - s.total_core_flow).toFixed(2));
    const elBroad = document.getElementById("kpi-broad-flow");
    elBroad.textContent = fmtSigned(mktBroadVal, 2, ` ${u}`);
    elBroad.className = `text-2xl font-bold mt-1.5 tabular-nums ${classForVal(mktBroadVal, d.market)}`;
    const elBroadSub = document.getElementById("kpi-broad-sub");
    if (elBroadSub) {
      elBroadSub.textContent = en
        ? `Total Broad Net Flow: ${fmtSigned(s.total_broad_flow, 2, ` ${u}`)}`
        : `全宽基合计净流向：${fmtSigned(s.total_broad_flow, 2, ` ${u}`)}`;
    }

    const elCore = document.getElementById("kpi-core-flow");
    elCore.textContent = fmtSigned(s.total_core_flow, 2, ` ${u}`);
    elCore.className = `text-2xl font-bold mt-1.5 tabular-nums ${classForVal(s.total_core_flow, d.market)}`;

    const badge = document.getElementById("kpi-stance-badge");
    badge.textContent = I18N ? I18N.translateStance(s.stance_label, state.lang) : s.stance_label;
    if (s.stance_tone === "bullish") {
      badge.className = isPositiveRed()
        ? "badge-tag bg-[#f23645]/15 text-[#f23645] border border-[#f23645]/35 shrink-0"
        : "badge-tag bg-[#089981]/15 text-[#089981] border border-[#089981]/35 shrink-0";
    } else if (s.stance_tone === "caution" || s.stance_tone === "bearish") {
      badge.className = isPositiveRed()
        ? "badge-tag bg-[#089981]/15 text-[#089981] border border-[#089981]/35 shrink-0"
        : "badge-tag bg-[#f23645]/15 text-[#f23645] border border-[#f23645]/35 shrink-0";
    } else {
      badge.className = "badge-tag bg-[#2dd4bf]/15 text-[#5eead4] border border-[#2dd4bf]/45 shrink-0";
    }

    const anchorEl = document.getElementById("kpi-anchor-point");
    if (s.weighted_anchor_point !== null && s.weighted_anchor_point !== undefined) {
      const idxName = d.market === "CN" ? (en ? "CSI 300" : "沪深300") : en ? "S&P 500" : "标普500";
      let txt = en
        ? `Weighted Anchor: ${idxName} ${fmtNum(s.weighted_anchor_point, 2)}`
        : `${d.market === "CN" ? "汪汪队点位锚" : "流入加权点位锚"}：${idxName} ${fmtNum(s.weighted_anchor_point, 2)}`;
      if (d.market === "CN" && s.weighted_alt_point) {
        txt += ` / ${en ? "SSE" : "上证"} ${fmtNum(s.weighted_alt_point, 2)}`;
      }
      anchorEl.textContent = txt;
    } else {
      anchorEl.textContent = en
        ? "Weighted Anchor: No positive core-inflow days"
        : "加权买入点位锚：周期内无正流入交易日";
    }

    const elSector = document.getElementById("kpi-sector-flow");
    elSector.textContent = fmtSigned(s.total_sector_flow, 2, ` ${u}`);
    elSector.className = `text-2xl font-bold mt-1.5 tabular-nums ${classForVal(s.total_sector_flow, d.market)}`;
    const secCountTxt =
      s.sector_total_count !== undefined
        ? en
          ? `${s.sector_in_count}/${s.sector_total_count} Positive · `
          : `净流入板块 ${s.sector_in_count}/${s.sector_total_count} 个 · `
        : "";
    document.getElementById("kpi-macro-sub").textContent = en
      ? `${secCountTxt}Macro Hedges: ${fmtSigned(s.total_macro_flow, 2, ` ${u}`)}`
      : `${secCountTxt}跨境/避险锚：${fmtSigned(s.total_macro_flow, 2, ` ${u}`)}`;

    const elLarge = document.getElementById("kpi-large-flow");
    elLarge.textContent = fmtSigned(s.large_flow, 1, u);
    elLarge.className = `text-lg font-bold tabular-nums ${classForVal(s.large_flow, d.market)}`;

    const elSmall = document.getElementById("kpi-small-flow");
    elSmall.textContent = fmtSigned(s.small_growth_flow, 1, u);
    elSmall.className = `text-lg font-bold tabular-nums ${classForVal(s.small_growth_flow, d.market)}`;

    const styleEl = document.getElementById("kpi-style-verdict");
    const shortVerdict = en && I18N ? I18N.buildEnglishStyleVerdict(s, u) : s.style_short || s.style_summary;
    styleEl.textContent = shortVerdict;
    styleEl.title = en ? shortVerdict : s.style_summary || shortVerdict;
  }

  function renderInsights(d, targetId, titleColorClass = "text-[#5eead4]") {
    const grid = document.getElementById(targetId);
    const en = isEn();
    let list = d.insights || [];
    if (en && I18N) {
      const u = trUnit(d.unit);
      list =
        targetId === "rt-insights-grid"
          ? I18N.buildEnglishRealtimeInsights(d, u)
          : I18N.buildEnglishPostMarketInsights(d, u);
    }
    grid.innerHTML = list
      .map(
        (item) => `
        <div class="zq-insight-card p-3.5">
          <div class="font-semibold ${titleColorClass} mb-1">${escapeHtml(item.title)}</div>
          <div class="text-[#d1d4dc] leading-relaxed">${renderMarkdownBold(item.body)}</div>
        </div>
      `
      )
      .join("");
  }

  function renderTimeSeriesChart(d) {
    const chart = getOrInitChart("timeseries", "chart-timeseries");
    if (!chart) return;

    const en = isEn();
    const u = trUnit(d.unit);
    const ts = d.time_series || [];
    const dates = ts.map((x) => x.trade_date);
    const benchCloses = ts.map((x) => x.bench_close);

    const isCN = d.market === "CN";
    const benchName = isCN ? (en ? "CSI 300 Level" : "沪深300点位") : en ? "S&P 500 Level" : "标普500点位";
    const coreLabel = isCN
      ? en
        ? "Core Broad Proxy (300/50)"
        : "汪汪队宽基(300/50)"
      : en
        ? "S&P 500 Core (SPY/VOO/IVV)"
        : "标普核心配置";
    const mktBroadLabel = isCN
      ? en
        ? "Market Broad (A500/500/1000/STAR)"
        : "市场化宽基(A500/500/1000/双创等)"
      : en
        ? "Growth & Small-Cap (QQQ/IWM/DIA)"
        : "成长与中小盘宽基";
    const secLabel = en ? "All Sectors Total" : "各板块合计流向";

    let barSeriesName = coreLabel;
    let lineSeriesName = secLabel;
    let barRaw = ts.map((x) => x.core_flow ?? 0);
    let lineRaw = ts.map((x) => x.sector_flow ?? 0);
    let subText = isCN
      ? en
        ? "Bars isolate CSI 300 / SSE 50 core proxy primary flows; teal dotted line compares total sector flows"
        : "剔除中小盘与双创噪音，柱图纯看沪深300/上证50（民间戏称“汪汪队”代理池）；虚线对比全市场各板块流向"
      : en
        ? "Bars show S&P 500 flagship primary flows (SPY/VOO/IVV); teal dotted line compares aggregate sector flows"
        : "柱图纯看标普500三大旗舰配置盘(SPY/VOO/IVV)；虚线对比美股各行业与题材板块合计流向";

    if (state.tsFlowMode === "market_broad") {
      barSeriesName = mktBroadLabel;
      lineSeriesName = coreLabel;
      barRaw = ts.map((x) => x.market_broad_flow ?? Number(((x.broad_flow || 0) - (x.core_flow || 0)).toFixed(2)));
      lineRaw = ts.map((x) => x.core_flow ?? 0);
      subText = isCN
        ? en
          ? "Bars show market-driven broad clusters (A500/500/1000/STAR/ChiNext/2000); dotted line compares Core Proxy"
          : "柱图展示市场化活跃宽基(A500/中证500/1000/双创/2000/深100/A50)；虚线对比汪汪队宽基流向"
        : en
          ? "Bars show Nasdaq 100, Russell 2000 & Dow flows (QQQ/IWM/DIA); dotted line compares S&P 500 Core"
          : "柱图展示纳指100与罗素道指宽基(QQQ/IWM/DIA)；虚线对比标普500核心配置流向";
    } else if (state.tsFlowMode === "sector") {
      barSeriesName = secLabel;
      lineSeriesName = coreLabel;
      barRaw = ts.map((x) => x.sector_flow ?? 0);
      lineRaw = ts.map((x) => x.core_flow ?? 0);
      subText = isCN
        ? en
          ? "Bars show aggregate daily sector/theme ETF primary flows; dotted line compares Core Proxy"
          : "柱图展示全市场行业与题材板块 ETF 每日净流向合计；虚线对比汪汪队宽基流向"
        : en
          ? "Bars show aggregate US sector & theme ETF primary flows; dotted line compares S&P 500 Core"
          : "柱图展示全市场行业与题材板块 ETF 每日净流向合计；虚线对比标普500核心配置流向";
    }

    const barData = barRaw.map((v) => ({
      value: v,
      itemStyle: { color: colorForVal(v, d.market), borderRadius: v >= 0 ? [3, 3, 0, 0] : [0, 0, 3, 3] },
    }));

    document.getElementById("chart-ts-title").textContent = en
      ? `${benchName} vs ${barSeriesName} (Last 60 Trading Days)`
      : `${benchName} vs ${barSeriesName}（近60交易日）`;
    const subEl = document.getElementById("chart-ts-sub");
    if (subEl) subEl.textContent = subText;

    const selectedDates = ts.filter((x) => x.in_selected_period).map((x) => x.trade_date);
    const markAreaData =
      selectedDates.length > 0
        ? [
            [
              { xAxis: selectedDates[0], itemStyle: { color: "rgba(45, 212, 191, 0.09)" } },
              { xAxis: selectedDates[selectedDates.length - 1] },
            ],
          ]
        : [];

    const markLineData = [];
    if (d.summary.weighted_anchor_point) {
      const validCloses = benchCloses.filter((v) => typeof v === "number" && Number.isFinite(v));
      const minClose = validCloses.length ? Math.min(...validCloses) : d.summary.weighted_anchor_point;
      const maxClose = validCloses.length ? Math.max(...validCloses) : d.summary.weighted_anchor_point;
      const span = maxClose - minClose;
      const relPos = span > 0 ? (d.summary.weighted_anchor_point - minClose) / span : 0.5;
      const labelPos = relPos > 0.82 ? "insideStartBottom" : "insideStartTop";
      markLineData.push({
        yAxis: d.summary.weighted_anchor_point,
        name: en ? "Weighted Anchor" : isCN ? "汪汪队点位锚" : "标普流入加权锚",
        lineStyle: { color: "#f59e0b", type: "dashed", width: 1.5 },
        label: {
          position: labelPos,
          distance: 6,
          formatter: `${en ? "Anchor" : isCN ? "汪汪队锚" : "标普加权锚"} ${fmtNum(d.summary.weighted_anchor_point, 2)}`,
          color: "#fbbf24",
          fontSize: 11,
          fontWeight: 600,
          backgroundColor: "rgba(17, 24, 34, 0.88)",
          borderColor: "rgba(245, 158, 11, 0.5)",
          borderWidth: 1,
          borderRadius: 4,
          padding: [2, 6],
        },
      });
    }

    chart.setOption(
      {
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "cross" },
          backgroundColor: "#111822",
          borderColor: "#263244",
          textStyle: { color: "#d8e1ea", fontSize: 12 },
          formatter: (params) => {
            if (!params || !params.length) return "";
            const idx = params[0].dataIndex;
            const row = ts[idx];
            const mktB =
              row.market_broad_flow !== undefined
                ? row.market_broad_flow
                : Number(((row.broad_flow || 0) - (row.core_flow || 0)).toFixed(2));
            return `
              <div style="font-weight:600;margin-bottom:4px;">${row.trade_date}</div>
              <div>${benchName}: <b>${row.bench_close}</b> (${fmtSigned(row.bench_pct, 2, "%")})</div>
              <div>${coreLabel}: <b>${fmtSigned(row.core_flow, 2, " " + u)}</b></div>
              <div>${mktBroadLabel}: <b>${fmtSigned(mktB, 2, " " + u)}</b></div>
              <div>${secLabel}: <b>${fmtSigned(row.sector_flow, 2, " " + u)}</b></div>
            `;
          },
        },
        legend: {
          data: [benchName, barSeriesName, lineSeriesName],
          textStyle: { color: "#8b98aa", fontSize: 11 },
          top: 0,
        },
        grid: { left: 52, right: 56, top: 34, bottom: 28 },
        xAxis: {
          type: "category",
          data: dates,
          axisLine: { lineStyle: { color: "#263244" } },
          axisLabel: { color: "#8b98aa", fontSize: 10 },
        },
        yAxis: [
          {
            type: "value",
            name: u,
            nameTextStyle: { color: "#787b86", fontSize: 11 },
            splitLine: { lineStyle: { color: "rgba(148,163,184,0.1)" } },
            axisLabel: { color: "#8b98aa", fontSize: 11 },
          },
          {
            type: "value",
            name: en ? "Index" : "点位",
            scale: true,
            nameTextStyle: { color: "#787b86", fontSize: 11 },
            splitLine: { show: false },
            axisLabel: { color: "#8b98aa", fontSize: 11 },
          },
        ],
        series: [
          {
            name: barSeriesName,
            type: "bar",
            itemStyle: { color: makeFlowLegendGradient() },
            data: barData,
            barMaxWidth: 14,
          },
          {
            name: lineSeriesName,
            type: "line",
            data: lineRaw,
            smooth: 0.25,
            showSymbol: false,
            itemStyle: { color: "#2dd4bf" },
            lineStyle: { color: "#2dd4bf", width: 1.8, type: "dotted" },
            // Attach markArea to a line series so ECharts aligns category bounds accurately (bar series shifts markArea left)
            markArea: { silent: true, data: markAreaData },
          },
          {
            name: benchName,
            type: "line",
            yAxisIndex: 1,
            data: benchCloses,
            smooth: 0.2,
            showSymbol: false,
            itemStyle: { color: "#fbbf24" },
            lineStyle: { color: "#fbbf24", width: 2.2 },
            markLine: { silent: true, symbol: "none", data: markLineData },
          },
        ],
      },
      true
    );
  }

  function renderClustersChart(d) {
    const chart = getOrInitChart("clusters", "chart-clusters");
    if (!chart) return;

    const en = isEn();
    const u = trUnit(d.unit);
    const clusters = [...(d.broad_clusters || [])].reverse();
    const names = clusters.map((c) => {
      const cname = trName(c.cluster_name);
      return d.market === "CN" && c.national_team_core ? `★ ${cname}` : cname;
    });
    const values = clusters.map((c) => ({
      value: c.net_flow,
      itemStyle: { color: colorForVal(c.net_flow, d.market), borderRadius: c.net_flow >= 0 ? [0, 4, 4, 0] : [4, 0, 0, 4] },
    }));

    chart.setOption(
      {
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          backgroundColor: "#111822",
          borderColor: "#263244",
          textStyle: { color: "#d8e1ea", fontSize: 12 },
          formatter: (params) => {
            const c = clusters[params[0].dataIndex];
            const cname = trName(c.cluster_name);
            const roleTag =
              d.market === "CN"
                ? c.national_team_core
                  ? `<span style="color:#fbbf24;">[${en ? "★ Core Proxy Pool" : "★ 汪汪队核心簇"}]</span>`
                  : `<span style="color:#94a3b8;">[${en ? "Market Broad" : "市场化宽基簇"}]</span>`
                : c.national_team_core
                  ? `<span style="color:#fbbf24;">[${en ? "Core Benchmark" : "核心基准宽基"}]</span>`
                  : `<span style="color:#94a3b8;">[${en ? "Growth / Small-Cap" : "成长/中小盘宽基"}]</span>`;
            if (en) {
              return `
                <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(cname)} ${roleTag}</div>
                <div>Net Flow: <b>${fmtSigned(c.net_flow, 2, " " + u)}</b></div>
                <div>% of AUM: <b>${fmtSigned(c.flow_pct_aum, 2, "%")}</b></div>
                <div>Weighted Chg: <b>${fmtSigned(c.avg_pct_chg, 2, "%")}</b></div>
                <div>Total AUM: <b>${fmtNum(c.total_aum, 1)} ${u}</b></div>
                <div style="color:#8b98aa;font-size:11px;margin-top:3px;">Tickers: ${c.members.join(", ")}</div>
              `;
            }
            return `
              <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(cname)} ${roleTag}</div>
              <div>净流向：<b>${fmtSigned(c.net_flow, 2, " " + u)}</b></div>
              <div>占总规模比：<b>${fmtSigned(c.flow_pct_aum, 2, "%")}</b></div>
              <div>加权涨跌：<b>${fmtSigned(c.avg_pct_chg, 2, "%")}</b></div>
              <div>汇总规模：<b>${fmtNum(c.total_aum, 1)} ${u}</b></div>
              <div style="color:#8b98aa;font-size:11px;margin-top:3px;">包含：${c.members.join(", ")}</div>
            `;
          },
        },
        grid: { left: en ? 142 : 118, right: 48, top: 14, bottom: 26 },
        xAxis: {
          type: "value",
          splitLine: { lineStyle: { color: "rgba(148,163,184,0.1)" } },
          axisLabel: { color: "#8b98aa", fontSize: 11 },
        },
        yAxis: {
          type: "category",
          data: names,
          axisLine: { lineStyle: { color: "#263244" } },
          axisLabel: { color: "#d8e1ea", fontSize: 12 },
        },
        series: [
          {
            type: "bar",
            data: values,
            barMaxWidth: 22,
            label: {
              show: true,
              position: "right",
              color: "#d1d4dc",
              fontSize: 11,
              formatter: (p) => fmtSigned(p.value, 1),
            },
          },
        ],
      },
      true
    );
  }

  function renderHorizontalFlowChart(chartKey, domId, items, unit, market, labelFormatter, rankMode = "split", limit = 20) {
    const chart = getOrInitChart(chartKey, domId);
    if (!chart) return;

    const u = trUnit(unit);
    const sortedDesc = [...items].sort((a, b) => b.net_flow - a.net_flow);
    let selected = [];
    if (rankMode === "inflow") {
      selected = sortedDesc.slice(0, limit);
    } else if (rankMode === "outflow") {
      selected = [...items].sort((a, b) => a.net_flow - b.net_flow).slice(0, limit);
    } else {
      if (sortedDesc.length <= limit) {
        selected = sortedDesc;
      } else {
        const half = Math.floor(limit / 2);
        selected = [...sortedDesc.slice(0, half), ...sortedDesc.slice(-half)].filter(
          (v, i, arr) => arr.findIndex((x) => x.name === v.name) === i
        );
      }
    }
    selected.sort((a, b) => a.net_flow - b.net_flow);

    const names = selected.map((x) => trName(x.name, x.code));
    const values = selected.map((x) => ({
      value: x.net_flow,
      itemStyle: { color: colorForVal(x.net_flow, market), borderRadius: x.net_flow >= 0 ? [0, 3, 3, 0] : [3, 0, 0, 3] },
    }));

    chart.setOption(
      {
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          backgroundColor: "#111822",
          borderColor: "#263244",
          textStyle: { color: "#d8e1ea", fontSize: 12 },
          formatter: (params) => labelFormatter(selected[params[0].dataIndex], u),
        },
        grid: { left: isEn() ? 176 : 156, right: 58, top: 10, bottom: 22 },
        xAxis: {
          type: "value",
          splitLine: { lineStyle: { color: "rgba(148,163,184,0.1)" } },
          axisLabel: { color: "#8b98aa", fontSize: 11 },
        },
        yAxis: {
          type: "category",
          data: names,
          axisLine: { lineStyle: { color: "#263244" } },
          axisLabel: { color: "#d8e1ea", fontSize: 11 },
        },
        series: [
          {
            type: "bar",
            data: values,
            barMaxWidth: 15,
            label: {
              show: true,
              position: "right",
              color: "#d1d4dc",
              fontSize: 10,
              formatter: (p) => fmtSigned(p.value, 1),
            },
          },
        ],
      },
      true
    );
  }

  function renderQuadrantMatrix(containerId, items, unit, market, options = {}) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const en = isEn();
    const u = trUnit(unit);
    const getPct = options.getPct || ((x) => x.pct_chg || 0);
    const getSubTag = options.getSubTag || ((x) => x.kind || "");
    const onItemClick = options.onItemClick || null;

    const upColor = isPositiveRed(market) ? "#f23645" : "#089981";
    const downColor = isPositiveRed(market) ? "#089981" : "#f23645";

    const quadDefs = [
      {
        key: "逆势抄底",
        title: en ? "🧲 Dip Buying (Price Down + Inflow)" : "🧲 逆势抄底（价跌 + 净流入）",
        subtitle: en ? "Pullback accumulation against price dip" : "板块调整但资金越跌越买 · 左侧承接",
        border: "rgba(251, 191, 36, 0.45)",
        accent: "#fbbf24",
      },
      {
        key: "主线共振",
        title: en ? "🔥 Momentum Leaders (Price Up + Inflow)" : "🔥 主线共振（价涨 + 净流入）",
        subtitle: en ? "Fresh inflows chasing strength & leadership" : "增量资金主动抢筹 · 强势主线强化",
        border: isPositiveRed(market) ? "rgba(242, 54, 69, 0.5)" : "rgba(8, 153, 129, 0.5)",
        accent: upColor,
      },
      {
        key: "资金撤离",
        title: en ? "❄️ Capital Exit (Price Down + Outflow)" : "❄️ 资金撤离（价跌 + 净流出）",
        subtitle: en ? "Weak price action paired with redemptions" : "弱势下跌伴随抛压 · 资金减仓避险",
        border: isPositiveRed(market) ? "rgba(8, 153, 129, 0.45)" : "rgba(242, 54, 69, 0.45)",
        accent: downColor,
      },
      {
        key: "逢高兑现",
        title: en ? "💰 Profit Taking (Price Up + Outflow)" : "💰 逢高兑现（价涨 + 净流出）",
        subtitle: en ? "Rally met with profit-taking distribution" : "价格上涨但主力/基民逢高止盈派发",
        border: "rgba(167, 139, 250, 0.45)",
        accent: "#c4b5fd",
      },
    ];

    const grouped = {
      逆势抄底: [],
      主线共振: [],
      资金撤离: [],
      逢高兑现: [],
    };
    for (const item of items) {
      const q = item.quadrant || "主线共振";
      if (grouped[q]) grouped[q].push(item);
    }

    container.innerHTML = quadDefs
      .map((qd) => {
        const list = grouped[qd.key].sort((a, b) => Math.abs(b.net_flow) - Math.abs(a.net_flow));
        const totalFlow = list.reduce((acc, x) => acc + (x.net_flow || 0), 0);
        const maxAbs = Math.max(...list.map((x) => Math.abs(x.net_flow || 0)), 0.01);
        const topList = list.slice(0, 15);

        const rowsHtml =
          topList.length === 0
            ? `<div class="text-xs text-[#787b86] py-6 text-center">${en ? "No items in this quadrant" : "当前区间无该象限标的"}</div>`
            : topList
                .map((x) => {
                  const pct = getPct(x);
                  const subTag = getSubTag(x);
                  const dispName = trName(x.name, x.code);
                  const barWidth = Math.max(4, Math.min(100, (Math.abs(x.net_flow || 0) / maxAbs) * 100));
                  const barColor = colorForVal(x.net_flow, market);
                  const pctCls = classForVal(pct, market);
                  const flowCls = classForVal(x.net_flow, market);
                  const clickAttr = onItemClick ? `data-qcode="${escapeHtml(x.code)}" style="cursor:pointer;"` : "";
                  return `
                    <div class="q-item-row" ${clickAttr}>
                      <div class="q-item-bar" style="width:${barWidth}%;background:${barColor};"></div>
                      <div class="flex items-center gap-1.5 min-w-0 z-10">
                        ${subTag ? `<span class="text-[10px] px-1.5 py-0.5 leading-none rounded bg-[#1c2030] text-[#8b98aa] shrink-0">${escapeHtml(subTag)}</span>` : ""}
                        <span class="font-medium text-white truncate">${escapeHtml(dispName)}</span>
                      </div>
                      <div class="flex items-center gap-2.5 tabular-nums shrink-0 z-10">
                        <span class="${pctCls} font-medium">${fmtSigned(pct, 2, "%")}</span>
                        <span class="${flowCls} font-bold min-w-[74px] text-right">${fmtSigned(x.net_flow, 2, " " + u)}</span>
                      </div>
                    </div>
                  `;
                })
                .join("");

        return `
          <div class="quadrant-cell" style="border-color:${qd.border};border-top:2px solid ${qd.accent};">
            <div class="flex items-start justify-between gap-2">
              <div>
                <div class="text-xs sm:text-[13px] font-bold text-white">${qd.title}</div>
                <div class="text-[10.5px] text-[#8b98aa] mt-0.5">${qd.subtitle}</div>
              </div>
              <div class="text-right shrink-0 tabular-nums">
                <div class="badge-tag bg-[#1c2030] text-[#d8e1ea] border border-[#2a2e39]">${en ? `${list.length}` : `${list.length} 个`}</div>
                <div class="text-[11px] font-bold mt-0.5 ${classForVal(totalFlow, market)}">${fmtSigned(totalFlow, 1, " " + u)}</div>
              </div>
            </div>
            <div class="quadrant-cell-list">${rowsHtml}</div>
          </div>
        `;
      })
      .join("");

    if (onItemClick) {
      container.querySelectorAll("[data-qcode]").forEach((el) => {
        el.addEventListener("click", () => onItemClick(el.dataset.qcode));
      });
    }
  }

  function getActivePostMarketSectorList(d) {
    if (state.pmSectorMode === "cluster" && d.sector_clusters) {
      return d.sector_clusters;
    }
    if (state.pmSectorMode === "etf") {
      return d.sector_rankings || [];
    }
    return d.sector_groups || d.sector_rankings || [];
  }

  function renderSectorsChart(d) {
    const en = isEn();
    const items = getActivePostMarketSectorList(d);
    const subEl = document.getElementById("chart-sectors-sub");
    if (subEl) {
      if (state.pmSectorMode === "cluster") {
        subEl.textContent = en
          ? "Aggregated into 5 macro sector tracks for high-level rotation view"
          : "按宏观大赛道聚合，总览市场大类主线资金进出";
      } else if (state.pmSectorMode === "etf") {
        subEl.textContent = en
          ? `Showing primary-market flows across all ${items.length} sector & thematic ETFs`
          : `展示监控池全部 ${items.length} 只代表性行业与题材 ETF 官方份额申赎`;
      } else {
        subEl.textContent = en
          ? `Covering ${items.length} distinct sector & thematic primary-market flow groups`
          : `覆盖全市场 ${items.length} 大细分行业与核心题材板块真实申赎流向`;
      }
    }

    renderHorizontalFlowChart(
      "sectors",
      "chart-sectors",
      items,
      d.unit,
      d.market,
      (s, u) => {
        const sname = trName(s.name, s.code);
        const memberList = (s.member_names || []).map((m, idx) => trName(m, (s.members || [])[idx]));
        const memberTxt =
          memberList.length > 0
            ? `<div style="color:#8b98aa;font-size:11px;margin-top:3px;">${en ? "ETFs" : "代表标的"}: ${escapeHtml(memberList.join(en ? ", " : "、"))}</div>`
            : "";
        if (en) {
          return `
            <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(sname)}</div>
            <div>Net Flow: <b>${fmtSigned(s.net_flow, 2, " " + u)}</b></div>
            <div>Period Chg: <b>${fmtSigned(s.period_pct_chg, 2, "%")}</b></div>
            <div>% of AUM: <b>${fmtSigned(s.flow_pct_aum, 2, "%")}</b> (${fmtNum(s.latest_aum, 1)} ${u})</div>
            <div>Quadrant: <b>${escapeHtml(trQuad(s.quadrant))}</b></div>
            ${memberTxt}
          `;
        }
        return `
          <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(sname)}</div>
          <div>净流向：<b>${fmtSigned(s.net_flow, 2, " " + u)}</b></div>
          <div>区间涨跌：<b>${fmtSigned(s.period_pct_chg, 2, "%")}</b></div>
          <div>占规模比：<b>${fmtSigned(s.flow_pct_aum, 2, "%")}</b> (${fmtNum(s.latest_aum, 1)} ${u})</div>
          <div>行为象限：<b>${s.quadrant}</b></div>
          ${memberTxt}
        `;
      },
      "split",
      30
    );
  }

  function renderQuadrantChart(d) {
    const en = isEn();
    const u = trUnit(d.unit);
    const list = getActivePostMarketSectorList(d);
    renderQuadrantMatrix("pm-quadrant-matrix", list, d.unit, d.market, {
      getPct: (x) => x.period_pct_chg || 0,
      getSubTag: (x) =>
        state.pmSectorMode === "cluster"
          ? `${x.etf_count || ""}${en ? " ETFs" : "只"}`
          : x.category === "theme"
            ? en
              ? "Theme"
              : "题材"
            : en
              ? "Sector"
              : "行业",
      onItemClick: (code) => openDetailModal(code),
    });

    const matrixEl = document.getElementById("pm-quadrant-matrix");
    const chartEl = document.getElementById("chart-quadrant");
    if (state.pmQMode === "matrix") {
      matrixEl.classList.remove("hidden");
      chartEl.classList.add("hidden");
      return;
    }
    matrixEl.classList.add("hidden");
    chartEl.classList.remove("hidden");

    const chart = getOrInitChart("quadrant", "chart-quadrant");
    if (!chart) return;
    chart.resize();

    const maxAum = Math.max(...list.map((x) => x.latest_aum || 1), 1);

    const scatterData = list.map((x) => ({
      name: trName(x.name, x.code),
      value: [x.period_pct_chg, x.net_flow, x.latest_aum, x.code, trQuad(x.quadrant), x.flow_pct_aum],
      symbolSize: Math.max(10, Math.min(34, 10 + Math.sqrt((x.latest_aum || 1) / maxAum) * 24)),
      itemStyle: {
        color: colorForVal(x.net_flow, d.market),
        opacity: 0.82,
        borderColor: "#f8fafc",
        borderWidth: 1,
      },
    }));

    chart.setOption(
      {
        tooltip: {
          trigger: "item",
          backgroundColor: "#111822",
          borderColor: "#263244",
          textStyle: { color: "#d8e1ea", fontSize: 12 },
          formatter: (p) => {
            const v = p.value;
            if (en) {
              return `
                <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(p.name)} (${v[3]})</div>
                <div>Quadrant: <b>${escapeHtml(v[4])}</b></div>
                <div>Period Chg: <b>${fmtSigned(v[0], 2, "%")}</b></div>
                <div>Net Flow: <b>${fmtSigned(v[1], 2, " " + u)}</b></div>
                <div>% of AUM: <b>${fmtSigned(v[5], 2, "%")}</b></div>
                <div>Latest AUM: <b>${fmtNum(v[2], 1)} ${u}</b></div>
              `;
            }
            return `
              <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(p.name)} (${v[3]})</div>
              <div>行为象限：<b>${v[4]}</b></div>
              <div>区间涨跌：<b>${fmtSigned(v[0], 2, "%")}</b></div>
              <div>净流向：<b>${fmtSigned(v[1], 2, " " + u)}</b></div>
              <div>占规模比：<b>${fmtSigned(v[5], 2, "%")}</b></div>
              <div>最新规模：<b>${fmtNum(v[2], 1)} ${u}</b></div>
            `;
          },
        },
        grid: { left: 56, right: 26, top: 28, bottom: 38 },
        xAxis: {
          name: en ? "Return (%)" : "涨跌幅 (%)",
          nameLocation: "middle",
          nameGap: 24,
          nameTextStyle: { color: "#8b98aa", fontSize: 11 },
          splitLine: { lineStyle: { color: "rgba(148,163,184,0.08)" } },
          axisLabel: { color: "#8b98aa", fontSize: 11 },
          axisLine: { lineStyle: { color: "#334155" } },
        },
        yAxis: {
          name: en ? `Net Flow (${u})` : `净流向 (${u})`,
          nameTextStyle: { color: "#8b98aa", fontSize: 11 },
          splitLine: { lineStyle: { color: "rgba(148,163,184,0.08)" } },
          axisLabel: { color: "#8b98aa", fontSize: 11 },
          axisLine: { lineStyle: { color: "#334155" } },
        },
        graphic: [
          { type: "text", right: 32, top: 32, style: { text: en ? "Momentum Leaders (Up + Inflow)" : "主线共振 (价涨流入)", fill: "rgba(216,225,234,0.28)", font: "bold 11px sans-serif" } },
          { type: "text", left: 66, top: 32, style: { text: en ? "Dip Buying (Down + Inflow)" : "逆势抄底 (价跌流入)", fill: "rgba(216,225,234,0.28)", font: "bold 11px sans-serif" } },
          { type: "text", right: 32, bottom: 48, style: { text: en ? "Profit Taking (Up + Outflow)" : "逢高兑现 (价涨流出)", fill: "rgba(216,225,234,0.28)", font: "bold 11px sans-serif" } },
          { type: "text", left: 66, bottom: 48, style: { text: en ? "Capital Exit (Down + Outflow)" : "资金撤离 (价跌流出)", fill: "rgba(216,225,234,0.28)", font: "bold 11px sans-serif" } },
        ],
        series: [
          {
            type: "scatter",
            data: scatterData,
            labelLayout: { hideOverlap: true },
            label: {
              show: true,
              position: "top",
              color: "#d1d4dc",
              fontSize: 10,
              formatter: (p) => p.name.replace(/ETF.*/, ""),
            },
            markLine: {
              silent: true,
              symbol: "none",
              lineStyle: { color: "rgba(148,163,184,0.35)", type: "dashed" },
              data: [{ xAxis: 0 }, { yAxis: 0 }],
            },
          },
        ],
      },
      true
    );
  }

  // ==================== CN ALL-62 MULTI-YEAR HISTORY & UNIFIED DETAIL TABLE ====================

  async function ensureCnAllHistory() {
    if (state.cnAllData?.dates?.length) return state.cnAllData;
    if (state.cnAllLoading) return state.cnAllLoading;
    state.cnAllLoading = fetch("/api/v1/etf-flow/history/cn-all")
      .then(async (res) => {
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.detail || `HTTP ${res.status}`);
        }
        const payload = await res.json();
        state.cnAllData = payload;
        if (payload?.dates?.length) {
          const lastIdx = payload.dates.length - 1;
          if (!state.detailEndIdx || state.detailEndIdx > lastIdx) {
            state.detailEndIdx = lastIdx;
          }
          if (state.detailRangePreset !== "sync" && state.detailRangePreset !== "custom") {
            const [sIdx, eIdx] = resolvePresetIndices(payload, state.detailRangePreset);
            state.detailStartIdx = sIdx;
            state.detailEndIdx = eIdx;
          }
        }
        return payload;
      })
      .finally(() => {
        state.cnAllLoading = null;
      });
    return state.cnAllLoading;
  }

  function resolvePresetIndices(data, preset) {
    const dates = data?.dates || [];
    if (!dates.length) return [0, 0];
    const lastIdx = dates.length - 1;
    const baseIdx = Math.max(0, Math.min(lastIdx, Number(data.base_idx) || 0));
    let sIdx = baseIdx;
    if (preset === "60d") {
      sIdx = Math.max(0, lastIdx - 60);
    } else if (preset === "6m") {
      sIdx = Math.max(baseIdx, lastIdx - 120);
    } else if (preset === "1y") {
      sIdx = Math.max(baseIdx, lastIdx - 242);
    } else if (preset === "2y") {
      sIdx = Math.max(baseIdx, lastIdx - 485);
    } else {
      sIdx = baseIdx;
    }
    return [sIdx, lastIdx];
  }

  function findValidIdxInRange(arr, startIdx, endIdx, fromEnd = false) {
    if (!arr || !arr.length) return -1;
    const s = Math.max(0, startIdx);
    const e = Math.min(arr.length - 1, endIdx);
    if (fromEnd) {
      for (let i = e; i >= s; i--) {
        const v = arr[i];
        if (v !== null && v !== undefined && Number(v) > 0) return i;
      }
      return -1;
    }
    for (let i = s; i <= e; i++) {
      const v = arr[i];
      if (v !== null && v !== undefined && Number(v) > 0) return i;
    }
    return -1;
  }

  function classifyQuadrant(pctChg, netFlow) {
    if (pctChg >= 0 && netFlow >= 0) return "主线共振";
    if (pctChg < 0 && netFlow >= 0) return "逆势抄底";
    if (pctChg >= 0 && netFlow < 0) return "逢高兑现";
    return "资金撤离";
  }

  function getAdjustedCloseSeries(dates, closeArr, splitEvents) {
    if (!closeArr || !closeArr.length) return [];
    if (!splitEvents || !splitEvents.length) return closeArr;
    const events = splitEvents.filter((ev) => ev && ev.date && Number(ev.factor) > 0);
    if (!events.length) return closeArr;
    const out = new Array(closeArr.length);
    for (let i = 0; i < closeArr.length; i++) {
      const v = closeArr[i];
      if (v === null || v === undefined) {
        out[i] = null;
        continue;
      }
      const d = dates[i] || "";
      let mult = 1;
      for (const ev of events) {
        if (d < ev.date) {
          mult /= Number(ev.factor);
        }
      }
      out[i] = Number((Number(v) * mult).toFixed(4));
    }
    return out;
  }

  function computeSingleEtfRangeMetrics(data, etf, startIdx, endIdx) {
    const dates = data?.dates || [];
    const hs300 = data?.hs300 || [];
    const shArr = etf?.adj_shares || etf?.shares || [];
    const navArr = etf?.nav || [];
    const rawCloseArr = etf?.close || [];
    const adjCloseArr = getAdjustedCloseSeries(dates, rawCloseArr, etf?.split_events);
    const nfArr = etf?.net_flow || [];

    const s = Math.max(0, Math.min(dates.length - 1, startIdx));
    const e = Math.max(s, Math.min(dates.length - 1, endIdx));

    const firstShIdx = findValidIdxInRange(shArr, s, e, false);
    const lastShIdx = findValidIdxInRange(shArr, s, e, true);
    const firstCloseIdx = findValidIdxInRange(adjCloseArr, s, e, false);
    const lastCloseIdx = findValidIdxInRange(adjCloseArr, s, e, true);

    const startSh = firstShIdx >= 0 ? Number(shArr[firstShIdx]) : 0;
    const endSh = lastShIdx >= 0 ? Number(shArr[lastShIdx]) : 0;
    const startAdjClose = firstCloseIdx >= 0 ? Number(adjCloseArr[firstCloseIdx]) : null;
    const endAdjClose = lastCloseIdx >= 0 ? Number(adjCloseArr[lastCloseIdx]) : null;
    const endRawClose = lastCloseIdx >= 0 ? Number(rawCloseArr[lastCloseIdx]) : null;
    const endNavRaw = lastShIdx >= 0 ? (navArr[lastShIdx] ?? rawCloseArr[lastShIdx]) : null;
    const endNav = endNavRaw !== null && endNavRaw !== undefined ? Number(endNavRaw) : 0;

    const periodPctChg =
      startAdjClose && endAdjClose && startAdjClose > 0
        ? ((endAdjClose - startAdjClose) / startAdjClose) * 100
        : 0;

    let netFlow = 0;
    let grossBuy = 0;
    let grossSell = 0;
    let posNum = 0;
    let posDen = 0;
    let negNum = 0;
    let negDen = 0;

    // Exclude the first valid share index within window (no prior share base if listed mid-window,
    // or boundary day prior to window change).
    const flowStart = firstShIdx >= 0 ? firstShIdx + 1 : s + 1;
    const flowEnd = lastShIdx >= 0 ? lastShIdx : e;
    for (let i = flowStart; i <= flowEnd; i++) {
      const raw = nfArr[i];
      if (raw === null || raw === undefined) continue;
      const f = Number(raw);
      if (!Number.isFinite(f)) continue;
      netFlow += f;
      const p300 = Number(hs300[i] || 0);
      if (f > 0) {
        grossBuy += f;
        if (p300 > 0) {
          posNum += f * p300;
          posDen += f;
        }
      } else if (f < 0) {
        grossSell += Math.abs(f);
        if (p300 > 0) {
          negNum += Math.abs(f) * p300;
          negDen += Math.abs(f);
        }
      }
    }

    const startSharesYi = startSh / 10000;
    const endSharesYi = endSh / 10000;
    const netAddedSharesYi = endSharesYi - startSharesYi;
    const sharesGrowthPct = startSharesYi > 0 ? (netAddedSharesYi / startSharesYi) * 100 : 0;
    const latestAum =
      etf?.aum && lastShIdx >= 0 && etf.aum[lastShIdx] !== null && etf.aum[lastShIdx] !== undefined
        ? Number(etf.aum[lastShIdx])
        : (endSh * endNav) / 10000;
    const estAddedMv = Math.max(0, endSh - startSh) * endNav / 10000;
    const flowPctAum = latestAum > 0 ? (netFlow / latestAum) * 100 : 0;
    const effStartIdx = firstShIdx >= 0 ? firstShIdx : s;
    const effEndIdx = lastShIdx >= 0 ? lastShIdx : e;

    return {
      hasData: lastShIdx >= 0 || lastCloseIdx >= 0,
      listedMidWindow: firstShIdx > s + 2,
      effStartIdx,
      effEndIdx,
      startDate: dates[effStartIdx] || dates[s] || "--",
      endDate: dates[effEndIdx] || dates[e] || "--",
      tradingDays: Math.max(1, effEndIdx - effStartIdx),
      latest_close: endRawClose ?? 0,
      period_pct_chg: Number(periodPctChg.toFixed(2)),
      net_flow: Number(netFlow.toFixed(2)),
      gross_buy: Number(grossBuy.toFixed(2)),
      gross_sell: Number(grossSell.toFixed(2)),
      start_shares_yi: Number(startSharesYi.toFixed(2)),
      end_shares_yi: Number(endSharesYi.toFixed(2)),
      net_added_shares_yi: Number(netAddedSharesYi.toFixed(2)),
      shares_growth_pct: Number(sharesGrowthPct.toFixed(1)),
      latest_aum: Number(latestAum.toFixed(2)),
      est_added_mv: Number(estAddedMv.toFixed(2)),
      flow_pct_aum: Number(flowPctAum.toFixed(2)),
      buy_anchor_300: posDen > 0 ? posNum / posDen : null,
      sell_anchor_300: negDen > 0 ? negNum / negDen : null,
      quadrant: classifyQuadrant(periodPctChg, netFlow),
    };
  }

  async function applyDetailRangePreset(preset) {
    state.detailRangePreset = preset;
    document.querySelectorAll("#detail-range-presets .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.drange === preset);
    });
    if (preset === "sync") {
      renderTable();
      return;
    }
    const tbody = document.getElementById("etf-table-body");
    if (!state.cnAllData && tbody) {
      tbody.innerHTML = `<tr><td colspan="9" class="text-center text-[#8b98aa] py-8">${
        isEn() ? "Loading 62 CN ETFs multi-year history..." : "正在加载全市场 62 只 A 股 ETF 长周期历史..."
      }</td></tr>`;
    }
    try {
      const allData = await ensureCnAllHistory();
      if (state.detailRangePreset !== preset) return;
      const [sIdx, eIdx] = resolvePresetIndices(allData, preset);
      state.detailStartIdx = sIdx;
      state.detailEndIdx = eIdx;
      renderTable();
    } catch (err) {
      showToast((isEn() ? "Failed to load multi-year history: " : "加载全市场长周期历史失败：") + err.message, true);
      state.detailRangePreset = "sync";
      document.querySelectorAll("#detail-range-presets .seg-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.drange === "sync");
      });
      renderTable();
    }
  }

  function renderTable() {
    const en = isEn();
    const isCn = state.market === "CN";
    const thead = document.getElementById("etf-table-head");
    const tbody = document.getElementById("etf-table-body");
    const rangeBar = document.getElementById("detail-range-bar");
    const ntCatBtn = document.getElementById("cat-btn-nt");
    const winBadge = document.getElementById("detail-window-badge");
    const startInput = document.getElementById("detail-start-date");
    const endInput = document.getElementById("detail-end-date");
    if (!thead || !tbody) return;

    // Show CN-specific controls only in CN market
    if (rangeBar) rangeBar.classList.toggle("hidden", !isCn);
    if (ntCatBtn) ntCatBtn.classList.toggle("hidden", !isCn);
    if (!isCn && state.categoryFilter === "nt_core") {
      state.categoryFilter = "all";
      document.querySelectorAll("#cat-filter .seg-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.cat === "all");
      });
    }

    const useLong = isCn && state.detailRangePreset !== "sync";
    document.querySelectorAll("#detail-range-presets .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.drange === state.detailRangePreset);
    });

    const d = state.data;
    const rawUnit = isCn ? "亿元" : (d?.unit || "百万美元");
    const u = trUnit(rawUnit);

    thead.innerHTML = `
      <tr>
        <th data-sort="code">${en ? "Ticker" : "代码"}</th>
        <th data-sort="name">${en ? "Name / Cluster" : "名称 / 所属簇"}</th>
        <th data-sort="category">${en ? "Category" : "分类"}</th>
        <th data-sort="latest_close">${en ? "Close" : "最新价"}</th>
        <th data-sort="period_pct_chg">${en ? "Period Chg" : "区间涨跌"}</th>
        <th data-sort="net_flow">${en ? "Net Flow" : "区间净流入"}</th>
        <th data-sort="${useLong ? "net_added_shares_yi" : "flow_pct_aum"}">${
          useLong
            ? en
              ? "Δ Shares / %AUM"
              : "净增份额 / 占比"
            : en
              ? "Flow / AUM"
              : "占规模比"
        }</th>
        <th data-sort="latest_aum">${useLong ? (en ? "End AUM / Added" : "期末规模 / 增持") : en ? "Latest AUM" : "最新规模"}</th>
        <th data-sort="quadrant">${en ? "Quadrant" : "行为象限"}</th>
      </tr>
    `;

    let rows = [];
    if (useLong) {
      const allData = state.cnAllData;
      if (!allData?.dates?.length) {
        tbody.innerHTML = `<tr><td colspan="9" class="text-center text-[#8b98aa] py-8">${
          en ? "Loading 62 CN ETFs multi-year history..." : "正在加载全市场 62 只 A 股 ETF 长周期历史..."
        }</td></tr>`;
        return;
      }
      const dates = allData.dates;
      const sIdx = Math.max(0, Math.min(dates.length - 1, state.detailStartIdx));
      const eIdx = Math.max(sIdx, Math.min(dates.length - 1, state.detailEndIdx));
      if (startInput) {
        startInput.min = dates[0];
        startInput.max = dates[dates.length - 1];
        startInput.value = dates[sIdx];
      }
      if (endInput) {
        endInput.min = dates[0];
        endInput.max = dates[dates.length - 1];
        endInput.value = dates[eIdx];
      }
      if (winBadge) {
        winBadge.textContent = `${dates[sIdx]} ~ ${dates[eIdx]} (${Math.max(1, eIdx - sIdx)}${en ? "D" : "交易日"})`;
      }

      rows = (allData.etfs || []).map((etf) => {
        const m = computeSingleEtfRangeMetrics(allData, etf, sIdx, eIdx);
        return {
          code: etf.code,
          name: etf.name,
          category: etf.category,
          cluster_name: etf.cluster_name,
          exchange: etf.exchange,
          national_team_core: Boolean(etf.national_team_core),
          has_split: Boolean(etf.split_events && etf.split_events.length),
          listed_mid: m.listedMidWindow,
          first_date: etf.first_date,
          latest_close: m.latest_close,
          period_pct_chg: m.period_pct_chg,
          net_flow: m.net_flow,
          flow_pct_aum: m.flow_pct_aum,
          net_added_shares_yi: m.net_added_shares_yi,
          latest_aum: m.latest_aum,
          est_added_mv: m.est_added_mv,
          quadrant: m.quadrant,
        };
      });
    } else {
      if (!d) return;
      if (isCn && startInput && endInput) {
        if (state.cnAllData?.dates?.length) {
          startInput.min = state.cnAllData.dates[0];
          startInput.max = state.cnAllData.dates[state.cnAllData.dates.length - 1];
          endInput.min = state.cnAllData.dates[0];
          endInput.max = state.cnAllData.dates[state.cnAllData.dates.length - 1];
        } else {
          startInput.min = "2023-10-09";
          startInput.max = d.flow_end_date || "";
          endInput.min = "2023-10-09";
          endInput.max = d.flow_end_date || "";
        }
        startInput.value = d.flow_start_date || "";
        endInput.value = d.flow_end_date || "";
      }
      if (winBadge) {
        const pLabel = I18N ? I18N.translatePeriodLabel(d.period, d.period_label, state.lang) : d.period_label;
        winBadge.textContent =
          d.flow_start_date && d.flow_end_date
            ? `${en ? "Synced" : "跟随顶部"} ${pLabel} · ${d.flow_start_date} ~ ${d.flow_end_date}`
            : pLabel || "--";
      }
      rows = (d.etfs || []).map((item) => ({ ...item }));
    }

    const kw = state.search.trim().toLowerCase();
    rows = rows.filter((item) => {
      if (state.categoryFilter === "nt_core" && !item.national_team_core) return false;
      if (state.categoryFilter === "broad" && item.category !== "broad") return false;
      if (state.categoryFilter === "sector_theme" && item.category !== "sector" && item.category !== "theme") return false;
      if (state.categoryFilter === "macro" && item.category !== "macro") return false;
      if (kw) {
        const ename = trName(item.name, item.code).toLowerCase();
        const ecluster = trName(item.cluster_name).toLowerCase();
        const hit =
          item.code.toLowerCase().includes(kw) ||
          (item.name || "").toLowerCase().includes(kw) ||
          (item.cluster_name || "").toLowerCase().includes(kw) ||
          ename.includes(kw) ||
          ecluster.includes(kw);
        if (!hit) return false;
      }
      return true;
    });

    const activeSortKey =
      !useLong && state.sortKey === "net_added_shares_yi" ? "flow_pct_aum" : state.sortKey;
    rows.sort((a, b) => {
      const va = a[activeSortKey];
      const vb = b[activeSortKey];
      if (typeof va === "string") {
        return state.sortDesc ? vb.localeCompare(va) : va.localeCompare(vb);
      }
      return state.sortDesc ? (vb ?? -Infinity) - (va ?? -Infinity) : (va ?? -Infinity) - (vb ?? -Infinity);
    });

    const catLabelMap = en
      ? {
          broad: '<span class="badge-tag bg-[#2dd4bf]/15 text-[#5eead4] border border-[#2dd4bf]/35">Broad</span>',
          sector: '<span class="badge-tag bg-violet-500/15 text-[#c4b5fd] border border-violet-400/35">Sector</span>',
          theme: '<span class="badge-tag bg-[#fbbf24]/15 text-[#fcd34d] border border-[#fbbf24]/35">Theme</span>',
          macro: '<span class="badge-tag bg-[#2a2e39] text-[#a8b5c7] border border-[#363c4e]">Macro</span>',
        }
      : {
          broad: '<span class="badge-tag bg-[#2dd4bf]/15 text-[#5eead4] border border-[#2dd4bf]/35">宽基</span>',
          sector: '<span class="badge-tag bg-violet-500/15 text-[#c4b5fd] border border-violet-400/35">行业</span>',
          theme: '<span class="badge-tag bg-[#fbbf24]/15 text-[#fcd34d] border border-[#fbbf24]/35">题材</span>',
          macro: '<span class="badge-tag bg-[#2a2e39] text-[#a8b5c7] border border-[#363c4e]">宏观</span>',
        };

    const mkt = state.market;
    tbody.innerHTML = rows
      .map((r) => {
        const flowCls = classForVal(r.net_flow, mkt);
        const pctCls = classForVal(r.period_pct_chg, mkt);
        const dispName = trName(r.name, r.code);
        const dispCluster = trName(r.cluster_name);
        const coreStar =
          isCn && r.national_team_core
            ? `<span class="ml-1 text-[#fbbf24]" title="${en ? "Core Proxy Pool" : "汪汪队核心代理池"}">★</span>`
            : "";
        const splitBadge =
          useLong && r.has_split
            ? `<span class="badge-tag bg-[#1c2030] text-[#fbbf24] border border-[#fbbf24]/35 ml-1" title="${en ? "Share split/consolidation adjusted" : "已对历史份额拆并做复权校准"}">${en ? "Adj" : "复权"}</span>`
            : "";
        const listedHint =
          useLong && r.listed_mid && r.first_date
            ? ` · <span class="text-[#fbbf24]">${en ? `IPO ${r.first_date}` : `上市 ${r.first_date}`}</span>`
            : "";

        const col7 = useLong
          ? `<div class="font-semibold ${classForVal(r.net_added_shares_yi, mkt)}">${fmtSigned(r.net_added_shares_yi, 2, en ? " 100M" : " 亿份")}</div>
             <div class="text-[11px] text-[#8b98aa]">${fmtSigned(r.flow_pct_aum, 2, "%")}</div>`
          : `<span class="${flowCls}">${fmtSigned(r.flow_pct_aum, 2, "%")}</span>`;

        const col8 = useLong
          ? `<div class="text-[#d8e1ea]">${fmtNum(r.latest_aum, 1)} ${u}</div>
             <div class="text-[11px] text-[#fcd34d]">${en ? "Est.+" : "估增 "}${fmtNum(r.est_added_mv, 1)}${en ? "" : "亿"}</div>`
          : `<span class="text-[#a8b5c7]">${fmtNum(r.latest_aum, 1)} ${u}</span>`;

        return `
          <tr data-code="${escapeHtml(r.code)}" class="cursor-pointer">
            <td class="font-mono font-semibold text-[#2dd4bf]">${escapeHtml(r.code)}</td>
            <td>
              <div class="font-medium text-white flex items-center flex-wrap">${escapeHtml(dispName)}${coreStar}${splitBadge}</div>
              <div class="text-[11px] text-[#787b86]">${escapeHtml(dispCluster)}${listedHint}</div>
            </td>
            <td>${catLabelMap[r.category] || r.category}</td>
            <td class="text-[#d8e1ea]">${fmtNum(r.latest_close, isCn ? 3 : 2)}</td>
            <td class="font-semibold ${pctCls}">${fmtSigned(r.period_pct_chg, 2, "%")}</td>
            <td class="font-bold ${flowCls}">${fmtSigned(r.net_flow, 2, " " + u)}</td>
            <td>${col7}</td>
            <td>${col8}</td>
            <td><span class="badge-tag bg-[#1c2030] text-[#d1d4dc] border border-[#2a2e39]">${escapeHtml(trQuad(r.quadrant))}</span></td>
          </tr>
        `;
      })
      .join("");

    tbody.querySelectorAll("tr[data-code]").forEach((tr) => {
      tr.addEventListener("click", () => openDetailModal(tr.dataset.code));
    });
  }

  // ==================== REALTIME INTRADAY DASHBOARD ====================

  async function loadRealtime(force = false) {
    const icon = document.getElementById("rt-refresh-icon");
    if (icon) icon.innerHTML = '<span class="spinner"></span>';
    try {
      const res = await fetch(`/api/v1/etf-flow/realtime?market=${state.market}&force=${force}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      state.rtData = await res.json();
      if (force && !state.rtData?.cooldown_throttled) {
        state.rtIntradayCache = {};
      }
      renderRealtimeAll();
      if (force && state.rtData?.cooldown_throttled) {
        const waitSec = Math.max(1, Math.ceil(state.rtData.cooldown_remaining || 1));
        showToast(
          isEn()
            ? `Too many requests — returning cached snapshot (retry in ${waitSec}s)`
            : `刷新过于频繁，已返回缓存数据（请在 ${waitSec} 秒后再强刷）`
        );
      }
    } finally {
      if (icon) icon.textContent = "↻";
    }
  }

  function updateHeroRealtimeStatusPill(sessionInfo) {
    const pill = document.getElementById("hero-rt-status-pill");
    if (!pill || !sessionInfo) return;
    const en = isEn();
    const enSession = en && I18N ? I18N.buildEnglishSessionInfo(sessionInfo, state.market) : null;
    pill.textContent = enSession ? enSession.badge_text : sessionInfo.badge_text || "盘中实时";
    if (sessionInfo.is_live) {
      pill.className = "badge-tag bg-[#089981]/20 text-[#5eead4] border border-[#089981]/50";
    } else if (sessionInfo.is_previous_day) {
      pill.className = "badge-tag bg-[#fbbf24]/20 text-[#fcd34d] border border-[#fbbf24]/50";
    } else {
      pill.className = "badge-tag bg-[#2dd4bf]/15 text-[#5eead4] border border-[#2dd4bf]/45";
    }
  }

  async function preloadRealtimeBadge() {
    try {
      const res = await fetch(`/api/v1/etf-flow/realtime?market=${state.market}&force=false`);
      if (!res.ok) return;
      const rt = await res.json();
      if (!state.rtData || state.rtData.market === state.market) {
        state.rtData = rt;
      }
      updateHeroRealtimeStatusPill(rt.session);
    } catch {
      // Ignore background preload failures
    }
  }

  function renderSessionBanner(sessionInfo) {
    const banner = document.getElementById("rt-session-banner");
    const badge = document.getElementById("rt-banner-badge");
    const title = document.getElementById("rt-banner-title");
    const desc = document.getElementById("rt-banner-desc");
    const chip = document.getElementById("rt-banner-date-chip");
    if (!banner || !sessionInfo) return;

    const en = isEn();
    const enSession = en && I18N ? I18N.buildEnglishSessionInfo(sessionInfo, state.market) : null;

    title.textContent = enSession ? enSession.banner_title : sessionInfo.banner_title || "--";
    desc.textContent = enSession ? enSession.banner_desc : sessionInfo.banner_desc || "--";
    chip.textContent = enSession
      ? enSession.chip_text
      : `数据所属交易日：${sessionInfo.data_date} (${sessionInfo.weekday})`;

    if (sessionInfo.is_live) {
      banner.className = "session-banner session-banner-live";
      badge.className = "badge-tag bg-[#10b981]/25 text-[#6ee7b7] border border-[#10b981]/60 text-xs px-2.5 py-1";
      badge.textContent = enSession ? enSession.banner_badge : "● 盘中实时交易中";
      chip.className = "text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#0b1018]/80 border border-[#10b981]/50 text-[#6ee7b7] tabular-nums whitespace-nowrap";
    } else if (sessionInfo.is_previous_day) {
      banner.className = "session-banner session-banner-prev";
      badge.className = "badge-tag bg-[#fbbf24]/25 text-[#fcd34d] border border-[#fbbf24]/60 text-xs px-2.5 py-1";
      badge.textContent = enSession ? enSession.banner_badge : "⏸ 非交易时段 · 上一交易日数据";
      chip.className = "text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#0b1018]/80 border border-[#fbbf24]/55 text-[#fcd34d] tabular-nums whitespace-nowrap";
    } else {
      banner.className = "session-banner session-banner-closed";
      badge.className = "badge-tag bg-[#2dd4bf]/20 text-[#5eead4] border border-[#2dd4bf]/50 text-xs px-2.5 py-1";
      badge.textContent = enSession ? enSession.banner_badge : "⏹ 当期已收盘 · 收盘定格";
      chip.className = "text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#0b1018]/80 border border-[#2dd4bf]/45 text-[#5eead4] tabular-nums whitespace-nowrap";
    }

    document.querySelectorAll(".rt-date-tag").forEach((el) => {
      el.textContent = enSession ? enSession.short_tag : sessionInfo.short_tag || "--";
      if (sessionInfo.is_previous_day) {
        el.className = "rt-date-tag badge-tag bg-[#fbbf24]/15 text-[#fcd34d] border border-[#fbbf24]/40";
      } else if (sessionInfo.is_live) {
        el.className = "rt-date-tag badge-tag bg-[#10b981]/15 text-[#6ee7b7] border border-[#10b981]/40";
      } else {
        el.className = "rt-date-tag badge-tag bg-[#2dd4bf]/15 text-[#5eead4] border border-[#2dd4bf]/35";
      }
    });

    const autoLabel = document.getElementById("rt-auto-label");
    if (autoLabel) {
      if (state.rtAutoRefresh) {
        autoLabel.textContent = en ? "Auto Refresh: 30s" : "自动刷新: 30s";
      } else {
        autoLabel.textContent = sessionInfo.is_live
          ? en
            ? "Auto Refresh: Off"
            : "自动刷新: 关"
          : en
            ? "Closed (30s: Off)"
            : "休市定格中 (30s刷: 关)";
      }
    }
    updateHeroRealtimeStatusPill(sessionInfo);
  }

  function renderRealtimeAll() {
    const d = state.rtData;
    if (!d) return;

    const en = isEn();
    const u = trUnit(d.unit);
    document.getElementById("lbl-rt-source").textContent = I18N ? I18N.translateSource(d.source, state.lang) : d.source || "--";
    document.getElementById("lbl-rt-time").textContent = d.quote_time || d.fetched_at || "--";
    document.getElementById("rt-unit-1").textContent = u;
    document.getElementById("rt-unit-2").textContent = u;
    document.getElementById("rt-unit-3").textContent = u;
    if (d.session) {
      renderSessionBanner(d.session);
    }

    // Indices
    const idxContainer = document.getElementById("rt-indices-strip");
    idxContainer.innerHTML = (d.indices || [])
      .map((idx) => {
        const cls = classForVal(idx.pct_chg, d.market);
        return `
          <div class="card-panel px-3.5 py-3">
            <div class="flex items-center justify-between text-xs">
              <span class="font-semibold text-[#d8e1ea]">${escapeHtml(trName(idx.name, idx.code))}</span>
              <span class="text-[11px] text-[#787b86]">${escapeHtml(idx.code)}</span>
            </div>
            <div class="flex items-baseline justify-between mt-1.5 tabular-nums">
              <span class="text-lg font-bold text-white">${fmtNum(idx.close, 2)}</span>
              <span class="text-xs font-semibold ${cls}">${fmtSigned(idx.pct_chg, 2, "%")}</span>
            </div>
          </div>
        `;
      })
      .join("");

    // KPI Cards
    const s = d.summary || {};
    const topInd = s.top_industry;
    if (topInd) {
      document.getElementById("rt-kpi-ind-name").textContent = trName(topInd.name, topInd.code);
      const indFlowEl = document.getElementById("rt-kpi-ind-flow");
      indFlowEl.textContent = `${fmtSigned(topInd.net_flow, 2, " " + u)} (${fmtSigned(topInd.pct_chg, 2, "%")})`;
      indFlowEl.className = `text-lg font-bold mt-0.5 tabular-nums ${classForVal(topInd.net_flow, d.market)}`;
      document.getElementById("rt-kpi-ind-sub").textContent = topInd.lead_stock
        ? `${en ? "Leader: " : "领涨股："}${topInd.lead_stock} (${fmtSigned(topInd.lead_pct, 2, "%")})`
        : `${en ? "Turnover: " : "成交额："}${fmtNum(topInd.turnover, 1)} ${u}`;
    }

    const topCon = s.top_concept;
    if (topCon) {
      document.getElementById("rt-kpi-con-name").textContent = trName(topCon.name, topCon.code);
      const conFlowEl = document.getElementById("rt-kpi-con-flow");
      conFlowEl.textContent = `${fmtSigned(topCon.net_flow, 2, " " + u)} (${fmtSigned(topCon.pct_chg, 2, "%")})`;
      conFlowEl.className = `text-lg font-bold mt-0.5 tabular-nums ${classForVal(topCon.net_flow, d.market)}`;
      document.getElementById("rt-kpi-con-sub").textContent = topCon.lead_stock
        ? `${en ? "Leader: " : "领涨股："}${topCon.lead_stock} (${fmtSigned(topCon.lead_pct, 2, "%")})`
        : `${en ? "Turnover: " : "成交额："}${fmtNum(topCon.turnover, 1)} ${u}`;
    }

    const elRtBroad = document.getElementById("rt-kpi-broad-flow");
    elRtBroad.textContent = fmtSigned(s.total_broad_active_flow, 2, ` ${u}`);
    elRtBroad.className = `text-2xl font-bold mt-1.5 tabular-nums ${classForVal(s.total_broad_active_flow, d.market)}`;
    document.getElementById("rt-kpi-etf-total").textContent = en
      ? `All Watchlist ETFs Active Flow: ${fmtSigned(s.total_etf_active_flow, 2, " " + u)}`
      : `全监控池 ETF 盘中主动流向合计：${fmtSigned(s.total_etf_active_flow, 2, " " + u)}`;

    document.getElementById("rt-kpi-ind-breadth").textContent = `${s.industry_in_count || 0}/${s.industry_total || 0}`;
    document.getElementById("rt-kpi-con-breadth").textContent = `${s.concept_in_count || 0}/${s.concept_total || 0}`;

    renderInsights(d, "rt-insights-grid", "text-[#fcd34d]");

    const formatSecTip = (x, unitLabel) => {
      const nm = trName(x.name, x.code);
      if (en) {
        return `
          <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(nm)}</div>
          <div>Change: <b>${fmtSigned(x.pct_chg, 2, "%")}</b></div>
          <div>Net Flow: <b>${fmtSigned(x.net_flow, 2, " " + unitLabel)}</b> (Ratio ${fmtSigned(x.net_ratio, 2, "%")})</div>
          <div>In / Out: ${fmtNum(x.inflow, 2)} / ${fmtNum(x.outflow, 2)} ${unitLabel}</div>
          <div>Leader: ${escapeHtml(x.lead_stock || "--")} (${fmtSigned(x.lead_pct, 2, "%")})</div>
        `;
      }
      return `
        <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(nm)}</div>
        <div>涨跌幅：<b>${fmtSigned(x.pct_chg, 2, "%")}</b></div>
        <div>主力净额：<b>${fmtSigned(x.net_flow, 2, " " + unitLabel)}</b> (净占比 ${fmtSigned(x.net_ratio, 2, "%")})</div>
        <div>流入 / 流出：${fmtNum(x.inflow, 2)} / ${fmtNum(x.outflow, 2)} ${unitLabel}</div>
        <div>领涨股：${escapeHtml(x.lead_stock || "--")} (${fmtSigned(x.lead_pct, 2, "%")})</div>
      `;
    };

    const formatEtfTip = (x, unitLabel) => {
      const nm = trName(x.name, x.code);
      if (en) {
        return `
          <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(nm)} (${x.code})</div>
          <div>Last Price: <b>${fmtNum(x.price, 3)}</b> (${fmtSigned(x.pct_chg, 2, "%")})</div>
          <div>Active Net Flow: <b>${fmtSigned(x.net_flow, 2, " " + unitLabel)}</b> (${fmtSigned(x.net_ratio, 2, "%")})</div>
          <div>Turnover: ${fmtNum(x.turnover, 2)} ${unitLabel} · Vol Ratio: ${fmtNum(x.vol_ratio, 2)}</div>
          <div>IOPV Prem/Disc: ${fmtSigned(x.discount_pct, 2, "%")}</div>
        `;
      }
      return `
        <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(nm)} (${x.code})</div>
        <div>最新价：<b>${fmtNum(x.price, 3)}</b> (${fmtSigned(x.pct_chg, 2, "%")})</div>
        <div>盘中主动净买：<b>${fmtSigned(x.net_flow, 2, " " + unitLabel)}</b> (净占比 ${fmtSigned(x.net_ratio, 2, "%")})</div>
        <div>实时成交额：${fmtNum(x.turnover, 2)} ${unitLabel} · 量比：${fmtNum(x.vol_ratio, 2)}</div>
        <div>IOPV 折溢价：${fmtSigned(x.discount_pct, 2, "%")}</div>
      `;
    };

    renderRtChartByScope("industries", formatSecTip);
    renderRtChartByScope("concepts", formatSecTip);
    renderRtQuadrantChart(d);
    renderRtChartByScope("etfs", formatEtfTip);

    renderRealtimeTable();
  }

  function renderRtIntradayLegendPanel(legendDomId, chart, itemsMeta, unitLabel, market) {
    if (!legendDomId) return;
    const panel = document.getElementById(legendDomId);
    if (!panel) return;
    if (!itemsMeta || !itemsMeta.length) {
      panel.innerHTML = "";
      panel.classList.add("hidden");
      return;
    }

    const en = isEn();
    const redUp = isPositiveRed(market);
    const inflowColor = redUp ? "#f23645" : "#089981";
    const outflowColor = redUp ? "#089981" : "#f23645";

    const inflowItems = itemsMeta
      .filter((x) => x.direction !== "outflow")
      .sort((a, b) => b.netFlow - a.netFlow);
    const outflowItems = itemsMeta
      .filter((x) => x.direction === "outflow")
      .sort((a, b) => a.netFlow - b.netFlow);

    const orderedItems = [...inflowItems, ...outflowItems];
    const indexByName = new Map(orderedItems.map((x, i) => [x.displayName, i]));
    const selectedMap = Object.fromEntries(orderedItems.map((x) => [x.displayName, true]));

    const renderGroup = (title, titleColor, list) => {
      if (!list.length) return "";
      const chips = list
        .map((item) => {
          const idx = indexByName.get(item.displayName);
          const cls = item.isHighlight ? "intraday-legend-chip is-top" : "intraday-legend-chip";
          return `
            <button type="button" class="${cls}" data-idx="${idx}" title="${escapeHtml(item.displayName)} (${fmtSigned(item.netFlow, 2, " " + unitLabel)})">
              <span class="intraday-legend-dot" style="background:${item.color};"></span>
              <span>${escapeHtml(item.displayName)}</span>
              <span class="intraday-legend-val" style="color:${titleColor};">${fmtSigned(item.netFlow, 2, unitLabel)}</span>
            </button>
          `;
        })
        .join("");
      return `
        <div class="intraday-legend-group">
          <div class="intraday-legend-group-title" style="color:${titleColor};">
            <span>${escapeHtml(title)} (${list.length})</span>
          </div>
          <div class="intraday-legend-list">${chips}</div>
        </div>
      `;
    };

    const hintText = en
      ? `All ${orderedItems.length} series (hover to highlight · click to toggle)`
      : `全部 ${orderedItems.length} 项（悬浮高亮曲线 · 点击切换显隐）`;
    const btnAllText = en ? "Show All" : "全部显示";
    const btnTop3Text = en ? "Top/Btm 3" : "仅看首尾3";

    panel.innerHTML = `
      <div class="intraday-legend-bar">
        <span>${escapeHtml(hintText)}</span>
        <div class="intraday-legend-actions">
          <button type="button" class="intraday-legend-act-btn" data-act="all">${escapeHtml(btnAllText)}</button>
          <button type="button" class="intraday-legend-act-btn" data-act="top3">${escapeHtml(btnTop3Text)}</button>
        </div>
      </div>
      ${renderGroup(en ? "Net Inflow" : "净流入", inflowColor, inflowItems)}
      ${renderGroup(en ? "Net Outflow" : "净流出", outflowColor, outflowItems)}
    `;
    panel.classList.remove("hidden");

    const chips = panel.querySelectorAll(".intraday-legend-chip");
    chips.forEach((chip) => {
      const idx = Number(chip.getAttribute("data-idx"));
      const item = orderedItems[idx];
      if (!item) return;
      const name = item.displayName;
      chip.addEventListener("mouseenter", () => {
        if (selectedMap[name]) {
          chart.dispatchAction({ type: "highlight", seriesName: name });
        }
      });
      chip.addEventListener("mouseleave", () => {
        chart.dispatchAction({ type: "downplay", seriesName: name });
      });
      chip.addEventListener("click", () => {
        selectedMap[name] = !selectedMap[name];
        chip.classList.toggle("is-muted", !selectedMap[name]);
        chart.dispatchAction({ type: "legendToggleSelect", name });
      });
    });

    panel.querySelector('[data-act="all"]')?.addEventListener("click", () => {
      orderedItems.forEach((item, idx) => {
        selectedMap[item.displayName] = true;
        const c = panel.querySelector(`.intraday-legend-chip[data-idx="${idx}"]`);
        if (c) c.classList.remove("is-muted");
        chart.dispatchAction({ type: "legendSelect", name: item.displayName });
      });
    });

    panel.querySelector('[data-act="top3"]')?.addEventListener("click", () => {
      orderedItems.forEach((item, idx) => {
        const keep = Boolean(item.isHighlight);
        selectedMap[item.displayName] = keep;
        const c = panel.querySelector(`.intraday-legend-chip[data-idx="${idx}"]`);
        if (c) c.classList.toggle("is-muted", !keep);
        chart.dispatchAction({
          type: keep ? "legendSelect" : "legendUnSelect",
          name: item.displayName,
        });
      });
    });
  }

  function renderRtIntradayLineChart(chartKey, domId, payload, market, legendDomId = null) {
    const chart = getOrInitChart(chartKey, domId);
    if (!chart) return;
    chart.hideLoading();

    const u = trUnit(payload.unit || (market === "US" ? "百万美元" : "亿元"));
    const times = payload.times || [];
    const seriesList = payload.series || [];

    if (!times.length || !seriesList.length) {
      renderRtIntradayLegendPanel(legendDomId, chart, [], u, market);
      chart.setOption(
        {
          title: { show: false },
          xAxis: { show: false },
          yAxis: { show: false },
          series: [],
          graphic: [
            {
              type: "text",
              left: "center",
              top: "middle",
              style: {
                text: trText("rt_intraday_empty", "暂无当日分时资金走势数据"),
                fill: "#8b98aa",
                font: "13px sans-serif",
              },
            },
          ],
        },
        true
      );
      return;
    }

    const redUp = isPositiveRed(market);
    const inflowPalette = redUp
      ? ["#f23645", "#f59e0b", "#ec4899", "#fb7185", "#fb923c", "#f43f5e", "#e879f9", "#facc15"]
      : ["#089981", "#2dd4bf", "#84cc16", "#34d399", "#10b981", "#22d3ee", "#a3e635", "#14b8a6"];
    const outflowPalette = redUp
      ? ["#089981", "#38bdf8", "#a78bfa", "#2dd4bf", "#60a5fa", "#818cf8", "#34d399", "#22d3ee"]
      : ["#f23645", "#fb923c", "#a78bfa", "#fb7185", "#f59e0b", "#c084fc", "#f87171", "#f472b6"];
    let inIdx = 0;
    let outIdx = 0;

    const metaMap = {};
    const legendNames = [];
    const legendItemsMeta = [];
    const chartSeries = seriesList.map((s, idx) => {
      const displayName = trName(s.name, s.code);
      legendNames.push(displayName);
      metaMap[displayName] = s;
      const isOut = s.direction === "outflow";
      const rankPos = isOut ? outIdx++ : inIdx++;
      const color = isOut
        ? outflowPalette[rankPos % outflowPalette.length]
        : inflowPalette[rankPos % inflowPalette.length];
      const isHighlight = rankPos < 3;

      legendItemsMeta.push({
        displayName,
        color,
        direction: isOut ? "outflow" : "inflow",
        netFlow: Number(s.net_flow || 0),
        isHighlight,
      });

      const cfg = {
        name: displayName,
        type: "line",
        smooth: 0.2,
        showSymbol: false,
        symbolSize: 5,
        z: isHighlight ? 3 : 1,
        data: s.values || [],
        lineStyle: {
          color,
          width: isHighlight ? 2.2 : 1.15,
          opacity: isHighlight ? 1 : 0.38,
        },
        itemStyle: { color },
        emphasis: {
          focus: "series",
          lineStyle: { width: 2.8, opacity: 1 },
        },
        blur: {
          lineStyle: { opacity: 0.1 },
        },
      };
      if (idx === 0) {
        cfg.markLine = {
          silent: true,
          symbol: "none",
          lineStyle: { color: "rgba(148,163,184,0.35)", type: "dashed", width: 1 },
          label: { show: false },
          data: [{ yAxis: 0 }],
        };
      }
      return cfg;
    });

    chart.setOption(
      {
        tooltip: {
          trigger: "axis",
          confine: true,
          backgroundColor: "#111822",
          borderColor: "#263244",
          textStyle: { color: "#d8e1ea", fontSize: 12 },
          formatter: (params) => {
            if (!params || !params.length) return "";
            const timeStr = params[0].axisValue || "";
            const dateTag = payload.trade_date ? `${payload.trade_date} ` : "";
            const sorted = [...params].sort((a, b) => Number(b.value) - Number(a.value));
            const useTwoCols = sorted.length > 14;
            const rows = sorted
              .map((p) => {
                const meta = metaMap[p.seriesName] || {};
                const valNum = Number(p.value || 0);
                const valColor = colorForVal(valNum);
                return `
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;${useTwoCols ? "font-size:11.5px;padding:1px 0;" : "margin:2px 0;"}">
                    <span style="white-space:nowrap;">${p.marker}${escapeHtml(p.seriesName)}</span>
                    <span style="font-variant-numeric:tabular-nums;white-space:nowrap;">
                      <b style="color:${valColor};">${fmtSigned(valNum, 2, " " + u)}</b>
                      <span style="color:#8b98aa;font-size:10.5px;"> (${fmtSigned(meta.pct_chg || 0, 2, "%")})</span>
                    </span>
                  </div>
                `;
              })
              .join("");
            const body = useTwoCols
              ? `<div style="display:grid;grid-template-columns:repeat(2,minmax(168px,1fr));column-gap:16px;row-gap:2px;max-height:68vh;overflow-y:auto;">${rows}</div>`
              : rows;
            const countLabel = isEn() ? `${sorted.length} items` : `共 ${sorted.length} 项`;
            return `<div style="font-weight:600;margin-bottom:5px;color:#fff;">${escapeHtml(dateTag + timeStr)} <span style="color:#8b98aa;font-weight:400;font-size:11px;">(${countLabel})</span></div>${body}`;
          },
        },
        legend: {
          show: false,
          data: legendNames,
        },
        grid: { left: 52, right: 20, top: 32, bottom: 26 },
        xAxis: {
          type: "category",
          data: times,
          boundaryGap: false,
          axisLabel: { color: "#8b98aa", fontSize: 10 },
          axisLine: { lineStyle: { color: "#263244" } },
        },
        yAxis: {
          type: "value",
          name: u,
          nameGap: 10,
          nameTextStyle: { color: "#8b98aa", fontSize: 11 },
          splitLine: { lineStyle: { color: "rgba(148,163,184,0.1)" } },
          axisLabel: { color: "#8b98aa", fontSize: 11 },
        },
        series: chartSeries,
      },
      true
    );
    renderRtIntradayLegendPanel(legendDomId, chart, legendItemsMeta, u, market);
  }

  async function renderRtChartByScope(scope, barLabelFormatter = null) {
    const d = state.rtData;
    if (!d) return;

    const en = isEn();
    const u = trUnit(d.unit);
    const defaultSecTip = (x, unitLabel) => {
      const nm = trName(x.name, x.code);
      if (en) {
        return `
          <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(nm)}</div>
          <div>Change: <b>${fmtSigned(x.pct_chg, 2, "%")}</b></div>
          <div>Net Flow: <b>${fmtSigned(x.net_flow, 2, " " + unitLabel)}</b> (Ratio ${fmtSigned(x.net_ratio, 2, "%")})</div>
          <div>In / Out: ${fmtNum(x.inflow, 2)} / ${fmtNum(x.outflow, 2)} ${unitLabel}</div>
          <div>Leader: ${escapeHtml(x.lead_stock || "--")} (${fmtSigned(x.lead_pct, 2, "%")})</div>
        `;
      }
      return `
        <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(nm)}</div>
        <div>涨跌幅：<b>${fmtSigned(x.pct_chg, 2, "%")}</b></div>
        <div>主力净额：<b>${fmtSigned(x.net_flow, 2, " " + unitLabel)}</b> (净占比 ${fmtSigned(x.net_ratio, 2, "%")})</div>
        <div>流入 / 流出：${fmtNum(x.inflow, 2)} / ${fmtNum(x.outflow, 2)} ${unitLabel}</div>
        <div>领涨股：${escapeHtml(x.lead_stock || "--")} (${fmtSigned(x.lead_pct, 2, "%")})</div>
      `;
    };
    const defaultEtfTip = (x, unitLabel) => {
      const nm = trName(x.name, x.code);
      if (en) {
        return `
          <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(nm)} (${x.code})</div>
          <div>Last Price: <b>${fmtNum(x.price, 3)}</b> (${fmtSigned(x.pct_chg, 2, "%")})</div>
          <div>Active Net Flow: <b>${fmtSigned(x.net_flow, 2, " " + unitLabel)}</b> (${fmtSigned(x.net_ratio, 2, "%")})</div>
          <div>Turnover: ${fmtNum(x.turnover, 2)} ${unitLabel} · Vol Ratio: ${fmtNum(x.vol_ratio, 2)}</div>
          <div>IOPV Prem/Disc: ${fmtSigned(x.discount_pct, 2, "%")}</div>
        `;
      }
      return `
        <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(nm)} (${x.code})</div>
        <div>最新价：<b>${fmtNum(x.price, 3)}</b> (${fmtSigned(x.pct_chg, 2, "%")})</div>
        <div>盘中主动净买：<b>${fmtSigned(x.net_flow, 2, " " + unitLabel)}</b> (净占比 ${fmtSigned(x.net_ratio, 2, "%")})</div>
        <div>实时成交额：${fmtNum(x.turnover, 2)} ${unitLabel} · 量比：${fmtNum(x.vol_ratio, 2)}</div>
        <div>IOPV 折溢价：${fmtSigned(x.discount_pct, 2, "%")}</div>
      `;
    };

    const cfgMap = {
      industries: {
        chartKey: "rtIndustries",
        domId: "chart-rt-industries",
        legendDomId: "legend-rt-industries",
        subId: "rt-ind-rank-sub",
        defaultSubKey: "rt_ind_rank_sub",
        baseHeight: "460px",
        getChartType: () => state.rtIndChartType,
        getEachCount: () => state.rtIndEach,
        items: d.industries || [],
        tipFn: barLabelFormatter || defaultSecTip,
      },
      concepts: {
        chartKey: "rtConcepts",
        domId: "chart-rt-concepts",
        legendDomId: "legend-rt-concepts",
        subId: "rt-con-rank-sub",
        defaultSubKey: "rt_con_rank_sub",
        baseHeight: "460px",
        getChartType: () => state.rtConChartType,
        getEachCount: () => state.rtConEach,
        items: d.concepts || [],
        tipFn: barLabelFormatter || defaultSecTip,
      },
      etfs: {
        chartKey: "rtEtfs",
        domId: "chart-rt-etfs",
        legendDomId: "legend-rt-etfs",
        subId: "rt-etf-rank-sub",
        defaultSubKey: null,
        baseHeight: "420px",
        getChartType: () => state.rtEtfChartType,
        getEachCount: () => state.rtEtfEach,
        items: d.etfs || [],
        tipFn: barLabelFormatter || defaultEtfTip,
      },
    };
    const cfg = cfgMap[scope];
    if (!cfg) return;

    const chart = getOrInitChart(cfg.chartKey, cfg.domId);
    const domEl = document.getElementById(cfg.domId);
    const subEl = cfg.subId ? document.getElementById(cfg.subId) : null;
    const chartType = cfg.getChartType();
    const each = cfg.getEachCount();

    const targetHeight =
      chartType === "bar" && each === 20 && cfg.items.length > 24 ? "820px" : cfg.baseHeight;
    if (domEl && domEl.style.height !== targetHeight) {
      domEl.style.height = targetHeight;
      if (chart) chart.resize();
    }

    if (chartType === "bar") {
      const legEl = cfg.legendDomId ? document.getElementById(cfg.legendDomId) : null;
      if (legEl) {
        legEl.classList.add("hidden");
        legEl.innerHTML = "";
      }
      if (subEl) {
        if (cfg.defaultSubKey) {
          subEl.textContent = trText(cfg.defaultSubKey, subEl.textContent);
        } else {
          const etfCnt = (d.etfs || []).length;
          if (en) {
            const mktTxt = d.market === "CN" ? "China A-Share" : "US";
            subEl.textContent = `Tracking ${etfCnt} ${mktTxt} broad, sector, theme & macro ETFs by intraday active buying / MFM pressure (Top ${each} inflow + Top ${each} outflow)`;
          } else {
            const mktTxt = d.market === "CN" ? "A股" : "美股";
            subEl.textContent = `监控池默认涵盖本站 ${mktTxt} 核心宽基、行业/题材及宏观锚共 ${etfCnt} 只 ETF（支持右上角「+ 新增标的」自定义扩展），按内外盘主动买卖差额/量价模型测算（展示净流入前${each} + 净流出前${each}）`;
          }
        }
      }
      if (chart) chart.hideLoading();
      renderHorizontalFlowChart(
        cfg.chartKey,
        cfg.domId,
        cfg.items,
        d.unit,
        d.market,
        cfg.tipFn,
        "split",
        each * 2
      );
      return;
    }

    // Line mode: intraday cumulative flow trend
    if (subEl) {
      subEl.textContent = trText(
        "rt_intraday_sub",
        "追踪盘中分时累计资金走向：核心首尾前3高亮，其余淡色包络（悬浮聚焦 / 点图例筛选）"
      );
    }

    const targetMarket = d.market;
    const cacheKey = `${targetMarket}:${scope}:${each}`;
    const cached = state.rtIntradayCache[cacheKey];
    if (cached && Date.now() - cached.ts < 60000 && cached.data?.series?.length) {
      renderRtIntradayLineChart(cfg.chartKey, cfg.domId, cached.data, targetMarket, cfg.legendDomId);
      return;
    }

    if (chart) {
      chart.showLoading("default", {
        text: trText("rt_intraday_loading", "加载当日分时走势中..."),
        maskColor: "rgba(11, 16, 24, 0.65)",
        textColor: "#cbd5e1",
        color: "#2dd4bf",
      });
    }

    try {
      const res = await fetch(
        `/api/v1/etf-flow/realtime/intraday?market=${encodeURIComponent(targetMarket)}&scope=${encodeURIComponent(scope)}&each=${each}`
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      if (payload?.series?.length) {
        state.rtIntradayCache[cacheKey] = { ts: Date.now(), data: payload };
      }
      if (
        cfg.getChartType() === "line" &&
        cfg.getEachCount() === each &&
        state.rtData?.market === targetMarket
      ) {
        renderRtIntradayLineChart(cfg.chartKey, cfg.domId, payload, targetMarket, cfg.legendDomId);
      }
    } catch {
      if (
        cfg.getChartType() === "line" &&
        cfg.getEachCount() === each &&
        state.rtData?.market === targetMarket
      ) {
        renderRtIntradayLineChart(
          cfg.chartKey,
          cfg.domId,
          { unit: u, times: [], series: [] },
          targetMarket,
          cfg.legendDomId
        );
      }
    }
  }

  function renderRtQuadrantChart(d) {
    const en = isEn();
    const u = trUnit(d.unit);
    const isIndustry = state.rtQDim !== "concepts";
    const kindLabel = isIndustry ? (en ? "Sector" : "行业") : en ? "Theme" : "题材";
    const sourceList = isIndustry ? d.industries || [] : d.concepts || [];
    const pts = sourceList.map((x) => ({ ...x, kind: kindLabel }));

    const qTitleEl = document.getElementById("rt-quadrant-title");
    const qSubEl = document.getElementById("rt-quadrant-sub");
    if (qTitleEl && qSubEl) {
      if (en) {
        qTitleEl.textContent = isIndustry
          ? "[Sectors] Intraday Change vs Money Flow 4-Quadrant Matrix"
          : "[Themes] Intraday Change vs Money Flow 4-Quadrant Matrix";
        qSubEl.textContent = isIndustry
          ? `Tracking ${pts.length} sectors independently to prevent overlapping thematic double-counting`
          : `Tracking ${pts.length} active market themes across intraday leadership and profit-taking`;
      } else {
        qTitleEl.textContent = isIndustry
          ? "【分行业】涨跌幅与资金流四象限轮动矩阵"
          : "【分题材 / 概念】涨跌幅与资金流四象限轮动矩阵";
        qSubEl.textContent = isIndustry
          ? `当前覆盖 ${pts.length} 个行业板块 · 独立统计行业四象限轮动，无概念题材重叠累加干扰`
          : `当前覆盖 ${pts.length} 个概念题材 · 独立对比热门题材日内主线共振与筹码派发`;
      }
    }

    renderQuadrantMatrix("rt-quadrant-matrix", pts, d.unit, d.market, {
      getPct: (x) => x.pct_chg || 0,
      getSubTag: () => "",
    });

    const matrixEl = document.getElementById("rt-quadrant-matrix");
    const chartEl = document.getElementById("chart-rt-quadrant");
    if (state.rtQMode === "matrix") {
      matrixEl.classList.remove("hidden");
      chartEl.classList.add("hidden");
      return;
    }
    matrixEl.classList.add("hidden");
    chartEl.classList.remove("hidden");

    const chart = getOrInitChart("rtQuadrant", "chart-rt-quadrant");
    if (!chart) return;
    chart.resize();

    const scatterPts = [
      ...pts.slice(0, 18),
      ...pts.slice(-14),
    ].filter((x, idx, arr) => arr.findIndex((y) => y.name === x.name) === idx);
    const maxTurn = Math.max(...scatterPts.map((x) => x.turnover || 1), 1);

    const scatterData = scatterPts.map((x) => ({
      name: trName(x.name, x.code),
      value: [x.pct_chg, x.net_flow, x.turnover, x.kind, trQuad(x.quadrant), x.net_ratio],
      symbol: isIndustry ? "circle" : "diamond",
      symbolSize: Math.max(10, Math.min(30, 10 + Math.sqrt((x.turnover || 1) / maxTurn) * 20)),
      itemStyle: {
        color: colorForVal(x.net_flow, d.market),
        opacity: 0.82,
        borderColor: isIndustry ? "#f8fafc" : "#fbbf24",
        borderWidth: 1,
      },
    }));

    chart.setOption(
      {
        tooltip: {
          trigger: "item",
          backgroundColor: "#111822",
          borderColor: "#263244",
          textStyle: { color: "#d8e1ea", fontSize: 12 },
          formatter: (p) => {
            const v = p.value;
            if (en) {
              return `
                <div style="font-weight:600;margin-bottom:4px;">[${v[3]}] ${escapeHtml(p.name)}</div>
                <div>Quadrant: <b>${escapeHtml(v[4])}</b></div>
                <div>Change: <b>${fmtSigned(v[0], 2, "%")}</b></div>
                <div>Net Flow: <b>${fmtSigned(v[1], 2, " " + u)}</b> (${fmtSigned(v[5], 2, "%")})</div>
                <div>Turnover: <b>${fmtNum(v[2], 1)} ${u}</b></div>
              `;
            }
            return `
              <div style="font-weight:600;margin-bottom:4px;">[${v[3]}] ${escapeHtml(p.name)}</div>
              <div>象限：<b>${v[4]}</b></div>
              <div>涨跌幅：<b>${fmtSigned(v[0], 2, "%")}</b></div>
              <div>实时净额：<b>${fmtSigned(v[1], 2, " " + u)}</b> (净占比 ${fmtSigned(v[5], 2, "%")})</div>
              <div>总成交/资金：<b>${fmtNum(v[2], 1)} ${u}</b></div>
            `;
          },
        },
        grid: { left: 56, right: 26, top: 28, bottom: 38 },
        xAxis: {
          name: en ? "Intraday Chg (%)" : "实时涨跌幅 (%)",
          nameLocation: "middle",
          nameGap: 24,
          nameTextStyle: { color: "#8b98aa", fontSize: 11 },
          splitLine: { lineStyle: { color: "rgba(148,163,184,0.08)" } },
          axisLabel: { color: "#8b98aa", fontSize: 11 },
          axisLine: { lineStyle: { color: "#334155" } },
        },
        yAxis: {
          name: en ? `Net Flow (${u})` : `净流向 (${u})`,
          nameTextStyle: { color: "#8b98aa", fontSize: 11 },
          splitLine: { lineStyle: { color: "rgba(148,163,184,0.08)" } },
          axisLabel: { color: "#8b98aa", fontSize: 11 },
          axisLine: { lineStyle: { color: "#334155" } },
        },
        graphic: [
          { type: "text", right: 32, top: 32, style: { text: en ? "Momentum Leaders (Up + Inflow)" : "主线共振 (价涨流入)", fill: "rgba(216,225,234,0.28)", font: "bold 11px sans-serif" } },
          { type: "text", left: 66, top: 32, style: { text: en ? "Dip Buying (Down + Inflow)" : "逆势抄底 (价跌流入)", fill: "rgba(216,225,234,0.28)", font: "bold 11px sans-serif" } },
          { type: "text", right: 32, bottom: 48, style: { text: en ? "Profit Taking (Up + Outflow)" : "逢高兑现 (价涨流出)", fill: "rgba(216,225,234,0.28)", font: "bold 11px sans-serif" } },
          { type: "text", left: 66, bottom: 48, style: { text: en ? "Capital Exit (Down + Outflow)" : "资金撤离 (价跌流出)", fill: "rgba(216,225,234,0.28)", font: "bold 11px sans-serif" } },
        ],
        series: [
          {
            type: "scatter",
            data: scatterData,
            labelLayout: { hideOverlap: true },
            label: {
              show: true,
              position: "top",
              color: "#d1d4dc",
              fontSize: 10,
              formatter: (p) => p.name.replace(/\s*\([A-Z]+\)$/, ""),
            },
            markLine: {
              silent: true,
              symbol: "none",
              lineStyle: { color: "rgba(148,163,184,0.35)", type: "dashed" },
              data: [{ xAxis: 0 }, { yAxis: 0 }],
            },
          },
        ],
      },
      true
    );
  }

  function renderRealtimeTable() {
    const d = state.rtData;
    if (!d) return;

    const en = isEn();
    const u = trUnit(d.unit);
    const thead = document.getElementById("rt-table-head");
    const tbody = document.getElementById("rt-table-body");
    const kw = state.rtSearch.trim().toLowerCase();

    if (state.rtTab === "etfs") {
      thead.innerHTML = en
        ? `
        <tr>
          <th data-rtsort="code">Ticker</th>
          <th data-rtsort="name">ETF Name / Cluster</th>
          <th data-rtsort="category">Type</th>
          <th data-rtsort="price">Last Price</th>
          <th data-rtsort="pct_chg">Change</th>
          <th data-rtsort="net_flow">Active Net Flow</th>
          <th data-rtsort="net_ratio">Flow Ratio</th>
          <th data-rtsort="turnover">Turnover</th>
          <th data-rtsort="vol_ratio">Vol Ratio</th>
          <th data-rtsort="discount_pct">IOPV Prem/Disc</th>
          <th data-rtsort="quadrant">Quadrant</th>
        </tr>
      `
        : `
        <tr>
          <th data-rtsort="code">代码</th>
          <th data-rtsort="name">ETF名称 / 所属簇</th>
          <th data-rtsort="category">分类</th>
          <th data-rtsort="price">最新价</th>
          <th data-rtsort="pct_chg">涨跌幅</th>
          <th data-rtsort="net_flow">盘中主动净买</th>
          <th data-rtsort="net_ratio">主动净占比</th>
          <th data-rtsort="turnover">实时成交额</th>
          <th data-rtsort="vol_ratio">量比</th>
          <th data-rtsort="discount_pct">IOPV折溢价</th>
          <th data-rtsort="quadrant">象限</th>
        </tr>
      `;
    } else {
      thead.innerHTML = en
        ? `
        <tr>
          <th data-rtsort="code">Code</th>
          <th data-rtsort="name">${state.rtTab === "industries" ? "Sector" : "Theme / Concept"}</th>
          <th data-rtsort="company_count">Constituents</th>
          <th data-rtsort="pct_chg">Change</th>
          <th data-rtsort="net_flow">Net Flow</th>
          <th data-rtsort="net_ratio">Flow Ratio</th>
          <th data-rtsort="inflow">Inflow</th>
          <th data-rtsort="outflow">Outflow</th>
          <th data-rtsort="lead_stock">Top Mover</th>
          <th data-rtsort="quadrant">Quadrant</th>
        </tr>
      `
        : `
        <tr>
          <th data-rtsort="code">代码/标识</th>
          <th data-rtsort="name">${state.rtTab === "industries" ? "行业板块" : "概念题材"}</th>
          <th data-rtsort="company_count">成分/龙头数</th>
          <th data-rtsort="pct_chg">实时涨跌</th>
          <th data-rtsort="net_flow">实时净流入</th>
          <th data-rtsort="net_ratio">净占比</th>
          <th data-rtsort="inflow">流入资金</th>
          <th data-rtsort="outflow">流出资金</th>
          <th data-rtsort="lead_stock">领涨股</th>
          <th data-rtsort="quadrant">行为象限</th>
        </tr>
      `;
    }

    let sourceRows =
      state.rtTab === "industries"
        ? d.industries || []
        : state.rtTab === "concepts"
          ? d.concepts || []
          : d.etfs || [];

    let rows = sourceRows.filter((item) => {
      if (!kw) return true;
      const ename = trName(item.name, item.code).toLowerCase();
      const ecluster = trName(item.cluster_name).toLowerCase();
      return (
        String(item.code || "").toLowerCase().includes(kw) ||
        String(item.name || "").toLowerCase().includes(kw) ||
        String(item.lead_stock || "").toLowerCase().includes(kw) ||
        String(item.cluster_name || "").toLowerCase().includes(kw) ||
        ename.includes(kw) ||
        ecluster.includes(kw)
      );
    });

    rows.sort((a, b) => {
      const va = a[state.rtSortKey];
      const vb = b[state.rtSortKey];
      if (typeof va === "string") {
        return state.rtSortDesc ? vb.localeCompare(va) : va.localeCompare(vb);
      }
      return state.rtSortDesc ? (vb || 0) - (va || 0) : (va || 0) - (vb || 0);
    });

    const catLabelMap = en
      ? {
          broad: '<span class="badge-tag bg-[#2dd4bf]/15 text-[#5eead4] border border-[#2dd4bf]/35">Broad</span>',
          sector: '<span class="badge-tag bg-violet-500/15 text-[#c4b5fd] border border-violet-400/35">Sector</span>',
          theme: '<span class="badge-tag bg-[#fbbf24]/15 text-[#fcd34d] border border-[#fbbf24]/35">Theme</span>',
          macro: '<span class="badge-tag bg-[#2a2e39] text-[#a8b5c7] border border-[#363c4e]">Macro</span>',
        }
      : {
          broad: '<span class="badge-tag bg-[#2dd4bf]/15 text-[#5eead4] border border-[#2dd4bf]/35">宽基</span>',
          sector: '<span class="badge-tag bg-violet-500/15 text-[#c4b5fd] border border-violet-400/35">行业</span>',
          theme: '<span class="badge-tag bg-[#fbbf24]/15 text-[#fcd34d] border border-[#fbbf24]/35">题材</span>',
          macro: '<span class="badge-tag bg-[#2a2e39] text-[#a8b5c7] border border-[#363c4e]">宏观</span>',
        };

    if (state.rtTab === "etfs") {
      tbody.innerHTML = rows
        .map((r) => {
          const flowCls = classForVal(r.net_flow, d.market);
          const pctCls = classForVal(r.pct_chg, d.market);
          return `
            <tr data-code="${escapeHtml(r.code)}">
              <td class="font-mono font-semibold text-[#2dd4bf]">${escapeHtml(r.code)}</td>
              <td>
                <div class="font-medium text-white">${escapeHtml(trName(r.name, r.code))}</div>
                <div class="text-[11px] text-[#787b86]">${escapeHtml(trName(r.cluster_name))}</div>
              </td>
              <td>${catLabelMap[r.category] || r.category}</td>
              <td class="text-[#d8e1ea]">${fmtNum(r.price, 3)}</td>
              <td class="font-semibold ${pctCls}">${fmtSigned(r.pct_chg, 2, "%")}</td>
              <td class="font-bold ${flowCls}">${fmtSigned(r.net_flow, 2, " " + u)}</td>
              <td class="${flowCls}">${fmtSigned(r.net_ratio, 2, "%")}</td>
              <td class="text-[#a8b5c7]">${fmtNum(r.turnover, 2)} ${u}</td>
              <td class="text-[#d8e1ea]">${fmtNum(r.vol_ratio, 2)}</td>
              <td class="text-[#a8b5c7]">${fmtSigned(r.discount_pct, 2, "%")}</td>
              <td><span class="badge-tag bg-[#1c2030] text-[#d1d4dc] border border-[#2a2e39]">${escapeHtml(trQuad(r.quadrant))}</span></td>
            </tr>
          `;
        })
        .join("");

      tbody.querySelectorAll("tr").forEach((tr) => {
        tr.addEventListener("click", () => openDetailModal(tr.dataset.code));
      });
    } else {
      tbody.innerHTML = rows
        .map((r) => {
          const flowCls = classForVal(r.net_flow, d.market);
          const pctCls = classForVal(r.pct_chg, d.market);
          const leadCls = classForVal(r.lead_pct, d.market);
          return `
            <tr>
              <td class="font-mono text-[#8b98aa] text-xs">${escapeHtml(r.code)}</td>
              <td class="font-semibold text-white">${escapeHtml(trName(r.name, r.code))}</td>
              <td class="text-[#a8b5c7]">${r.company_count || "--"}</td>
              <td class="font-semibold ${pctCls}">${fmtSigned(r.pct_chg, 2, "%")}</td>
              <td class="font-bold ${flowCls}">${fmtSigned(r.net_flow, 2, " " + u)}</td>
              <td class="${flowCls}">${fmtSigned(r.net_ratio, 2, "%")}</td>
              <td class="text-[#d8e1ea]">${fmtNum(r.inflow, 2)} ${u}</td>
              <td class="text-[#a8b5c7]">${fmtNum(r.outflow, 2)} ${u}</td>
              <td>
                <span class="text-white">${escapeHtml(r.lead_stock || "--")}</span>
                <span class="text-xs font-semibold ml-1 ${leadCls}">${fmtSigned(r.lead_pct, 2, "%")}</span>
              </td>
              <td><span class="badge-tag bg-[#1c2030] text-[#d1d4dc] border border-[#2a2e39]">${escapeHtml(trQuad(r.quadrant))}</span></td>
            </tr>
          `;
        })
        .join("");
    }

    thead.querySelectorAll("th[data-rtsort]").forEach((th) => {
      th.addEventListener("click", () => {
        const key = th.dataset.rtsort;
        if (state.rtSortKey === key) {
          state.rtSortDesc = !state.rtSortDesc;
        } else {
          state.rtSortKey = key;
          state.rtSortDesc = true;
        }
        renderRealtimeTable();
      });
    });
  }

  function updateModeCardPills() {
    const en = isEn();
    const activeTxt = en ? "● Active View" : "● 当前视图";
    const switchTxt = en ? "Switch View" : "点击切换";
    document.querySelectorAll("#view-mode-switch .mode-hero-card").forEach((card) => {
      card.classList.remove("active-teal", "active-gold");
      const pill = card.querySelector(".mode-state-pill");
      if (card.dataset.view === state.viewMode) {
        if (state.viewMode === "realtime") {
          card.classList.add("active-gold");
          if (pill) {
            pill.textContent = activeTxt;
            pill.className = "mode-state-pill badge-tag bg-[#fbbf24]/20 text-[#fcd34d] border border-[#fbbf24]/50";
          }
        } else {
          card.classList.add("active-teal");
          if (pill) {
            pill.textContent = activeTxt;
            pill.className = "mode-state-pill badge-tag bg-[#2dd4bf]/20 text-[#5eead4] border border-[#2dd4bf]/50";
          }
        }
      } else if (pill) {
        pill.textContent = switchTxt;
        pill.className = "mode-state-pill badge-tag bg-[#263244] text-[#8b98aa] border border-[#334155]";
      }
    });
  }

  function persistViewState() {
    try {
      sessionStorage.setItem(
        "rooftop_view_state",
        JSON.stringify({
          viewMode: state.viewMode,
          market: state.market,
          period: state.period,
          tsFlowMode: state.tsFlowMode,
          pmSectorMode: state.pmSectorMode,
          pmQMode: state.pmQMode,
          rtTab: state.rtTab,
          rtIndEach: state.rtIndEach,
          rtConEach: state.rtConEach,
          rtEtfEach: state.rtEtfEach,
          rtIndChartType: state.rtIndChartType,
          rtConChartType: state.rtConChartType,
          rtEtfChartType: state.rtEtfChartType,
          rtQDim: state.rtQDim,
          rtQMode: state.rtQMode,
        })
      );
    } catch {
      // Ignore storage access errors
    }
  }

  function syncUrlParams() {
    try {
      const u = new URL(window.location.href);
      if (state.viewMode === "realtime") {
        u.searchParams.set("view", "realtime");
      } else {
        u.searchParams.delete("view");
      }
      const defaultMarket = state.lang === "en" ? "US" : "CN";
      if (state.market && state.market !== defaultMarket) {
        u.searchParams.set("market", state.market);
      } else {
        u.searchParams.delete("market");
      }
      if (state.period && state.period !== "5d") {
        u.searchParams.set("period", state.period);
      } else {
        u.searchParams.delete("period");
      }
      const nextUrl = `${u.pathname}${u.search}${u.hash}`;
      const curUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextUrl !== curUrl) {
        window.history.replaceState({}, "", nextUrl);
      }
    } catch {
      // Ignore history API errors
    }
  }

  function syncControlsActiveState() {
    document.querySelectorAll(".market-switch-group .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.market === state.market);
    });
    document.querySelectorAll("#period-switch .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.period === state.period);
    });
    document.querySelectorAll("#ts-flow-mode .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.tsmode === state.tsFlowMode);
    });
    document.querySelectorAll("#pm-sector-mode .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.smode === state.pmSectorMode);
    });
    document.querySelectorAll("#pm-quadrant-mode .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.qmode === state.pmQMode);
    });
    document.querySelectorAll("#rt-tab-switch .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.rttab === state.rtTab);
    });
    document.querySelectorAll("#rt-quadrant-dim .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.qdim === state.rtQDim);
    });
    document.querySelectorAll("#rt-quadrant-mode .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.qmode === state.rtQMode);
    });
    [
      ["#rt-ind-rank-mode", state.rtIndEach],
      ["#rt-con-rank-mode", state.rtConEach],
      ["#rt-etf-rank-mode", state.rtEtfEach],
    ].forEach(([sel, val]) => {
      document.querySelectorAll(`${sel} .seg-btn`).forEach((b) => {
        b.classList.toggle("active", Number(b.dataset.each) === val);
      });
    });
    [
      ["#rt-ind-chart-type", state.rtIndChartType],
      ["#rt-con-chart-type", state.rtConChartType],
      ["#rt-etf-chart-type", state.rtEtfChartType],
    ].forEach(([sel, val]) => {
      document.querySelectorAll(`${sel} .seg-btn`).forEach((b) => {
        b.classList.toggle("active", b.dataset.ctype === val);
      });
    });
  }

  // ==================== NATIONAL TEAM LONG-HORIZON MODULE (9-ETF CORE POOL) ====================

  function applyNtRangePreset(preset, rerender = true) {
    if (!state.ntData || !state.ntData.dates?.length) return;
    const [sIdx, eIdx] = resolvePresetIndices(state.ntData, preset);
    state.ntRangePreset = preset;
    state.ntStartIdx = sIdx;
    state.ntEndIdx = eIdx;

    document.querySelectorAll("#nt-range-presets .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.ntrange === preset);
    });
    if (rerender) {
      renderNationalTeamAll(true);
    }
  }

  function findClosestDateIndex(dates, dateStr, isEnd = false) {
    if (!dates || !dates.length) return 0;
    if (!dateStr) return isEnd ? dates.length - 1 : 0;
    if (dateStr <= dates[0]) return 0;
    if (dateStr >= dates[dates.length - 1]) return dates.length - 1;
    for (let i = 0; i < dates.length; i++) {
      if (dates[i] >= dateStr) {
        if (isEnd && dates[i] > dateStr && i > 0) return i - 1;
        return i;
      }
    }
    return dates.length - 1;
  }

  function computeNtMetricsForEtfs(data, etfList, startIdx, endIdx) {
    const dates = data.dates || [];
    const hs300 = data.hs300 || [];
    const shIdx = data.sh_index || [];
    const baseIdx = Math.max(0, Math.min(dates.length - 1, Number(data.base_idx) || 0));
    const s = Math.max(0, Math.min(dates.length - 1, startIdx));
    const e = Math.max(s, Math.min(dates.length - 1, endIdx));

    let windowNetBuy = 0;
    let windowGrossBuy = 0;
    let windowGrossSell = 0;
    let windowEstAddedMv = 0;
    let fullHorizonEstMv = 0;
    let endTotalAum = 0;
    let startSharesYi = 0;
    let endSharesYi = 0;
    let posNum = 0;
    let posDen = 0;
    let posShNum = 0;
    let negNum = 0;
    let negDen = 0;

    const dailyFlow = new Array(e - s + 1).fill(0);
    for (const etf of etfList) {
      const shArr = etf.adj_shares || etf.shares || [];
      const navArr = etf.nav || etf.close || [];
      const nfArr = etf.net_flow || [];
      const aumArr = etf.aum || [];

      const sSh = Number(shArr[s] || 0);
      const eSh = Number(shArr[e] || 0);
      const bSh = Number(shArr[baseIdx] || 0);
      const eNav = Number(navArr[e] || 0);

      startSharesYi += sSh / 10000;
      endSharesYi += eSh / 10000;
      const eAum =
        aumArr[e] !== undefined && aumArr[e] !== null ? Number(aumArr[e]) : (eSh * eNav) / 10000;
      endTotalAum += eAum;
      windowEstAddedMv += (Math.max(0, eSh - sSh) * eNav) / 10000;
      fullHorizonEstMv += (Math.max(0, eSh - bSh) * eNav) / 10000;

      for (let i = s + 1; i <= e; i++) {
        const f = Number(nfArr[i] || 0);
        dailyFlow[i - s] += f;
        windowNetBuy += f;
      }
    }

    for (let k = 1; k < dailyFlow.length; k++) {
      const f = dailyFlow[k];
      const idx = s + k;
      const p300 = Number(hs300[idx] || 0);
      const pSh = Number(shIdx[idx] || 0);
      if (f > 0) {
        windowGrossBuy += f;
        if (p300 > 0) {
          posNum += f * p300;
          posDen += f;
          if (pSh > 0) posShNum += f * pSh;
        }
      } else if (f < 0) {
        windowGrossSell += Math.abs(f);
        if (p300 > 0) {
          negNum += Math.abs(f) * p300;
          negDen += Math.abs(f);
        }
      }
    }

    const netAddedSharesYi = endSharesYi - startSharesYi;
    const sharesGrowthPct = startSharesYi > 0 ? (netAddedSharesYi / startSharesYi) * 100 : 0;

    return {
      startDate: dates[s],
      endDate: dates[e],
      tradingDays: Math.max(1, e - s),
      windowNetBuy,
      windowGrossBuy,
      windowGrossSell,
      windowEstAddedMv,
      fullHorizonEstMv,
      endTotalAum,
      startSharesYi,
      endSharesYi,
      netAddedSharesYi,
      sharesGrowthPct,
      buyAnchor300: posDen > 0 ? posNum / posDen : null,
      buyAnchorSh: posDen > 0 && posShNum > 0 ? posShNum / posDen : null,
      sellAnchor300: negDen > 0 ? negNum / negDen : null,
      estGainSinceBase: fullHorizonEstMv - windowNetBuy,
    };
  }

  function renderNationalTeamKpis(data) {
    const en = isEn();
    const dates = data.dates || [];
    if (!dates.length) return;
    const baseIdx = Math.max(0, Math.min(dates.length - 1, Number(data.base_idx) || 0));
    const sIdx = Math.max(0, Math.min(dates.length - 1, state.ntStartIdx));
    const eIdx = Math.max(sIdx, Math.min(dates.length - 1, state.ntEndIdx));

    const startInput = document.getElementById("nt-start-date");
    const endInput = document.getElementById("nt-end-date");
    if (startInput) {
      startInput.min = dates[0];
      startInput.max = dates[dates.length - 1];
      startInput.value = dates[sIdx];
    }
    if (endInput) {
      endInput.min = dates[0];
      endInput.max = dates[dates.length - 1];
      endInput.value = dates[eIdx];
    }

    const activeEtfs = data.etfs || [];
    const m = computeNtMetricsForEtfs(data, activeEtfs, sIdx, eIdx);
    const isBaseStart = sIdx <= baseIdx;
    const unitYi = en ? " ¥100M" : " 亿元";
    const unitSh = en ? " 100M sh" : " 亿份";

    const winPill = document.getElementById("nt-window-pill");
    if (winPill) {
      const targetLabel = en ? `Core Pool (${activeEtfs.length} ETFs)` : `核心池整体 (${activeEtfs.length}只)`;
      winPill.textContent = `${targetLabel} · ${m.startDate} ~ ${m.endDate} (${m.tradingDays}${en ? "D" : "交易日"})`;
    }

    // KPI 1: Estimated National Team Holding Value (Market Value)
    const mvTitleEl = document.getElementById("nt-kpi-mv-title");
    if (mvTitleEl) {
      mvTitleEl.textContent = isBaseStart
        ? en
          ? "Est. National Team Holding Value"
          : "估算国家队持有金额（当前市值）"
        : en
          ? "Window Added Holding Value (at End NAV)"
          : "区间净增筹码市值（按期末净值）";
    }
    const mvMain = isBaseStart ? m.fullHorizonEstMv : m.windowEstAddedMv;
    document.getElementById("nt-kpi-mv").textContent = `${fmtNum(mvMain, 2)}${unitYi}`;
    document.getElementById("nt-kpi-mv-sub").textContent = isBaseStart
      ? en
        ? `Pool Total AUM: ${fmtNum(m.endTotalAum, 2)} ¥100M (Est. Share ${m.endTotalAum > 0 ? fmtNum((m.fullHorizonEstMv / m.endTotalAum) * 100, 1) : "--"}%)`
        : `对应池总规模 ${fmtNum(m.endTotalAum, 2)} 亿（增量占比约 ${m.endTotalAum > 0 ? fmtNum((m.fullHorizonEstMv / m.endTotalAum) * 100, 1) : "--"}%）`
      : en
        ? `Full-Horizon (since ${data.base_date}) Est. Holding: ${fmtNum(m.fullHorizonEstMv, 2)} ¥100M`
        : `自 ${data.base_date} 全周期估算持有总金额：${fmtNum(m.fullHorizonEstMv, 2)} 亿元`;

    // KPI 2: Cumulative Net Buy (Gross Buy - Gross Sell)
    const netEl = document.getElementById("nt-kpi-net-buy");
    netEl.textContent = `${m.windowNetBuy >= 0 ? "+" : ""}${fmtNum(m.windowNetBuy, 2)}${unitYi}`;
    netEl.style.color = m.windowNetBuy >= 0 ? colorUp() : colorDown();
    document.getElementById("nt-kpi-gross-sub").textContent = en
      ? `Gross Buy +${fmtNum(m.windowGrossBuy, 1)} / Sell -${fmtNum(m.windowGrossSell, 1)}`
      : `期间总买入 +${fmtNum(m.windowGrossBuy, 1)} 亿 / 总兑现 -${fmtNum(m.windowGrossSell, 1)} 亿`;

    // KPI 3: Adjusted Shares Change
    const shEl = document.getElementById("nt-kpi-shares-chg");
    shEl.textContent = `${m.netAddedSharesYi >= 0 ? "+" : ""}${fmtNum(m.netAddedSharesYi, 2)}${unitSh}`;
    shEl.style.color = m.netAddedSharesYi >= 0 ? colorUp() : colorDown();
    document.getElementById("nt-kpi-shares-sub").textContent = en
      ? `${fmtNum(m.startSharesYi, 1)} → ${fmtNum(m.endSharesYi, 1)} (${m.sharesGrowthPct >= 0 ? "+" : ""}${fmtNum(m.sharesGrowthPct, 1)}%)`
      : `${fmtNum(m.startSharesYi, 1)} → ${fmtNum(m.endSharesYi, 1)} 亿份（${m.sharesGrowthPct >= 0 ? "+" : ""}${fmtNum(m.sharesGrowthPct, 1)}%）`;

    // KPI 4: Weighted Buy / Sell Anchors
    document.getElementById("nt-kpi-days-badge").textContent = `${m.tradingDays}${en ? "D" : "日"}`;
    const buyStr = m.buyAnchor300 ? fmtNum(m.buyAnchor300, 0) : "--";
    const sellStr = m.sellAnchor300 ? fmtNum(m.sellAnchor300, 0) : "--";
    document.getElementById("nt-kpi-anchors").textContent = en
      ? `Buy ${buyStr} / Sell ${sellStr}`
      : `买 ${buyStr} / 卖 ${sellStr}`;
    document.getElementById("nt-kpi-aum-sub").textContent = isBaseStart
      ? en
        ? `End Pool AUM ${fmtNum(m.endTotalAum, 1)} · Est. Total Gain ${m.estGainSinceBase >= 0 ? "+" : ""}${fmtNum(m.estGainSinceBase, 1)}`
        : `期末总规模 ${fmtNum(m.endTotalAum, 1)} 亿 · 综合高抛+浮盈 ${m.estGainSinceBase >= 0 ? "+" : ""}${fmtNum(m.estGainSinceBase, 1)} 亿`
      : en
        ? `End Pool AUM: ${fmtNum(m.endTotalAum, 2)} ¥100M`
        : `区间期末总规模：${fmtNum(m.endTotalAum, 2)} 亿元`;
  }

  function renderNationalTeamChart(data, resetZoom = false) {
    const chart = getOrInitChart("ntMain", "chart-nt-main");
    if (!chart || !data?.dates?.length) return;
    const en = isEn();
    const dates = data.dates;
    const hs300 = data.hs300;
    const baseIdx = Math.max(0, Math.min(dates.length - 1, Number(data.base_idx) || 0));
    const activeEtfs = data.etfs || [];

    const n = dates.length;
    const dailyFlow = new Array(n).fill(0);
    const cumNetBuy = new Array(n).fill(0);
    const estMvSeries = new Array(n).fill(0);
    const totalSharesYi = new Array(n).fill(0);
    const addedSharesYi = new Array(n).fill(0);

    let runningNetBuy = 0;
    for (let i = 0; i < n; i++) {
      let dayF = 0;
      let dayEstMv = 0;
      let dayTotSh = 0;
      let dayAddSh = 0;
      for (const etf of activeEtfs) {
        const shArr = etf.adj_shares || etf.shares || [];
        const navArr = etf.nav || etf.close || [];
        const nfArr = etf.net_flow || [];
        const curSh = Number(shArr[i] || 0);
        const baseSh = Number(shArr[baseIdx] || 0);
        const curNav = Number(navArr[i] || 0);
        if (i > baseIdx) {
          dayF += Number(nfArr[i] || 0);
        }
        dayTotSh += curSh / 10000;
        dayAddSh += (curSh - baseSh) / 10000;
        dayEstMv += (Math.max(0, curSh - baseSh) * curNav) / 10000;
      }
      dailyFlow[i] = Number(dayF.toFixed(2));
      if (i > baseIdx) runningNetBuy += dayF;
      cumNetBuy[i] = Number(runningNetBuy.toFixed(2));
      estMvSeries[i] = Number(dayEstMv.toFixed(2));
      totalSharesYi[i] = Number(dayTotSh.toFixed(2));
      addedSharesYi[i] = Number(dayAddSh.toFixed(2));
    }

    const upC = colorUp();
    const downC = colorDown();

    const milestoneLines = (data.milestones || []).map((ms) => ({
      xAxis: ms.date,
      label: {
        formatter: en ? ms.label_en : ms.label_zh,
        color: "#cbd5e1",
        fontSize: 10,
        position: "insideEndTop",
        backgroundColor: "rgba(11,16,24,0.78)",
        padding: [2, 5],
        borderRadius: 3,
      },
      lineStyle: { color: "rgba(148,163,184,0.45)", type: "dashed", width: 1 },
    }));

    const isValueMode = state.ntChartMode === "value";
    const series = isValueMode
      ? [
          {
            name: en ? "Est. Holding Value (¥100M)" : "估算持有金额(亿元)",
            type: "line",
            yAxisIndex: 0,
            data: estMvSeries,
            showSymbol: false,
            smooth: false,
            itemStyle: { color: "#fbbf24" },
            lineStyle: { color: "#fbbf24", width: 2.2 },
            areaStyle: {
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: "rgba(251, 191, 36, 0.24)" },
                { offset: 1, color: "rgba(251, 191, 36, 0.02)" },
              ]),
            },
          },
          {
            name: en ? "Cumulative Net Buy (¥100M)" : "累计净买入(亿元)",
            type: "line",
            yAxisIndex: 0,
            data: cumNetBuy,
            showSymbol: false,
            itemStyle: { color: "#2dd4bf" },
            lineStyle: { color: "#2dd4bf", width: 1.8, type: "dashed" },
          },
          {
            name: en ? "Daily Net Flow (¥100M)" : "当日净申赎(亿元)",
            type: "bar",
            yAxisIndex: 0,
            barMaxWidth: 8,
            data: dailyFlow.map((v) => ({
              value: v,
              itemStyle: { color: v >= 0 ? upC : downC, opacity: 0.65 },
            })),
          },
          {
            name: en ? "CSI 300 Index" : "沪深300点位",
            type: "line",
            yAxisIndex: 1,
            data: hs300,
            showSymbol: false,
            itemStyle: { color: "#93c5fd" },
            lineStyle: { color: "#93c5fd", width: 1.7 },
            markLine: {
              symbol: ["none", "none"],
              silent: true,
              data: milestoneLines,
            },
          },
        ]
      : [
          {
            name: en ? "Total Adj. Shares (100M)" : "复权总份额(亿份)",
            type: "line",
            yAxisIndex: 0,
            data: totalSharesYi,
            showSymbol: false,
            itemStyle: { color: "#2dd4bf" },
            lineStyle: { color: "#2dd4bf", width: 2.2 },
          },
          {
            name: en ? "Net Added Since Base (100M)" : "自基期净增份额(亿份)",
            type: "line",
            yAxisIndex: 0,
            data: addedSharesYi,
            showSymbol: false,
            itemStyle: { color: "#fbbf24" },
            lineStyle: { color: "#fbbf24", width: 2 },
            areaStyle: {
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: "rgba(251, 191, 36, 0.22)" },
                { offset: 1, color: "rgba(251, 191, 36, 0.02)" },
              ]),
            },
          },
          {
            name: en ? "CSI 300 Index" : "沪深300点位",
            type: "line",
            yAxisIndex: 1,
            data: hs300,
            showSymbol: false,
            itemStyle: { color: "#93c5fd" },
            lineStyle: { color: "#93c5fd", width: 1.7 },
            markLine: {
              symbol: ["none", "none"],
              silent: true,
              data: milestoneLines,
            },
          },
        ];

    const sIdx = Math.max(0, Math.min(n - 1, state.ntStartIdx));
    const eIdx = Math.max(sIdx, Math.min(n - 1, state.ntEndIdx));

    state.ntZoomSyncing = true;
    chart.setOption(
      {
        backgroundColor: "transparent",
        animation: false,
        tooltip: {
          trigger: "axis",
          backgroundColor: "#111822",
          borderColor: "#334155",
          textStyle: { color: "#d8e1ea", fontSize: 12 },
          axisPointer: { type: "cross", lineStyle: { color: "#475569" } },
        },
        legend: {
          top: 0,
          textStyle: { color: "#a8b5c7", fontSize: 11 },
          itemWidth: 14,
          itemHeight: 8,
        },
        grid: { left: 60, right: 60, top: 36, bottom: 72 },
        xAxis: {
          type: "category",
          data: dates,
          axisLine: { lineStyle: { color: "#263244" } },
          axisLabel: { color: "#8b98aa", fontSize: 11 },
        },
        yAxis: [
          {
            type: "value",
            name: isValueMode ? (en ? "¥100M" : "亿元") : en ? "100M sh" : "亿份",
            nameTextStyle: { color: "#8b98aa", fontSize: 11 },
            splitLine: { lineStyle: { color: "#1c2432" } },
            axisLabel: { color: "#8b98aa", fontSize: 11 },
          },
          {
            type: "value",
            name: en ? "CSI 300" : "沪深300",
            scale: true,
            nameTextStyle: { color: "#93c5fd", fontSize: 11 },
            splitLine: { show: false },
            axisLabel: { color: "#93c5fd", fontSize: 11 },
          },
        ],
        dataZoom: [
          {
            type: "inside",
            startValue: sIdx,
            endValue: eIdx,
          },
          {
            type: "slider",
            height: 26,
            bottom: 10,
            startValue: sIdx,
            endValue: eIdx,
            borderColor: "#263244",
            backgroundColor: "#0b1018",
            fillerColor: "rgba(56, 189, 248, 0.16)",
            handleStyle: { color: "#38bdf8", borderColor: "#7dd3fc" },
            dataBackground: {
              lineStyle: { color: "#334155" },
              areaStyle: { color: "rgba(56, 189, 248, 0.08)" },
            },
            textStyle: { color: "#8b98aa", fontSize: 10 },
          },
        ],
        series,
      },
      true
    );
    window.setTimeout(() => {
      state.ntZoomSyncing = false;
    }, 60);

    if (!chart.__ntZoomBound) {
      chart.__ntZoomBound = true;
      chart.on("datazoom", () => {
        if (state.ntZoomSyncing || !state.ntData?.dates?.length) return;
        const opt = chart.getOption();
        const dz = opt?.dataZoom?.[0] || opt?.dataZoom?.[1];
        if (!dz) return;
        const total = state.ntData.dates.length;
        let nextS =
          typeof dz.startValue === "number"
            ? Math.round(dz.startValue)
            : Math.round(((dz.start || 0) / 100) * (total - 1));
        let nextE =
          typeof dz.endValue === "number"
            ? Math.round(dz.endValue)
            : Math.round(((dz.end ?? 100) / 100) * (total - 1));
        nextS = Math.max(0, Math.min(total - 2, nextS));
        nextE = Math.max(nextS + 1, Math.min(total - 1, nextE));
        if (nextS === state.ntStartIdx && nextE === state.ntEndIdx) return;

        state.ntStartIdx = nextS;
        state.ntEndIdx = nextE;
        state.ntRangePreset = "custom";
        document.querySelectorAll("#nt-range-presets .seg-btn").forEach((b) => {
          b.classList.remove("active");
        });
        if (state.ntZoomTimer) clearTimeout(state.ntZoomTimer);
        state.ntZoomTimer = setTimeout(() => {
          renderNationalTeamKpis(state.ntData);
        }, 90);
      });
    }
  }

  function renderNationalTeamAll(resetZoom = false) {
    if (!state.ntData || !state.ntData.dates?.length) return;
    renderNationalTeamKpis(state.ntData);
    renderNationalTeamChart(state.ntData, resetZoom);
  }

  async function loadNationalTeamHistory() {
    try {
      const res = await fetch("/api/v1/etf-flow/national-team/history");
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showToast(err.detail || (isEn() ? "Long-horizon data unavailable" : "国家队长周期数据暂未同步"));
        return;
      }
      const data = await res.json();
      state.ntData = data;
      applyNtRangePreset(state.ntRangePreset === "custom" ? "all" : state.ntRangePreset, true);
      resizeAllCharts();
    } catch (e) {
      showToast((isEn() ? "Failed to load long-horizon data: " : "加载长周期筹码数据失败：") + e.message);
    }
  }

  function syncNationalTeamSectionVisibility() {
    const sec = document.getElementById("nt-long-horizon-section");
    if (!sec) return;
    const show = state.market === "CN" && state.viewMode === "postmarket";
    sec.classList.toggle("hidden", !show);
    if (!show) return;
    if (!state.ntData) {
      loadNationalTeamHistory();
    } else {
      renderNationalTeamAll(false);
    }
  }

  function switchViewMode(view) {
    state.viewMode = view === "realtime" ? "realtime" : "postmarket";

    updateModeCardPills();
    persistViewState();
    syncUrlParams();

    const postEl = document.getElementById("view-postmarket");
    const rtEl = document.getElementById("view-realtime");

    postEl.classList.toggle("hidden", state.viewMode !== "postmarket");
    rtEl.classList.toggle("hidden", state.viewMode !== "realtime");

    if (state.viewMode === "realtime") {
      if (!state.rtData || state.rtData.market !== state.market) {
        loadRealtime(false).then(() => resizeAllCharts());
      } else {
        renderRealtimeAll();
        resizeAllCharts();
      }
    } else {
      if (!state.data || state.data.market !== state.market) {
        loadDashboard().then(() => resizeAllCharts());
      } else {
        syncNationalTeamSectionVisibility();
        resizeAllCharts();
      }
    }
  }

  function setGlobalMarket(market) {
    state.market = market;
    state.rtIntradayCache = {};
    persistViewState();
    syncUrlParams();
    document.querySelectorAll(".market-switch-group .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.market === market);
    });
    if (state.viewMode === "realtime") {
      loadRealtime(false);
    } else {
      loadDashboard();
      preloadRealtimeBadge();
    }
  }

  function setLanguage(lang) {
    state.lang = lang === "en" ? "en" : "zh";
    try {
      localStorage.setItem("rooftop_lang", state.lang);
    } catch {
      // Ignore storage errors
    }
    document.querySelectorAll("#lang-switch .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.lang === state.lang);
    });

    // Update browser path between / and /en/ cleanly while preserving market/period/view params
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete("lang");
      const targetPath = state.lang === "en" ? "/en/" : "/";
      if (u.pathname !== targetPath) {
        window.history.replaceState({}, "", `${targetPath}${u.search}${u.hash}`);
      }
    } catch {
      // Ignore history API errors
    }
    syncUrlParams();

    if (I18N) {
      I18N.applyStaticTranslations(state.lang);
    }
    updateModeCardPills();

    if (state.data) renderAll();
    if (state.ntData && state.market === "CN" && state.viewMode === "postmarket") {
      renderNationalTeamAll(false);
    }
    if (state.rtData) {
      if (state.viewMode === "realtime") {
        renderRealtimeAll();
      } else if (state.rtData.session) {
        updateHeroRealtimeStatusPill(state.rtData.session);
      }
    }
    const detailModal = document.getElementById("modal-detail");
    if (detailModal && detailModal.classList.contains("open")) {
      if (state.modalIsLong && state.cnAllData && state.modalCode) {
        renderCnLongDetailModal(false);
      } else if (state.detailPayload) {
        renderDetailPayload(state.detailPayload);
      }
    }
  }

  function setColorScheme(scheme) {
    state.colorScheme = scheme === "green-up" ? "green-up" : "red-up";
    try {
      localStorage.setItem("rooftop_color_scheme", state.colorScheme);
    } catch {
      // Ignore storage write errors
    }
    document.querySelectorAll(".color-scheme-group .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.scheme === state.colorScheme);
    });
    if (state.data) {
      renderAll();
    }
    if (state.ntData && state.market === "CN" && state.viewMode === "postmarket") {
      renderNationalTeamAll(false);
    }
    if (state.rtData) {
      renderRealtimeAll();
    }
    const detailModal = document.getElementById("modal-detail");
    if (detailModal && detailModal.classList.contains("open")) {
      if (state.modalIsLong && state.cnAllData && state.modalCode) {
        renderCnLongDetailModal(false);
      } else if (state.detailPayload) {
        renderDetailPayload(state.detailPayload);
      }
    }
  }

  // ==================== DETAIL MODAL & CONTROLS ====================

  function renderDetailPayload(payload) {
    const meta = payload.meta;
    const hist = payload.history || [];
    const en = isEn();
    const rawUnit = (meta.market || state.market) === "CN" ? "亿元" : "百万美元";
    const unit = trUnit(rawUnit);
    const dispName = trName(meta.name, meta.code);
    const dispCluster = trName(meta.cluster_name);

    document.getElementById("detail-title").textContent = `${dispName} (${meta.code})`;
    document.getElementById("detail-sub").textContent = en
      ? `Cluster: ${dispCluster} · Exchange: ${meta.exchange} · Latest AUM: ${fmtNum(meta.latest_aum, 2)} ${unit}`
      : `所属簇：${dispCluster} · 交易所：${meta.exchange} · 最新规模：${fmtNum(meta.latest_aum, 2)} ${unit}`;

    const chart = getOrInitChart("detail", "chart-detail");
    if (!chart) return;

    const market = meta.market || state.market;
    const dates = hist.map((x) => x.trade_date);
    const closes = hist.map((x) => x.close);
    const flows = hist.map((x) => ({
      value: x.net_flow,
      itemStyle: {
        color: colorForVal(x.net_flow || 0),
        borderRadius: (x.net_flow || 0) >= 0 ? [3, 3, 0, 0] : [0, 0, 3, 3],
      },
    }));
    const flowLabel = en ? "Daily Net Flow" : "每日净流入";
    const closeLabel = en ? "Close Price" : "收盘价";
    const priceDecimals = market === "CN" ? 3 : 2;

    chart.resize();
    chart.setOption(
      {
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "cross" },
          backgroundColor: "#111822",
          borderColor: "#263244",
          textStyle: { color: "#d8e1ea", fontSize: 12 },
          formatter: (params) => {
            if (!params || !params.length) return "";
            const row = hist[params[0].dataIndex];
            if (!row) return "";
            const hasFlow = row.net_flow !== null && row.net_flow !== undefined && !Number.isNaN(Number(row.net_flow));
            const flowNum = hasFlow ? Number(row.net_flow) : null;
            const flowColor = hasFlow ? colorForVal(flowNum) : "#8b98aa";
            const flowTxt = hasFlow ? fmtSigned(flowNum, 2, " " + unit) : "--";
            const hasClose = row.close !== null && row.close !== undefined && !Number.isNaN(Number(row.close));
            const closeTxt = hasClose ? fmtNum(row.close, priceDecimals) : "--";
            const hasPct = row.pct_chg !== null && row.pct_chg !== undefined && !Number.isNaN(Number(row.pct_chg));
            const pctHtml = hasPct
              ? ` <span style="color:${colorForVal(Number(row.pct_chg))};font-size:11px;">(${fmtSigned(row.pct_chg, 2, "%")})</span>`
              : "";
            return `
              <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(row.trade_date || "")}</div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:14px;">
                <span style="display:inline-flex;align-items:center;gap:6px;"><span style="display:inline-block;width:8px;height:8px;border-radius:9999px;background:${flowColor};"></span>${escapeHtml(flowLabel)}</span>
                <b style="color:${flowColor};">${flowTxt}</b>
              </div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:14px;margin-top:2px;">
                <span style="display:inline-flex;align-items:center;gap:6px;"><span style="display:inline-block;width:8px;height:8px;border-radius:9999px;background:#fbbf24;"></span>${escapeHtml(closeLabel)}</span>
                <span><b>${closeTxt}</b>${pctHtml}</span>
              </div>
            `;
          },
        },
        legend: {
          data: [flowLabel, closeLabel],
          textStyle: { color: "#8b98aa", fontSize: 11 },
        },
        grid: { left: 54, right: 54, top: 34, bottom: 28 },
        xAxis: {
          type: "category",
          data: dates,
          axisLine: { lineStyle: { color: "#263244" } },
          axisLabel: { color: "#8b98aa", fontSize: 10 },
        },
        yAxis: [
          {
            type: "value",
            name: unit,
            nameTextStyle: { color: "#787b86", fontSize: 11 },
            splitLine: { lineStyle: { color: "rgba(148,163,184,0.1)" } },
            axisLabel: { color: "#8b98aa", fontSize: 11 },
          },
          {
            type: "value",
            name: en ? "Price" : "价格",
            scale: true,
            nameTextStyle: { color: "#787b86", fontSize: 11 },
            splitLine: { show: false },
            axisLabel: { color: "#8b98aa", fontSize: 11 },
          },
        ],
        series: [
          {
            name: flowLabel,
            type: "bar",
            itemStyle: { color: makeFlowLegendGradient() },
            data: flows,
            barMaxWidth: 12,
          },
          {
            name: closeLabel,
            type: "line",
            yAxisIndex: 1,
            data: closes,
            showSymbol: false,
            itemStyle: { color: "#fbbf24" },
            lineStyle: { color: "#fbbf24", width: 2 },
          },
        ],
      },
      true
    );
  }

  function updateModalKpisAndInputs(data, etf) {
    const en = isEn();
    const dates = data?.dates || [];
    if (!dates.length || !etf) return;
    const sIdx = Math.max(0, Math.min(dates.length - 1, state.modalStartIdx));
    const eIdx = Math.max(sIdx, Math.min(dates.length - 1, state.modalEndIdx));

    const startInput = document.getElementById("modal-start-date");
    const endInput = document.getElementById("modal-end-date");
    if (startInput) {
      startInput.min = dates[0];
      startInput.max = dates[dates.length - 1];
      startInput.value = dates[sIdx];
    }
    if (endInput) {
      endInput.min = dates[0];
      endInput.max = dates[dates.length - 1];
      endInput.value = dates[eIdx];
    }

    const m = computeSingleEtfRangeMetrics(data, etf, sIdx, eIdx);
    const dispName = trName(etf.name, etf.code);
    const dispCluster = trName(etf.cluster_name);
    const unit = trUnit("亿元");
    const starTxt = etf.national_team_core ? " ★" : "";
    const splitTxt =
      etf.split_events && etf.split_events.length
        ? en
          ? " · Split-Adjusted"
          : " · 份额已复权"
        : "";

    document.getElementById("detail-title").textContent = `${dispName} (${etf.code})${starTxt}`;
    document.getElementById("detail-sub").textContent = en
      ? `Cluster: ${dispCluster} · Exchange: ${etf.exchange}${splitTxt} · End AUM: ${fmtNum(m.latest_aum, 2)} ${unit}`
      : `所属簇：${dispCluster} · 交易所：${etf.exchange}${splitTxt} · 期末规模：${fmtNum(m.latest_aum, 2)} ${unit}`;

    const priceEl = document.getElementById("modal-kpi-price");
    if (priceEl) {
      const pctCls = classForVal(m.period_pct_chg, "CN");
      priceEl.innerHTML = `${fmtNum(m.latest_close, 3)} <span class="text-xs font-semibold ${pctCls}">(${fmtSigned(m.period_pct_chg, 2, "%")})</span>`;
    }
    const datesEl = document.getElementById("modal-kpi-dates");
    if (datesEl) {
      const ipoNote = m.listedMidWindow && etf.first_date ? (en ? ` · IPO ${etf.first_date}` : ` · 上市 ${etf.first_date}`) : "";
      datesEl.textContent = `${m.startDate} ~ ${m.endDate} (${m.tradingDays}${en ? "D" : "日"})${ipoNote}`;
    }

    const flowEl = document.getElementById("modal-kpi-flow");
    if (flowEl) {
      flowEl.textContent = fmtSigned(m.net_flow, 2, ` ${unit}`);
      flowEl.style.color = m.net_flow >= 0 ? colorUp() : colorDown();
    }
    const grossEl = document.getElementById("modal-kpi-gross");
    if (grossEl) {
      grossEl.textContent = en
        ? `Buy +${fmtNum(m.gross_buy, 1)} / Sell -${fmtNum(m.gross_sell, 1)}`
        : `总买 +${fmtNum(m.gross_buy, 1)} 亿 / 总卖 -${fmtNum(m.gross_sell, 1)} 亿`;
    }

    const shEl = document.getElementById("modal-kpi-shares");
    if (shEl) {
      shEl.textContent = `${m.net_added_shares_yi >= 0 ? "+" : ""}${fmtNum(m.net_added_shares_yi, 2)}${en ? " 100M" : " 亿份"}`;
      shEl.style.color = m.net_added_shares_yi >= 0 ? colorUp() : colorDown();
    }
    const shSubEl = document.getElementById("modal-kpi-shares-sub");
    if (shSubEl) {
      shSubEl.textContent = `${fmtNum(m.start_shares_yi, 1)} → ${fmtNum(m.end_shares_yi, 1)} (${fmtSigned(m.shares_growth_pct, 1, "%")})`;
    }

    const aumEl = document.getElementById("modal-kpi-aum");
    if (aumEl) {
      aumEl.textContent = `${fmtNum(m.latest_aum, 1)} / +${fmtNum(m.est_added_mv, 1)} ${unit}`;
    }
    const anchorEl = document.getElementById("modal-kpi-anchor");
    if (anchorEl) {
      const bStr = m.buy_anchor_300 ? fmtNum(m.buy_anchor_300, 0) : "--";
      const sStr = m.sell_anchor_300 ? fmtNum(m.sell_anchor_300, 0) : "--";
      anchorEl.textContent = en
        ? `CSI300 Anchor: Buy ${bStr} / Sell ${sStr}`
        : `沪深300锚：买 ${bStr} / 卖 ${sStr}`;
    }
  }

  function renderCnLongDetailModal(syncZoom = true) {
    const data = state.cnAllData;
    if (!data?.dates?.length || !state.modalCode) return;
    const etf = (data.etfs || []).find((x) => x.code === state.modalCode);
    if (!etf) return;

    const en = isEn();
    const dates = data.dates;
    const n = dates.length;
    const sIdx = Math.max(0, Math.min(n - 1, state.modalStartIdx));
    const eIdx = Math.max(sIdx, Math.min(n - 1, state.modalEndIdx));

    updateModalKpisAndInputs(data, etf);

    document.querySelectorAll("#modal-range-presets .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.mrange === state.modalRangePreset);
    });
    document.querySelectorAll("#modal-chart-mode .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.mmode === state.modalChartMode);
    });

    const chart = getOrInitChart("detail", "chart-detail");
    if (!chart) return;
    chart.resize();

    const shArr = etf.adj_shares || [];
    const navArr = etf.nav || [];
    const rawCloseArr = etf.close || [];
    const closeArr = getAdjustedCloseSeries(dates, rawCloseArr, etf.split_events);
    const nfArr = etf.net_flow || [];

    const firstValidSh = findValidIdxInRange(shArr, 0, n - 1, false);
    const dailyFlowData = new Array(n);
    const cumFlow = new Array(n);
    const sharesYi = new Array(n);
    const aumSeries = new Array(n);

    // Cumulative net inflow anchored at window start so user sees net flow accumulation inside current view
    let running = 0;
    const anchorStart = Math.max(sIdx, firstValidSh >= 0 ? firstValidSh : 0);
    for (let i = 0; i < n; i++) {
      const sh = shArr[i];
      const nv = navArr[i] ?? closeArr[i];
      const nf = nfArr[i];
      sharesYi[i] = sh !== null && sh !== undefined ? Number((Number(sh) / 10000).toFixed(2)) : null;
      aumSeries[i] =
        sh !== null && sh !== undefined && nv !== null && nv !== undefined
          ? Number(((Number(sh) * Number(nv)) / 10000).toFixed(2))
          : null;

      if (nf === null || nf === undefined) {
        dailyFlowData[i] = null;
      } else {
        const val = Number(nf);
        dailyFlowData[i] = {
          value: val,
          itemStyle: { color: colorForVal(val), opacity: 0.72 },
        };
      }

      if (i < anchorStart) {
        cumFlow[i] = null;
      } else if (i === anchorStart) {
        cumFlow[i] = 0;
      } else {
        if (nf !== null && nf !== undefined && Number.isFinite(Number(nf))) {
          running += Number(nf);
        }
        cumFlow[i] = Number(running.toFixed(2));
      }
    }

    const isFlowMode = state.modalChartMode === "flow";
    const unitYi = trUnit("亿元");
    const unitSh = en ? "100M sh" : "亿份";
    const flowLabel = en ? "Daily Net Flow" : "每日净流入";
    const cumLabel = en ? "Window Cum. Flow" : "区间累计净流入";
    const closeLabel = en ? "Close Price" : "收盘价";
    const aumLabel = en ? "Est. AUM" : "估算规模";
    const sharesLabel = en ? "Adj. Shares" : "复权份额";

    const series = isFlowMode
      ? [
          {
            name: flowLabel,
            type: "bar",
            yAxisIndex: 0,
            barMaxWidth: 10,
            itemStyle: { color: makeFlowLegendGradient() },
            data: dailyFlowData,
          },
          {
            name: cumLabel,
            type: "line",
            yAxisIndex: 2,
            data: cumFlow,
            showSymbol: false,
            itemStyle: { color: "#2dd4bf" },
            lineStyle: { color: "#2dd4bf", width: 1.9, type: "dashed" },
          },
          {
            name: closeLabel,
            type: "line",
            yAxisIndex: 1,
            data: closeArr,
            showSymbol: false,
            itemStyle: { color: "#fbbf24" },
            lineStyle: { color: "#fbbf24", width: 2 },
          },
        ]
      : [
          {
            name: aumLabel,
            type: "line",
            yAxisIndex: 0,
            data: aumSeries,
            showSymbol: false,
            itemStyle: { color: "#fbbf24" },
            lineStyle: { color: "#fbbf24", width: 2 },
            areaStyle: {
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: "rgba(251, 191, 36, 0.22)" },
                { offset: 1, color: "rgba(251, 191, 36, 0.02)" },
              ]),
            },
          },
          {
            name: sharesLabel,
            type: "line",
            yAxisIndex: 1,
            data: sharesYi,
            showSymbol: false,
            itemStyle: { color: "#2dd4bf" },
            lineStyle: { color: "#2dd4bf", width: 2.2 },
          },
        ];

    state.modalZoomSyncing = true;
    chart.setOption(
      {
        backgroundColor: "transparent",
        animation: false,
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "cross", lineStyle: { color: "#475569" } },
          backgroundColor: "#111822",
          borderColor: "#334155",
          textStyle: { color: "#d8e1ea", fontSize: 12 },
          formatter: (params) => {
            if (!params || !params.length) return "";
            const idx = params[0].dataIndex;
            const dt = dates[idx] || "";
            const cl = closeArr[idx];
            const nf = nfArr[idx];
            const cf = cumFlow[idx];
            const sh = sharesYi[idx];
            const am = aumSeries[idx];
            const nfColor = nf !== null && nf !== undefined ? colorForVal(Number(nf)) : "#8b98aa";
            const cfColor = cf !== null && cf !== undefined ? colorForVal(Number(cf)) : "#8b98aa";
            return `
              <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(dt)}</div>
              <div style="display:flex;justify-content:space-between;gap:14px;"><span>${escapeHtml(closeLabel)}</span><b>${cl !== null && cl !== undefined ? fmtNum(cl, 3) : "--"}</b></div>
              <div style="display:flex;justify-content:space-between;gap:14px;"><span>${escapeHtml(flowLabel)}</span><b style="color:${nfColor};">${nf !== null && nf !== undefined ? fmtSigned(nf, 2, " " + unitYi) : "--"}</b></div>
              <div style="display:flex;justify-content:space-between;gap:14px;"><span>${escapeHtml(cumLabel)}</span><b style="color:${cfColor};">${cf !== null && cf !== undefined ? fmtSigned(cf, 2, " " + unitYi) : "--"}</b></div>
              <div style="display:flex;justify-content:space-between;gap:14px;"><span>${escapeHtml(sharesLabel)}</span><b style="color:#5eead4;">${sh !== null && sh !== undefined ? fmtNum(sh, 2) + " " + unitSh : "--"}</b></div>
              <div style="display:flex;justify-content:space-between;gap:14px;"><span>${escapeHtml(aumLabel)}</span><b style="color:#fcd34d;">${am !== null && am !== undefined ? fmtNum(am, 2) + " " + unitYi : "--"}</b></div>
            `;
          },
        },
        legend: {
          top: 0,
          textStyle: { color: "#a8b5c7", fontSize: 11 },
          itemWidth: 14,
          itemHeight: 8,
        },
        grid: { left: 58, right: 58, top: 34, bottom: 72 },
        xAxis: {
          type: "category",
          data: dates,
          axisLine: { lineStyle: { color: "#263244" } },
          axisLabel: { color: "#8b98aa", fontSize: 10 },
        },
        yAxis: isFlowMode
          ? [
              {
                type: "value",
                name: `${en ? "Daily" : "单日"}(${unitYi})`,
                nameTextStyle: { color: "#8b98aa", fontSize: 11 },
                splitLine: { lineStyle: { color: "#1c2432" } },
                axisLabel: { color: "#8b98aa", fontSize: 11 },
              },
              {
                type: "value",
                name: en ? "Price" : "前复权价",
                scale: true,
                nameTextStyle: { color: "#fbbf24", fontSize: 11 },
                splitLine: { show: false },
                axisLabel: { color: "#fbbf24", fontSize: 11 },
              },
              {
                type: "value",
                show: false,
                scale: true,
              },
            ]
          : [
              {
                type: "value",
                name: `${aumLabel}(${unitYi})`,
                scale: true,
                nameTextStyle: { color: "#fbbf24", fontSize: 11 },
                splitLine: { lineStyle: { color: "#1c2432" } },
                axisLabel: { color: "#fbbf24", fontSize: 11 },
              },
              {
                type: "value",
                name: `${sharesLabel}(${unitSh})`,
                scale: true,
                nameTextStyle: { color: "#5eead4", fontSize: 11 },
                splitLine: { show: false },
                axisLabel: { color: "#5eead4", fontSize: 11 },
              },
            ],
        dataZoom: [
          {
            type: "inside",
            startValue: sIdx,
            endValue: eIdx,
          },
          {
            type: "slider",
            height: 26,
            bottom: 10,
            startValue: sIdx,
            endValue: eIdx,
            borderColor: "#263244",
            backgroundColor: "#0b1018",
            fillerColor: "rgba(45, 212, 191, 0.16)",
            handleStyle: { color: "#2dd4bf", borderColor: "#5eead4" },
            dataBackground: {
              lineStyle: { color: "#334155" },
              areaStyle: { color: "rgba(45, 212, 191, 0.08)" },
            },
            textStyle: { color: "#8b98aa", fontSize: 10 },
          },
        ],
        series,
      },
      true
    );
    window.setTimeout(() => {
      state.modalZoomSyncing = false;
    }, 60);

    if (!chart.__modalZoomBound) {
      chart.__modalZoomBound = true;
      chart.on("datazoom", () => {
        if (!state.modalIsLong || state.modalZoomSyncing || !state.cnAllData?.dates?.length) return;
        const opt = chart.getOption();
        const dz = opt?.dataZoom?.[0] || opt?.dataZoom?.[1];
        if (!dz) return;
        const total = state.cnAllData.dates.length;
        let nextS =
          typeof dz.startValue === "number"
            ? Math.round(dz.startValue)
            : Math.round(((dz.start || 0) / 100) * (total - 1));
        let nextE =
          typeof dz.endValue === "number"
            ? Math.round(dz.endValue)
            : Math.round(((dz.end ?? 100) / 100) * (total - 1));
        nextS = Math.max(0, Math.min(total - 2, nextS));
        nextE = Math.max(nextS + 1, Math.min(total - 1, nextE));
        if (nextS === state.modalStartIdx && nextE === state.modalEndIdx) return;

        state.modalStartIdx = nextS;
        state.modalEndIdx = nextE;
        state.modalRangePreset = "custom";
        document.querySelectorAll("#modal-range-presets .seg-btn").forEach((b) => {
          b.classList.remove("active");
        });
        if (state.modalZoomTimer) clearTimeout(state.modalZoomTimer);
        state.modalZoomTimer = setTimeout(() => {
          const curEtf = (state.cnAllData.etfs || []).find((x) => x.code === state.modalCode);
          if (curEtf) updateModalKpisAndInputs(state.cnAllData, curEtf);
        }, 90);
      });
    }
  }

  function applyModalRangePreset(preset) {
    if (!state.cnAllData?.dates?.length || !state.modalIsLong) return;
    const [sIdx, eIdx] = resolvePresetIndices(state.cnAllData, preset);
    state.modalRangePreset = preset;
    state.modalStartIdx = sIdx;
    state.modalEndIdx = eIdx;
    renderCnLongDetailModal(true);
  }

  async function openDetailModal(code) {
    const modal = document.getElementById("modal-detail");
    const longCtrl = document.getElementById("detail-long-controls");
    modal.classList.add("open");
    state.modalCode = code;

    if (state.market === "CN") {
      document.getElementById("detail-title").textContent = `${code} · ${isEn() ? "Loading..." : "加载长周期数据中..."}`;
      document.getElementById("detail-sub").textContent = "--";
      try {
        const allData = await ensureCnAllHistory();
        const etf = (allData?.etfs || []).find((x) => x.code === code);
        if (etf) {
          state.modalIsLong = true;
          state.detailPayload = null;
          if (longCtrl) longCtrl.classList.remove("hidden");

          // Inherit table range if user picked a long range; otherwise default to 1y (or full if listed < 1y)
          if (state.detailRangePreset !== "sync") {
            state.modalRangePreset = state.detailRangePreset;
            state.modalStartIdx = state.detailStartIdx;
            state.modalEndIdx = state.detailEndIdx;
          } else {
            const preset = "1y";
            const [sIdx, eIdx] = resolvePresetIndices(allData, preset);
            state.modalRangePreset = preset;
            state.modalStartIdx = sIdx;
            state.modalEndIdx = eIdx;
          }
          renderCnLongDetailModal(true);
          return;
        }
      } catch {
        // Fallback to standard 90-day single ETF endpoint
      }
    }

    // Standard US ETF (or CN fallback) 90-day modal
    state.modalIsLong = false;
    if (longCtrl) longCtrl.classList.add("hidden");
    const res = await fetch(`/api/v1/etf-flow/etf/${state.market}/${encodeURIComponent(code)}`);
    if (!res.ok) return;
    const payload = await res.json();
    state.detailPayload = payload;
    renderDetailPayload(payload);
  }

  function wireEvents() {
    document.querySelectorAll("#lang-switch .seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.lang === state.lang);
      btn.addEventListener("click", () => setLanguage(btn.dataset.lang));
    });

    document.querySelectorAll(".color-scheme-group .seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.scheme === state.colorScheme);
      btn.addEventListener("click", () => setColorScheme(btn.dataset.scheme));
    });

    document.querySelectorAll("#view-mode-switch .mode-hero-card").forEach((card) => {
      card.addEventListener("click", () => switchViewMode(card.dataset.view));
    });

    document.querySelectorAll("#nt-range-presets .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        applyNtRangePreset(btn.dataset.ntrange, true);
      });
    });

    const onNtDateChange = () => {
      if (!state.ntData?.dates?.length) return;
      const sVal = document.getElementById("nt-start-date")?.value;
      const eVal = document.getElementById("nt-end-date")?.value;
      let sIdx = findClosestDateIndex(state.ntData.dates, sVal, false);
      let eIdx = findClosestDateIndex(state.ntData.dates, eVal, true);
      if (eIdx <= sIdx) eIdx = Math.min(state.ntData.dates.length - 1, sIdx + 1);
      state.ntStartIdx = sIdx;
      state.ntEndIdx = eIdx;
      state.ntRangePreset = "custom";
      document.querySelectorAll("#nt-range-presets .seg-btn").forEach((b) => b.classList.remove("active"));
      renderNationalTeamAll(true);
    };
    const ntStartEl = document.getElementById("nt-start-date");
    const ntEndEl = document.getElementById("nt-end-date");
    if (ntStartEl) ntStartEl.addEventListener("change", onNtDateChange);
    if (ntEndEl) ntEndEl.addEventListener("change", onNtDateChange);

    document.querySelectorAll("#nt-chart-mode .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#nt-chart-mode .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.ntChartMode = btn.dataset.ntmode === "shares" ? "shares" : "value";
        if (state.ntData) renderNationalTeamChart(state.ntData, false);
      });
    });

    // Unified Detail Table custom range controls (CN)
    document.querySelectorAll("#detail-range-presets .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        applyDetailRangePreset(btn.dataset.drange || "sync");
      });
    });

    const onDetailDateChange = async () => {
      if (state.market !== "CN") return;
      const sVal = document.getElementById("detail-start-date")?.value;
      const eVal = document.getElementById("detail-end-date")?.value;
      try {
        const allData = await ensureCnAllHistory();
        if (!allData?.dates?.length) return;
        let sIdx = findClosestDateIndex(allData.dates, sVal, false);
        let eIdx = findClosestDateIndex(allData.dates, eVal, true);
        if (eIdx <= sIdx) eIdx = Math.min(allData.dates.length - 1, sIdx + 1);
        state.detailStartIdx = sIdx;
        state.detailEndIdx = eIdx;
        state.detailRangePreset = "custom";
        renderTable();
      } catch (err) {
        showToast((isEn() ? "Failed to load multi-year history: " : "加载全市场长周期历史失败：") + err.message, true);
      }
    };
    const detailStartEl = document.getElementById("detail-start-date");
    const detailEndEl = document.getElementById("detail-end-date");
    if (detailStartEl) detailStartEl.addEventListener("change", onDetailDateChange);
    if (detailEndEl) detailEndEl.addEventListener("change", onDetailDateChange);

    // Single ETF Detail Modal long-horizon controls
    document.querySelectorAll("#modal-range-presets .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        applyModalRangePreset(btn.dataset.mrange || "1y");
      });
    });

    const onModalDateChange = () => {
      if (!state.modalIsLong || !state.cnAllData?.dates?.length) return;
      const sVal = document.getElementById("modal-start-date")?.value;
      const eVal = document.getElementById("modal-end-date")?.value;
      let sIdx = findClosestDateIndex(state.cnAllData.dates, sVal, false);
      let eIdx = findClosestDateIndex(state.cnAllData.dates, eVal, true);
      if (eIdx <= sIdx) eIdx = Math.min(state.cnAllData.dates.length - 1, sIdx + 1);
      state.modalStartIdx = sIdx;
      state.modalEndIdx = eIdx;
      state.modalRangePreset = "custom";
      renderCnLongDetailModal(true);
    };
    const modalStartEl = document.getElementById("modal-start-date");
    const modalEndEl = document.getElementById("modal-end-date");
    if (modalStartEl) modalStartEl.addEventListener("change", onModalDateChange);
    if (modalEndEl) modalEndEl.addEventListener("change", onModalDateChange);

    document.querySelectorAll("#modal-chart-mode .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.modalChartMode = btn.dataset.mmode === "shares" ? "shares" : "flow";
        if (state.modalIsLong) renderCnLongDetailModal(false);
      });
    });

    document.querySelectorAll(".market-switch-group .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => setGlobalMarket(btn.dataset.market));
    });

    document.querySelectorAll("#period-switch .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#period-switch .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.period = btn.dataset.period;
        persistViewState();
        syncUrlParams();
        loadDashboard();
      });
    });

    document.querySelectorAll("#cat-filter .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#cat-filter .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.categoryFilter = btn.dataset.cat;
        renderTable();
      });
    });

    document.getElementById("search-input").addEventListener("input", (e) => {
      state.search = e.target.value;
      renderTable();
    });

    const etfThead = document.getElementById("etf-table-head");
    if (etfThead) {
      etfThead.addEventListener("click", (evt) => {
        const th = evt.target.closest("th[data-sort]");
        if (!th) return;
        const key = th.dataset.sort;
        if (state.sortKey === key) state.sortDesc = !state.sortDesc;
        else {
          state.sortKey = key;
          state.sortDesc = true;
        }
        renderTable();
      });
    }

    // Realtime controls
    function stopRealtimeAutoRefresh() {
      if (state.rtTimer) {
        clearTimeout(state.rtTimer);
        state.rtTimer = null;
      }
    }

    function scheduleRealtimeAutoRefresh() {
      stopRealtimeAutoRefresh();
      if (!state.rtAutoRefresh) return;
      // Wait past the 30s backend cache TTL after each cycle and use force=false
      // so background auto-refresh never collides with force-refresh cooldown limits.
      state.rtTimer = setTimeout(async () => {
        if (!state.rtAutoRefresh) return;
        try {
          if (state.viewMode === "realtime") {
            await loadRealtime(false);
          }
        } catch {
          // Keep auto-refresh alive across transient network errors
        }
        scheduleRealtimeAutoRefresh();
      }, 30500);
    }

    document.getElementById("btn-rt-refresh").addEventListener("click", () => loadRealtime(true));

    document.getElementById("btn-rt-auto").addEventListener("click", () => {
      state.rtAutoRefresh = !state.rtAutoRefresh;
      const dot = document.getElementById("rt-auto-dot");
      const label = document.getElementById("rt-auto-label");
      const btn = document.getElementById("btn-rt-auto");
      if (state.rtAutoRefresh) {
        dot.className = "w-2 h-2 rounded-full bg-[#2dd4bf] animate-pulse";
        label.textContent = isEn() ? "Auto Refresh: 30s" : "自动刷新: 30s";
        btn.classList.add("border-[#2dd4bf]");
        scheduleRealtimeAutoRefresh();
      } else {
        dot.className = "w-2 h-2 rounded-full bg-[#787b86]";
        const isLive = state.rtData?.session?.is_live;
        label.textContent = isLive
          ? isEn()
            ? "Auto Refresh: Off"
            : "自动刷新: 关"
          : isEn()
            ? "Closed (30s: Off)"
            : "休市定格中 (30s刷: 关)";
        btn.classList.remove("border-[#2dd4bf]");
        stopRealtimeAutoRefresh();
      }
    });

    document.querySelectorAll("#rt-tab-switch .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#rt-tab-switch .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.rtTab = btn.dataset.rttab;
        state.rtSortKey = "net_flow";
        state.rtSortDesc = true;
        persistViewState();
        renderRealtimeTable();
      });
    });

    document.getElementById("rt-search-input").addEventListener("input", (e) => {
      state.rtSearch = e.target.value;
      renderRealtimeTable();
    });

    // Post-market timeseries & sector dimension switches
    document.querySelectorAll("#ts-flow-mode .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#ts-flow-mode .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.tsFlowMode = btn.dataset.tsmode;
        persistViewState();
        if (state.data) renderTimeSeriesChart(state.data);
      });
    });

    document.querySelectorAll("#pm-sector-mode .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#pm-sector-mode .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.pmSectorMode = btn.dataset.smode;
        persistViewState();
        if (state.data) {
          renderSectorsChart(state.data);
          renderQuadrantChart(state.data);
        }
      });
    });

    // Quadrant view switches (matrix vs scatter)
    document.querySelectorAll("#pm-quadrant-mode .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#pm-quadrant-mode .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.pmQMode = btn.dataset.qmode;
        persistViewState();
        if (state.data) renderQuadrantChart(state.data);
      });
    });

    document.querySelectorAll("#rt-quadrant-dim .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#rt-quadrant-dim .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.rtQDim = btn.dataset.qdim;
        persistViewState();
        if (state.rtData) renderRtQuadrantChart(state.rtData);
      });
    });

    document.querySelectorAll("#rt-quadrant-mode .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#rt-quadrant-mode .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.rtQMode = btn.dataset.qmode;
        persistViewState();
        if (state.rtData) renderRtQuadrantChart(state.rtData);
      });
    });

    // Realtime ±10 / ±20 selector across both bar and line modes
    [
      ["#rt-ind-rank-mode", "rtIndEach", "industries"],
      ["#rt-con-rank-mode", "rtConEach", "concepts"],
      ["#rt-etf-rank-mode", "rtEtfEach", "etfs"],
    ].forEach(([groupSel, stateKey, scope]) => {
      document.querySelectorAll(`${groupSel} .seg-btn`).forEach((btn) => {
        btn.addEventListener("click", () => {
          document.querySelectorAll(`${groupSel} .seg-btn`).forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          state[stateKey] = Number(btn.dataset.each) === 20 ? 20 : 10;
          persistViewState();
          if (state.rtData) renderRtChartByScope(scope);
        });
      });
    });

    // Realtime chart type switches (bar vs intraday line)
    [
      ["#rt-ind-chart-type", "rtIndChartType", "industries"],
      ["#rt-con-chart-type", "rtConChartType", "concepts"],
      ["#rt-etf-chart-type", "rtEtfChartType", "etfs"],
    ].forEach(([groupSel, stateKey, scope]) => {
      document.querySelectorAll(`${groupSel} .seg-btn`).forEach((btn) => {
        btn.addEventListener("click", () => {
          document.querySelectorAll(`${groupSel} .seg-btn`).forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          state[stateKey] = btn.dataset.ctype === "line" ? "line" : "bar";
          persistViewState();
          if (state.rtData) renderRtChartByScope(scope);
        });
      });
    });

    // Modals close
    document.querySelectorAll(".close-modal").forEach((btn) => {
      btn.addEventListener("click", () => {
        btn.closest(".modal-backdrop").classList.remove("open");
      });
    });
    document.querySelectorAll(".modal-backdrop").forEach((bg) => {
      bg.addEventListener("click", (e) => {
        if (e.target === bg) bg.classList.remove("open");
      });
    });

    // Add ETF modal
    document.getElementById("btn-add-etf").addEventListener("click", () => {
      const form = document.getElementById("form-add-etf");
      form.market.value = state.market;
      document.getElementById("add-etf-msg").classList.add("hidden");
      document.getElementById("modal-add").classList.add("open");
    });

    document.getElementById("form-add-etf").addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.target;
      const msgEl = document.getElementById("add-etf-msg");
      const btn = document.getElementById("btn-submit-add");
      const token = ensureAdminToken(false);
      if (token === null) {
        msgEl.textContent = isEn() ? "Cancelled: admin token required to add ETFs" : "已取消：添加标的需要提供管理员口令";
        msgEl.classList.remove("hidden");
        return;
      }
      btn.disabled = true;
      btn.textContent = isEn() ? "Fetching history..." : "拉取历史数据中...";
      msgEl.classList.add("hidden");

      try {
        const payload = {
          market: form.market.value,
          code: form.code.value.trim(),
          name: form.name.value.trim(),
          category: form.category.value,
          exchange: form.exchange.value.trim(),
          cluster_id: form.cluster_id.value.trim(),
          cluster_name: form.cluster_name.value.trim(),
        };
        const headers = { "Content-Type": "application/json" };
        if (token) headers["X-Admin-Token"] = token;
        const res = await fetch("/api/v1/etf-flow/universe/add", {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (res.status === 401) {
          clearAdminToken();
          state.adminProtected = true;
          msgEl.textContent =
            data.detail || (isEn() ? "Invalid or missing admin token" : "管理员口令错误或未提供，请重新提交并输入正确口令");
          msgEl.classList.remove("hidden");
          return;
        }
        if (!res.ok) {
          msgEl.textContent = data.detail || (isEn() ? "Failed to add ETF" : "添加失败");
          msgEl.classList.remove("hidden");
        } else {
          document.getElementById("modal-add").classList.remove("open");
          form.reset();
          setGlobalMarket(payload.market);
        }
      } catch (err) {
        msgEl.textContent = (isEn() ? "Request error: " : "请求异常: ") + err.message;
        msgEl.classList.remove("hidden");
      } finally {
        btn.disabled = false;
        btn.textContent = isEn() ? "Add & Fetch History" : "添加并拉取历史数据";
      }
    });

    // Report viewer modal
    document.getElementById("btn-report").addEventListener("click", async () => {
      document.getElementById("modal-report").classList.add("open");
      document.getElementById("report-content").textContent = isEn() ? "Loading..." : "加载中...";
      const res = await fetch("/api/v1/etf-flow/report");
      const data = await res.json();
      document.getElementById("report-content").textContent = data.content || "";
    });

    // Sync post-market button (syncs both CN and US)
    document.getElementById("btn-sync").addEventListener("click", async () => {
      const token = ensureAdminToken(false);
      if (token === null) {
        showToast(isEn() ? "Cancelled: admin token required for manual sync" : "已取消：手动同步需要管理员口令", true);
        return;
      }
      const btn = document.getElementById("btn-sync");
      const icon = document.getElementById("sync-icon");
      const label = document.getElementById("sync-label");
      btn.disabled = true;
      icon.innerHTML = '<span class="spinner"></span>';
      label.textContent = isEn() ? "Syncing..." : "同步中...";
      try {
        const headers = { "Content-Type": "application/json" };
        if (token) headers["X-Admin-Token"] = token;
        const res = await fetch("/api/v1/etf-flow/sync", {
          method: "POST",
          headers,
          body: JSON.stringify({ market: "ALL", days: 25 }),
        });
        const data = await res.json();
        if (res.status === 401) {
          clearAdminToken();
          state.adminProtected = true;
          showToast(
            data.detail || (isEn() ? "Invalid or missing admin token" : "管理员口令错误或未提供，请重新点击并输入正确口令"),
            true
          );
          return;
        }
        if (!res.ok) {
          throw new Error(data.detail || `HTTP ${res.status}`);
        }
        await loadDashboard();
        const cnDate = data?.results?.CN?.latest_flow_date || "--";
        const usDate = data?.results?.US?.latest_flow_date || "--";
        showToast(
          isEn()
            ? `Sync complete! CN settled ${cnDate}, US settled ${usDate}`
            : `数据同步完成！A股份额结算至 ${cnDate}，美股资金流结算至 ${usDate}`
        );
      } catch (err) {
        showToast(`${isEn() ? "Sync failed: " : "同步失败："}${err.message}`, true);
      } finally {
        btn.disabled = false;
        icon.textContent = "↻";
        label.textContent = isEn() ? "Sync Data" : "同步数据";
      }
    });

    window.addEventListener("resize", resizeAllCharts);
  }

  let toastTimer = null;
  function showToast(msg, isError = false) {
    const el = document.getElementById("toast-banner");
    if (!el) return;
    el.textContent = msg;
    el.className = `fixed bottom-5 right-5 z-50 max-w-md px-4 py-3 rounded-lg bg-[#111822] text-xs shadow-2xl border ${
      isError ? "border-[#f23645]/60 text-[#fca5a5]" : "border-[#2dd4bf]/60 text-[#5eead4]"
    }`;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.add("hidden");
    }, 5500);
  }

  async function checkSyncStatusAndRefresh() {
    try {
      const res = await fetch("/api/v1/etf-flow/sync/status");
      if (!res.ok) return;
      const st = await res.json();
      const badge = document.getElementById("lbl-sync-status");
      if (st.running) {
        if (badge) badge.classList.remove("hidden");
        setTimeout(async () => {
          const r2 = await fetch("/api/v1/etf-flow/sync/status");
          const st2 = await r2.json();
          if (!st2.running) {
            if (badge) badge.classList.add("hidden");
            await loadDashboard();
            const cnDate = st2?.CN?.latest_flow_date || "--";
            const usDate = st2?.US?.latest_flow_date || "--";
            showToast(
              isEn()
                ? `Background update complete: CN ${cnDate}, US ${usDate}`
                : `后台已自动完成盘后更新：A股份额至 ${cnDate}，美股资金流至 ${usDate}`
            );
          } else {
            checkSyncStatusAndRefresh();
          }
        }, 3000);
      } else if (badge) {
        badge.classList.add("hidden");
      }
    } catch {
      // Ignore polling error
    }
  }

  function applyInitialUrlParams() {
    // 1. Restore tab-local view & filter state across manual page reloads
    try {
      const raw = sessionStorage.getItem("rooftop_view_state");
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved && typeof saved === "object") {
          if (saved.viewMode === "realtime" || saved.viewMode === "postmarket") {
            state.viewMode = saved.viewMode;
          }
          if (saved.market === "CN" || saved.market === "US") {
            state.market = saved.market;
          }
          if (["1d", "5d", "20d", "60d"].includes(saved.period)) {
            state.period = saved.period;
          }
          if (["core", "market_broad", "sector"].includes(saved.tsFlowMode)) {
            state.tsFlowMode = saved.tsFlowMode;
          }
          if (["group", "cluster", "etf"].includes(saved.pmSectorMode)) {
            state.pmSectorMode = saved.pmSectorMode;
          }
          if (["matrix", "scatter"].includes(saved.pmQMode)) {
            state.pmQMode = saved.pmQMode;
          }
          if (["industries", "concepts", "etfs"].includes(saved.rtTab)) {
            state.rtTab = saved.rtTab;
          }
          if (saved.rtIndEach === 10 || saved.rtIndEach === 20) state.rtIndEach = saved.rtIndEach;
          if (saved.rtConEach === 10 || saved.rtConEach === 20) state.rtConEach = saved.rtConEach;
          if (saved.rtEtfEach === 10 || saved.rtEtfEach === 20) state.rtEtfEach = saved.rtEtfEach;
          if (saved.rtIndChartType === "bar" || saved.rtIndChartType === "line") {
            state.rtIndChartType = saved.rtIndChartType;
          }
          if (saved.rtConChartType === "bar" || saved.rtConChartType === "line") {
            state.rtConChartType = saved.rtConChartType;
          }
          if (saved.rtEtfChartType === "bar" || saved.rtEtfChartType === "line") {
            state.rtEtfChartType = saved.rtEtfChartType;
          }
          if (saved.rtQDim === "industries" || saved.rtQDim === "concepts") {
            state.rtQDim = saved.rtQDim;
          }
          if (saved.rtQMode === "matrix" || saved.rtQMode === "scatter") {
            state.rtQMode = saved.rtQMode;
          }
        }
      }
    } catch {
      // Ignore storage parse errors
    }

    // 2. Explicit URL query params override restored session state
    const params = new URLSearchParams(window.location.search);
    const qMarket = (params.get("market") || "").toUpperCase();
    if (qMarket === "CN" || qMarket === "US") {
      state.market = qMarket;
    }

    const qPeriod = (params.get("period") || "").toLowerCase();
    if (["1d", "5d", "20d", "60d"].includes(qPeriod)) {
      state.period = qPeriod;
    }

    const qView = (params.get("view") || "").toLowerCase();
    if (qView === "realtime" || qView === "postmarket") {
      state.viewMode = qView;
    }

    syncControlsActiveState();

    if (state.viewMode === "realtime") {
      switchViewMode("realtime");
      return true;
    }
    persistViewState();
    syncUrlParams();
    return false;
  }

  wireEvents();
  if (I18N) {
    I18N.applyStaticTranslations(state.lang);
  }
  updateModeCardPills();
  loadHealthInfo();
  const openedRealtime = applyInitialUrlParams();
  if (!openedRealtime) {
    loadDashboard();
    preloadRealtimeBadge();
  }
  checkSyncStatusAndRefresh();
})();
