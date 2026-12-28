(() => {
  const EN_NAMES_BY_CODE = {
    // CN Benchmark Indices
    "000001": "SSE Composite",
    "000300": "CSI 300",
    "399006": "ChiNext Index",
    "000852": "CSI 1000",
    "000688": "STAR 50",
    // US Benchmark Indices
    "^GSPC": "S&P 500",
    "^IXIC": "Nasdaq Composite",
    "^DJI": "Dow Jones Ind.",
    "^RUT": "Russell 2000",

    // CN Broad ETFs
    "510300": "CSI 300 ETF (Huatai-PineBridge)",
    "510310": "CSI 300 ETF (E Fund)",
    "510330": "CSI 300 ETF (ChinaAMC)",
    "159919": "CSI 300 ETF (Harvest)",
    "515330": "CSI 300 ETF (Tianhong)",
    "510360": "CSI 300 ETF (GF)",
    "510050": "SSE 50 ETF (ChinaAMC)",
    "510100": "SSE 50 ETF (E Fund)",
    "563360": "CSI A500 ETF (Huatai-PineBridge)",
    "159352": "CSI A500 ETF (Southern)",
    "159338": "CSI A500 ETF (Guotai)",
    "159361": "CSI A500 ETF (E Fund)",
    "512050": "CSI A500 ETF (ChinaAMC)",
    "510500": "CSI 500 ETF (Southern)",
    "159922": "CSI 500 ETF (Harvest)",
    "512500": "CSI 500 ETF (ChinaAMC)",
    "510580": "CSI 500 ETF (E Fund)",
    "512100": "CSI 1000 ETF (Southern)",
    "560010": "CSI 1000 ETF (GF)",
    "159845": "CSI 1000 ETF (ChinaAMC)",
    "159629": "CSI 1000 ETF (Fullgoal)",
    "588000": "STAR 50 ETF (ChinaAMC)",
    "588080": "STAR 50 ETF (E Fund)",
    "588050": "STAR 50 ETF (ICBC CS)",
    "588060": "STAR 50 ETF (GF)",
    "588220": "STAR 100 ETF (Penghua)",
    "588030": "STAR 100 ETF (Bosera)",
    "159915": "ChiNext ETF (E Fund)",
    "159949": "ChiNext 50 ETF (HuaAn)",
    "159781": "STAR & ChiNext ETF (E Fund)",
    "563300": "CSI 2000 ETF (Huatai-PineBridge)",
    "159531": "CSI 2000 ETF (Southern)",
    "159901": "SZSE 100 ETF (E Fund)",
    "159593": "CSI A50 ETF (Ping An)",
    "563080": "CSI A50 ETF (E Fund)",

    // CN Sector / Theme / Macro ETFs
    "512480": "Semiconductor ETF (512480)",
    "588200": "STAR Chip ETF (588200)",
    "159819": "AI ETF (E Fund 159819)",
    "515880": "Telecom & Compute ETF (515880)",
    "159530": "Robotics ETF (E Fund 159530)",
    "512720": "Computer & IT ETF (512720)",
    "159869": "Media & Gaming ETF (159869)",
    "512880": "Securities ETF (512880)",
    "512000": "Brokerage ETF (512000)",
    "512800": "Banks ETF (512800)",
    "159851": "FinTech ETF (Hwabao 159851)",
    "512200": "Real Estate ETF (512200)",
    "512890": "Dividend Low-Vol ETF (512890)",
    "159611": "Electric Power ETF (159611)",
    "512400": "Non-Ferrous Metals ETF (512400)",
    "515220": "Coal Energy ETF (515220)",
    "159870": "Chemicals ETF (159870)",
    "515790": "Solar PV ETF (515790)",
    "159755": "EV Battery ETF (GF 159755)",
    "512660": "Defense & Aerospace ETF (512660)",
    "516110": "Automobiles ETF (516110)",
    "512010": "Pharma ETF (512010)",
    "512170": "Medical Devices ETF (512170)",
    "512690": "Liquor & Spirits ETF (512690)",
    "159928": "Consumer Staples ETF (159928)",
    "513130": "Hang Seng Tech ETF (513130)",
    "518880": "Gold ETF (518880)",

    // US Broad / Macro / Sector / Theme ETFs
    SPY: "SPDR S&P 500 ETF (SPY)",
    VOO: "Vanguard S&P 500 ETF (VOO)",
    IVV: "iShares Core S&P 500 ETF (IVV)",
    QQQ: "Invesco QQQ Trust (QQQ)",
    QQQM: "Invesco Nasdaq 100 Mini (QQQM)",
    IWM: "iShares Russell 2000 ETF (IWM)",
    DIA: "SPDR Dow Jones Ind. ETF (DIA)",
    TLT: "iShares 20+ Year Treasury (TLT)",
    GLD: "SPDR Gold Shares (GLD)",
    XLK: "Technology Select Sector (XLK)",
    XLF: "Financial Select Sector (XLF)",
    XLV: "Health Care Select Sector (XLV)",
    XLE: "Energy Select Sector (XLE)",
    XLY: "Consumer Discretionary (XLY)",
    XLP: "Consumer Staples (XLP)",
    XLI: "Industrial Select Sector (XLI)",
    XLU: "Utilities Select Sector (XLU)",
    XLB: "Materials Select Sector (XLB)",
    XLRE: "Real Estate Select Sector (XLRE)",
    XLC: "Communication Services (XLC)",
    SMH: "VanEck Semiconductor (SMH)",
    SOXX: "iShares Semiconductor (SOXX)",
    IGV: "iShares Expanded Tech Software (IGV)",
    XBI: "SPDR S&P Biotech (XBI)",
    ARKK: "ARK Innovation ETF (ARKK)",
    // Additional US Realtime ETFs
    KRE: "SPDR S&P Regional Banking (KRE)",
    ITB: "iShares U.S. Home Construction (ITB)",
    ITA: "iShares U.S. Aerospace & Defense (ITA)",
    XOP: "SPDR S&P Oil & Gas Exploration (XOP)",
    XRT: "SPDR S&P Retail (XRT)",
    XME: "SPDR S&P Metals & Mining (XME)",
    XHB: "SPDR S&P Homebuilders (XHB)",
    IYT: "iShares U.S. Transportation (IYT)",
    KIE: "SPDR S&P Insurance (KIE)",
    BOTZ: "Global X Robotics & AI (BOTZ)",
    CIBR: "First Trust Cybersecurity (CIBR)",
    SKYY: "First Trust Cloud Computing (SKYY)",
    IBIT: "iShares Bitcoin Trust (IBIT)",
    URA: "Global X Uranium & Nuclear (URA)",
    TAN: "Invesco Solar (TAN)",
    LIT: "Global X Lithium & Battery (LIT)",
    GDX: "VanEck Gold Miners (GDX)",
    KWEB: "KraneShares China Internet (KWEB)",
    JETS: "U.S. Global Jets (JETS)",
    FINX: "Global X FinTech (FINX)",
    AIQ: "Global X AI & Technology (AIQ)",
    PAVE: "Global X U.S. Infrastructure (PAVE)",
    ICLN: "iShares Global Clean Energy (ICLN)",
    BLOK: "Amplify Transformational Data (BLOK)",
  };

  const EN_NAMES_BY_LABEL = {
    // Clusters (Broad & Sector & Macro)
    "沪深300簇": "CSI 300 Cluster",
    "上证50簇": "SSE 50 Cluster",
    "中证A500簇": "CSI A500 Cluster",
    "中证500簇": "CSI 500 Cluster",
    "中证1000簇": "CSI 1000 Cluster",
    "双创成长簇": "STAR & ChiNext Cluster",
    "中证2000微盘簇": "CSI 2000 Micro-Cap",
    "深证100与A50簇": "SZSE 100 & A50",
    "科技与TMT成长": "Tech & TMT Growth",
    "大金融与地产": "Financials & Real Estate",
    "红利与周期资源": "Dividend & Cyclicals",
    "高端制造与军工": "Mfg & Defense",
    "消费与医药": "Consumer & Pharma",
    "跨境与避险锚": "Cross-Border & Safe Haven",
    "标普500簇": "S&P 500 Core Cluster",
    "纳指100簇": "Nasdaq 100 Cluster",
    "中小盘与道指簇": "Small-Cap & Dow",
    "美股宏观流动性锚": "US Macro & Safe Haven",
    "科技与通信TMT": "Tech & Comm Services",
    "金融与地产": "Financials & Real Estate",
    "医疗消费与防御": "Healthcare, Staples & Def.",
    "能源工业与材料": "Energy, Ind. & Materials",
    "高弹性科技题材": "High-Beta Tech Themes",
    "自定义关注": "Custom Watchlist",

    // CN Sector Groups (post-market)
    "半导体芯片": "Semiconductors",
    "人工智能": "Artificial Intelligence",
    "通信算力": "Telecom & AI Compute",
    "人形机器人": "Humanoid Robotics",
    "计算机信创": "Software & IT Innovation",
    "传媒游戏": "Media & Gaming",
    "证券券商": "Brokers & Securities",
    "银行": "Banking",
    "金融科技": "FinTech",
    "房地产": "Real Estate",
    "红利低波": "Dividend Low-Vol",
    "电力公用": "Utilities & Power",
    "有色金属": "Non-Ferrous Metals",
    "煤炭能源": "Coal & Energy",
    "基础化工": "Basic Chemicals",
    "光伏产业": "Solar PV",
    "锂电储能": "EV Battery & Storage",
    "国防军工": "Defense & Aerospace",
    "汽车整车": "Automobiles",
    "医药生物": "Biopharma",
    "医疗器械": "Medical Devices",
    "食品白酒": "Food & Spirits",
    "大众消费": "Consumer Staples",

    // US Sector Groups (post-market)
    "信息技术(XLK)": "Information Tech (XLK)",
    "金融服务(XLF)": "Financials (XLF)",
    "医疗健康(XLV)": "Health Care (XLV)",
    "传统能源(XLE)": "Energy (XLE)",
    "可选消费(XLY)": "Consumer Disc. (XLY)",
    "必选消费(XLP)": "Consumer Staples (XLP)",
    "工业制造(XLI)": "Industrials (XLI)",
    "公用电力(XLU)": "Utilities (XLU)",
    "基础材料(XLB)": "Materials (XLB)",
    "房地产(XLRE)": "Real Estate (XLRE)",
    "通信传媒(XLC)": "Comm. Services (XLC)",
    "半导体芯片(SMH/SOXX)": "Semiconductors (SMH/SOXX)",
    "北美软件SaaS(IGV)": "Enterprise SaaS (IGV)",
    "生物科技(XBI)": "Biotechnology (XBI)",
    "前沿创新(ARKK)": "Disruptive Innovation (ARKK)",

    // US Realtime 20 Sectors & 20 Themes
    "信息技术 (XLK)": "Information Tech (XLK)",
    "金融服务 (XLF)": "Financials (XLF)",
    "医疗保健 (XLV)": "Health Care (XLV)",
    "能源化工 (XLE)": "Energy & Chemicals (XLE)",
    "可选消费 (XLY)": "Consumer Disc. (XLY)",
    "必选消费 (XLP)": "Consumer Staples (XLP)",
    "工业制造 (XLI)": "Industrials (XLI)",
    "公用事业与电力 (XLU)": "Utilities & Power (XLU)",
    "通信与流媒体 (XLC)": "Comm. & Streaming (XLC)",
    "基础材料 (XLB)": "Basic Materials (XLB)",
    "房地产信托 (XLRE)": "REITs (XLRE)",
    "区域性银行 (KRE)": "Regional Banks (KRE)",
    "房屋建筑与家居 (ITB)": "Home Construction (ITB)",
    "航空航天与国防 (ITA)": "Aerospace & Defense (ITA)",
    "油气勘探与开采 (XOP)": "Oil & Gas E&P (XOP)",
    "商业零售连锁 (XRT)": "Retail Chains (XRT)",
    "金属与采矿 (XME)": "Metals & Mining (XME)",
    "建筑与家居零售 (XHB)": "Homebuilders (XHB)",
    "交通运输与物流 (IYT)": "Transportation (IYT)",
    "保险行业 (KIE)": "Insurance (KIE)",
    "AI算力与芯片 (SMH)": "AI Compute & Chips (SMH)",
    "费城半导体硬件 (SOXX)": "PHLX Semiconductor (SOXX)",
    "企业软件与SaaS (IGV)": "Enterprise SaaS (IGV)",
    "机器人与具身智能 (BOTZ)": "Robotics & AI (BOTZ)",
    "网络安全概念 (CIBR)": "Cybersecurity (CIBR)",
    "云计算与数据中心 (SKYY)": "Cloud Computing (SKYY)",
    "颠覆式创新高Beta (ARKK)": "Disruptive Innovation (ARKK)",
    "生物科技与基因编辑 (XBI)": "Biotech & Genomics (XBI)",
    "比特币与加密生态 (IBIT)": "Bitcoin & Crypto (IBIT)",
    "核电与AI能源基建 (URA)": "Nuclear & Uranium (URA)",
    "光伏与清洁能源 (TAN)": "Solar Energy (TAN)",
    "锂电池与智能电车 (LIT)": "Lithium & EV Battery (LIT)",
    "黄金矿业与贵金属 (GDX)": "Gold Miners (GDX)",
    "中概互联网科技 (KWEB)": "China Internet (KWEB)",
    "全球航空与旅游 (JETS)": "Airlines & Travel (JETS)",
    "金融科技与数字支付 (FINX)": "FinTech & Payments (FINX)",
    "生成式AI与大数据 (AIQ)": "GenAI & Big Data (AIQ)",
    "美国基建与电网升级 (PAVE)": "US Infrastructure (PAVE)",
    "全球清洁能源 (ICLN)": "Global Clean Energy (ICLN)",
    "区块链与数字资产 (BLOK)": "Blockchain Equity (BLOK)",
  };

  const QUADRANT_EN = {
    "主线共振": "Momentum Leaders",
    "逢高兑现": "Profit Taking",
    "逆势抄底": "Dip Buying",
    "资金撤离": "Capital Exit",
  };

  const STANCE_EN = {
    "逆势护盘 / 逢低吸筹": "Counter-Trend Accumulation",
    "逢低配置 / 逆势吸筹": "Dip Allocation / Contrarian Inflow",
    "增量共振 / 机构加仓": "Momentum Inflow / Accumulation",
    "逢高兑现 / 压制降温": "Profit Taking / Distribution",
    "逢高兑现 / 获利了结": "Profit Taking / Distribution",
    "存量流出 / 弱势观望": "Outflow / Risk-Off",
    "温和净流入 / 震荡承接": "Mild Net Inflow / Consolidation",
    "小幅净流出 / 存量博弈": "Slight Outflow / Rangebound",
  };

  const WEEKDAY_EN = {
    "周日": "Sun",
    "周一": "Mon",
    "周二": "Tue",
    "周三": "Wed",
    "周四": "Thu",
    "周五": "Fri",
    "周六": "Sat",
  };

  const PERIOD_EN = {
    "1d": "1D",
    "5d": "5D",
    "20d": "20D",
    "60d": "60D",
  };

  const DICT = {
    zh: {
      page_title: "天台ETF资金流 (Rooftop ETF Flow) — A股与美股ETF真实份额申赎 · 行业题材实时资金流向看板",
      brand_h1: "天台ETF资金流",
      scheme_title: "切换全局涨跌与资金流向配色（A股/美股统一）",
      scheme_red_up: "红涨绿跌",
      scheme_green_up: "绿涨红跌",
      btn_report: "复盘报告",
      btn_add_etf: "+ 新增标的",
      btn_sync: "同步数据",
      btn_syncing: "同步中...",
      ad_top_aria: "赞助广告",
      ad_top_support: "广告支持 · 维持免费数据服务",
      ad_bottom_aria: "赞助推荐",
      ad_bottom_rel: "相关推荐",
      hero_pm_title: "盘后官方份额流向（日 / 周 / 月 / 季）",
      hero_pm_sub: "上交所 / 深交所 / ETFdb 一级市场真实申赎口径 · 追踪核心宽基点位锚、宽基簇配置与中线轮动",
      nt_section_title: "国家队核心池长周期筹码与持有金额（2023.10 至今）",
      nt_section_sub: "9 只国家队核心宽基池整体视图 · 估算 2023 年底汇金入场以来的持有金额、累计买卖流与高低点锚（查看单只 ETF 请直接点击下方明细行）",
      cat_nt_core: "★ 汪汪队 (9)",
      drange_sync: "跟随顶部",
      modal_mode_flow: "净流入与收盘价",
      modal_mode_shares: "复权份额与规模",
      modal_kpi_price: "收盘价 / 区间涨跌",
      modal_kpi_flow: "区间累计净流入(亿)",
      modal_kpi_shares: "复权份额变动(亿份)",
      modal_kpi_aum: "期末规模 / 估算新增市值",
      nt_scope_lbl: "观察对象：",
      nt_scope_all: "国家队核心池整体（9只合计）",
      nt_range_all: "2023.10至今",
      nt_range_2y: "近2年",
      nt_range_1y: "近1年",
      nt_range_6m: "近半年",
      nt_mode_value: "持有金额与买卖流",
      nt_mode_shares: "持有份额变化",
      nt_kpi_mv_title: "估算国家队持有金额（当前市值）",
      nt_kpi_buy_title: "区间累计净买入（总买 − 总卖）",
      nt_kpi_sh_title: "持有份额变化（拆并复权）",
      nt_kpi_anchor_title: "买入 / 卖出点位锚（沪深300）",
      nt_chart_title: "国家队长周期筹码走势（支持底部滑块自由选区）",
      nt_chart_sub: "左轴展示估算持有市值/累计净买入或复权总份额；右轴对照沪深300点位与汇金关键公告节点",
      nt_table_title: "国家队核心池（9只 ETF）所选区间拆解对照",
      nt_table_sub: "点击任意一行可切换至该单只 ETF 长周期走势，再次点击「核心池整体」返回合计视角",
      nt_btn_back_pool: "返回核心池整体",
      nt_th_etf: "ETF 标的",
      nt_th_start_sh: "期初份额(亿份)",
      nt_th_end_sh: "期末份额(亿份)",
      nt_th_chg_sh: "区间净增份额",
      nt_th_net_buy: "区间净买入(亿)",
      nt_th_est_mv: "估算新增市值(亿)",
      nt_th_aum: "期末总规模(亿)",
      nt_th_anchor: "买入点位锚",
      nt_note_html: '<strong class="text-[#cbd5e1]">估算口径说明：</strong>以 2023-10-20（汇金首次公告增持 ETF 前一交易日）作为基期零点，按每只核心 ETF 的 <code class="text-[#cbd5e1]">max(0, 期末复权份额 − 起算基期份额) × 期末单位净值</code> 加总估算国家队增量持有金额（市值），未含 2023-10 前的存量底仓，且包含同期少量跟随申购资金；已自动对 510310、510100 等历史份额合并做复权校准，避免出现虚假资金跳变。',
      hero_rt_title: "⚡ 实时资金流向（行业 · 题材 · ETF）",
      hero_rt_sub: "全市场分行业、分概念题材主力资金净流入 + 场内 ETF 盘中主动买卖流向（休市时段自动标注所属交易日）",
      pill_active_view: "● 当前视图",
      pill_click_switch: "点击切换",
      pill_pm_default: "官方份额结算",
      pill_rt_default: "点击查看实时/收盘流",
      market_cn: "A股市场 (CN)",
      market_us: "美股市场 (US)",
      period_1d: "按日 1D",
      period_5d: "按周 5D",
      period_20d: "按月 20D",
      period_60d: "按季 60D",
      lbl_bg_syncing: "● 后台自动同步中...",
      lbl_flow_window: "资金流统计窗口：",
      lbl_price_date: "最新行情日期：",
      kpi_sector_title: "全市场各板块 ETF 净流向",
      kpi_style_title: "大小盘风格剪刀差",
      kpi_style_sub_right: "大盘 vs 中小成长",
      pm_insights_title: "大盘点位 × 资金流向智能复盘总结",
      pm_insights_sub: "结合汪汪队宽基、市场化宽基与全市场板块份额变动由规则引擎自动提炼",
      ts_mode_core: "汪汪队",
      ts_mode_broad: "市场宽基",
      ts_mode_sector: "各板块合计",
      chart_sectors_title: "全市场各板块资金净流向排行",
      pm_smode_group: "细分板块",
      pm_smode_cluster: "五大赛道",
      pm_smode_etf: "单只ETF",
      chart_quadrant_title: "各板块涨跌幅 × 资金净流向 四象限轮动矩阵",
      chart_quadrant_sub: "清晰区分主线共振、逆势抄底、逢高兑现与资金撤离四大资金行为",
      qmode_matrix: "矩阵视图",
      qmode_scatter: "散点图",
      table_detail_title: "监控标的明细（点击行查看历史份额与资金流趋势）",
      cat_all: "全部",
      cat_broad: "宽基",
      cat_sector_theme: "行业题材",
      cat_macro: "宏观锚",
      search_pm_ph: "搜索代码 / 名称 / 簇...",
      th_code: "代码",
      th_name: "名称 / 所属簇",
      th_category: "分类",
      th_close: "最新价",
      th_period_chg: "区间涨跌",
      th_net_flow: "区间净流入",
      th_flow_aum: "占规模比",
      th_aum: "最新规模",
      th_quadrant: "行为象限",
      rt_auto_title: "开启后每30秒自动拉取实时资金流",
      rt_refresh_now: "立即刷新实时流",
      rt_source_lbl: "数据源：",
      rt_time_lbl: "行情时间：",
      rt_kpi_ind_top: "分行业实时吸金榜首",
      rt_kpi_con_top: "分题材实时吸金榜首",
      rt_kpi_broad_active: "监控池宽基盘中主动流向",
      rt_kpi_breadth_title: "行业 / 题材资金情绪广度",
      rt_kpi_breadth_sub: "净流入板块占比",
      rt_kpi_breadth_desc: "正净流入板块数 / 总覆盖板块数",
      rt_insights_title: "盘中实时资金流向洞察（分行业 · 分题材 · 场内ETF）",
      rt_insights_sub: "即时捕捉日内主力资金偏好与脉冲异动",
      rt_ind_rank_title: "【分行业】资金流向",
      rt_ind_rank_sub: "展示净流入与净流出排名前列的行业板块，支持切换各10/各20及折线走势",
      rt_con_rank_title: "【分题材 / 概念】资金流向",
      rt_con_rank_sub: "已自动过滤通道/成分标签，支持切换各10/各20及盘中分时走势",
      chart_bar: "柱状图",
      chart_line: "折线图",
      each_10: "各10",
      each_20: "各20",
      rt_intraday_sub: "追踪盘中分时累计资金走向：核心首尾前3高亮，其余淡色包络（悬浮/点击下方完整列表高亮或筛选）",
      rt_intraday_loading: "加载当日分时走势中...",
      rt_intraday_empty: "暂无当日分时资金走势数据",
      qdim_industries: "分行业",
      qdim_concepts: "分题材",
      rt_etf_rank_title: "监控池 ETF 盘中主动资金流",
      rt_table_title: "资金流向全表",
      rt_tab_industries: "分行业实时资金流",
      rt_tab_concepts: "分题材实时资金流",
      rt_tab_etfs: "监控池 ETF 盘中流向",
      search_rt_ph: "搜索板块 / 题材 / 领涨股...",
      faq_badge: "口径百科 & FAQ",
      faq_summary: "ETF 资金流向核心口径与常见问题说明",
      faq_expand: "点击展开查看计算原理与覆盖清单",
      faq_q1_t: "1. 盘后 ETF 官方份额净流入如何计算？",
      faq_q1_b: "A 股直接采集上交所与深交所每日披露的官方基金份额，按“当日份额变更 × 单位净值”测算真实一级市场净申赎（亿元）；美股采用 ETFdb 披露的一级市场 Creation/Redemption 净申赎额（百万美元），避免二级市场大单对倒导致的失真。",
      faq_q2_t: "2. 盘后份额流向与盘中实时流向有何区别？",
      faq_q2_b: "盘后官方份额适合复盘 1D/5D/20D/60D 中长期机构配置偏好与核心宽基买入点位锚；盘中实时流覆盖 A 股 90 大行业、350+ 概念题材及美股 20 大行业/题材日内资金流（MFM），用于实时捕捉盘中热点共振与轮动。",
      faq_q3_t: "3. 覆盖哪些核心宽基簇与行业题材标的？",
      faq_q3_b: "A 股覆盖沪深300簇、上证50簇、中证500/1000簇、中证A500簇、双创成长簇及半导体、AI、券商、红利、医药、黄金等主题 ETF；美股覆盖 SPY/VOO/IVV、QQQ/QQQM、IWM/DIA、TLT/GLD 与 SPDR 行业及 SMH/IGV/URA 等热门主题。",
      faq_q4_t: "4. 数据更新频率与直达链接参数说明",
      faq_q4_b_html: '盘后份额于交易日北京时间 08:45、09:15、17:30、21:00 自动增量同步，覆盖美股隔夜与深交所披露时间差；盘中实时流支持 30 秒刷新。支持 URL 参数直达，例如 <code class="text-[#cbd5e1]">?market=US&amp;period=20d</code> 或 <code class="text-[#cbd5e1]">?view=realtime&amp;market=CN</code>。',
      disc_badge: "免责声明与口径说明",
      disc_sub: "本页数据与规则解读仅供研究参考，不构成任何投资建议",
      disc_1_html: '<strong class="text-[#cbd5e1]">关于“汪汪队”代理口径（仅 A 股视图）：</strong>页面中“汪汪队宽基（沪深300/上证50）”（仅用于 A 股视图）系沿用 A 股民间戏称，仅参考历史基金定期报告持仓特征及市场通行观察逻辑构建的宽基代理池。日频公开份额变动无法穿透识别具体买方身份（汇金、险资、公募、外资、量化及个人投资者均混同统计），<strong class="text-[#cbd5e1]">不代表任何官方机构操作或市场事实确认</strong>。',
      disc_2_html: '<strong class="text-[#cbd5e1]">关于数据估算误差：</strong>盘后资金净流向按“交易所公开份额变动 × 单位净值”测算，盘中实时资金流按量价及内外盘模型估算，受数据延迟、分红折算及采样池覆盖范围限制，与实际申赎资金可能存在偏差。',
      disc_3_html: '<strong class="text-[#cbd5e1]">非投资建议：</strong>本站所有图表、点位锚及自动复盘文字均由确定性量化规则程序生成，不构成任何证券买卖建议或收益承诺，请独立判断并自行承担交易风险。',
      footer_text: "Rooftop ETF Flow（天台ETF资金流）v1.8.0 · 盘后份额：上交所/深交所/美股发行方与ETFdb · 实时流：公开行情接口 + 量价模型估算 · 每日 08:40/17:30/21:00 自动增量更新",
      btn_close: "关闭",
      btn_cancel: "取消",
      modal_add_title: "新增监控 ETF 标的",
      lbl_market: "市场",
      opt_cn: "A股 (CN)",
      opt_us: "美股 (US)",
      lbl_code: "交易代码 (如 512050 / XLK)",
      ph_code: "例如 512890",
      lbl_etf_name: "标的名称",
      ph_etf_name: "例如 红利低波ETF",
      lbl_cat: "大类归属",
      opt_broad: "宽基 (broad)",
      opt_sector: "行业 (sector)",
      opt_theme: "题材 (theme)",
      opt_macro: "宏观锚 (macro)",
      lbl_exchange: "交易所 (可留空自动识别)",
      lbl_cluster_id: "所属簇 ID",
      lbl_cluster_name: "所属簇名称",
      btn_submit_add: "添加并拉取历史数据",
      modal_report_title: "Rooftop ETF Flow 自动复盘分析报告",
      modal_report_sub: "同时归档于项目目录 docs/reports/latest_analysis_report.md",
      btn_download_md: "下载 Markdown",
    },
    en: {
      page_title: "Rooftop ETF Flow — US & China A-Share ETF Primary-Market Flows & Intraday Sector Rotation",
      brand_h1: "Rooftop ETF Flow",
      scheme_title: "Switch global up/down & flow color convention (CN & US unified)",
      scheme_red_up: "Red Up",
      scheme_green_up: "Green Up",
      btn_report: "Report",
      btn_add_etf: "+ Add ETF",
      btn_sync: "Sync Data",
      btn_syncing: "Syncing...",
      ad_top_aria: "Sponsored Banner",
      ad_top_support: "Sponsored · Keeps market flow data free",
      ad_bottom_aria: "Sponsored Recommendations",
      ad_bottom_rel: "Recommended",
      hero_pm_title: "Post-Market Official Shares Flow (1D / 5D / 20D / 60D)",
      hero_pm_sub: "ETFdb / SSE / SZSE primary-market creations & redemptions · Medium-term anchors & sector rotation",
      nt_section_title: "National Team Core Pool Long-Horizon Holdings (Since Oct 2023)",
      nt_section_sub: "Aggregate view of all 9 core ETFs · Estimated holding value, buy/sell flows & index anchors (click any row below for single-ETF chart)",
      cat_nt_core: "★ Core Pool (9)",
      drange_sync: "Sync Top",
      modal_mode_flow: "Net Flow & Price",
      modal_mode_shares: "Adj. Shares & AUM",
      modal_kpi_price: "Close / Period Return",
      modal_kpi_flow: "Window Net Flow (¥100M)",
      modal_kpi_shares: "Adj. Shares Change (100M)",
      modal_kpi_aum: "End AUM / Est. Added Value",
      nt_scope_lbl: "Target:",
      nt_scope_all: "National Team Core Pool (9 ETFs Total)",
      nt_range_all: "Since Oct 2023",
      nt_range_2y: "2Y",
      nt_range_1y: "1Y",
      nt_range_6m: "6M",
      nt_mode_value: "Est. Holding Value & Flow",
      nt_mode_shares: "Share Units Held",
      nt_kpi_mv_title: "Est. National Team Holding Value",
      nt_kpi_buy_title: "Window Cumulative Net Buy (Buy − Sell)",
      nt_kpi_sh_title: "Adjusted Shares Change (100M Units)",
      nt_kpi_anchor_title: "Weighted Buy / Sell CSI 300 Anchor",
      nt_chart_title: "Long-Horizon National Team Accumulation (Drag Slider for Custom Range)",
      nt_chart_sub: "Left axis: estimated holding value / cumulative net buy or split-adjusted shares; Right axis: CSI 300 with key Huijin milestones",
      nt_table_title: "Core Pool (9 ETFs) Breakdown in Selected Window",
      nt_table_sub: "Click any ETF row to inspect its multi-year holding curve; click 'Back to Pool Total' to aggregate all 9 ETFs",
      nt_btn_back_pool: "Back to Pool Total",
      nt_th_etf: "ETF",
      nt_th_start_sh: "Start Shares (100M)",
      nt_th_end_sh: "End Shares (100M)",
      nt_th_chg_sh: "Net Added Shares",
      nt_th_net_buy: "Window Net Buy (¥100M)",
      nt_th_est_mv: "Est. Added Value (¥100M)",
      nt_th_aum: "End AUM (¥100M)",
      nt_th_anchor: "Buy Anchor",
      nt_note_html: '<strong class="text-[#cbd5e1]">Methodology:</strong> Using 2023-10-20 (the trading day prior to Central Huijin\'s ETF buying announcement) as the baseline, estimated incremental holding value sums <code class="text-[#cbd5e1]">max(0, end_adj_shares − base_adj_shares) × end_NAV</code> across core ETFs. Pre-Oct-2023 legacy holdings are excluded, and concurrent non-state flows cannot be separated from exchange totals. Historical share consolidations (e.g., 510310, 510100) are automatically split-adjusted.',
      hero_rt_title: "⚡ Live Intraday Money Flow (Sectors · Themes · ETFs)",
      hero_rt_sub: "Market-wide sector & theme net inflows + intraday active ETF buying pressure (auto-labels closed sessions)",
      pill_active_view: "● Active View",
      pill_click_switch: "Switch View",
      pill_pm_default: "Official Share Settlement",
      pill_rt_default: "View Live / Close Flow",
      market_cn: "China A-Shares (CN)",
      market_us: "US Market (US)",
      period_1d: "1D",
      period_5d: "5D",
      period_20d: "20D",
      period_60d: "60D",
      lbl_bg_syncing: "● Background sync running...",
      lbl_flow_window: "Flow Window: ",
      lbl_price_date: "Latest Price Date: ",
      kpi_sector_title: "Total Sector & Theme ETF Net Flow",
      kpi_style_title: "Large-Cap vs Small/Growth Spread",
      kpi_style_sub_right: "Large vs Small/Growth",
      pm_insights_title: "Index Level × Capital Flow Analytical Summary",
      pm_insights_sub: "Deterministic quantitative digest combining core broad-index clusters and sector share changes",
      ts_mode_core: "Core Pool",
      ts_mode_broad: "Market Broad",
      ts_mode_sector: "All Sectors",
      chart_sectors_title: "Sector & Theme ETF Net Flow Rankings",
      pm_smode_group: "Sub-Sectors",
      pm_smode_cluster: "5 Mega Tracks",
      pm_smode_etf: "Single ETFs",
      chart_quadrant_title: "Price Return × Net Flow 4-Quadrant Rotation Matrix",
      chart_quadrant_sub: "Separates Momentum Leaders, Dip Buying, Profit Taking, and Capital Exit at a glance",
      qmode_matrix: "Matrix",
      qmode_scatter: "Scatter",
      table_detail_title: "Monitored ETF Breakdown (Click any row for historical share & flow trend)",
      cat_all: "All",
      cat_broad: "Broad",
      cat_sector_theme: "Sector & Theme",
      cat_macro: "Macro",
      search_pm_ph: "Search ticker / name / cluster...",
      th_code: "Ticker",
      th_name: "Name / Cluster",
      th_category: "Type",
      th_close: "Last Price",
      th_period_chg: "Period Chg",
      th_net_flow: "Net Flow",
      th_flow_aum: "% of AUM",
      th_aum: "Latest AUM",
      th_quadrant: "Quadrant",
      rt_auto_title: "Auto-refresh intraday money flow every 30 seconds",
      rt_refresh_now: "Refresh Live Flow",
      rt_source_lbl: "Source: ",
      rt_time_lbl: "Quote Time: ",
      rt_kpi_ind_top: "Top Inflow Sector (Live)",
      rt_kpi_con_top: "Top Inflow Theme (Live)",
      rt_kpi_broad_active: "Broad ETF Active Intraday Flow",
      rt_kpi_breadth_title: "Sector / Theme Flow Breadth",
      rt_kpi_breadth_sub: "% Positive Net Inflow",
      rt_kpi_breadth_desc: "Positive inflow groups / Total tracked",
      rt_insights_title: "Intraday Live Flow Insights (Sectors · Themes · ETFs)",
      rt_insights_sub: "Captures real-time institutional impulse and intraday thematic rotation",
      rt_ind_rank_title: "[Sectors] Intraday Money Flow",
      rt_ind_rank_sub: "Top inflow & outflow sectors — switch Top/Btm 10 or 20 and Bar/Line view",
      rt_con_rank_title: "[Themes / Concepts] Intraday Money Flow",
      rt_con_rank_sub: "Auto-filters noise tags — switch Top/Btm 10 or 20 and Bar/Line view",
      chart_bar: "Bar",
      chart_line: "Line",
      each_10: "±10",
      each_20: "±20",
      rt_intraday_sub: "Intraday cumulative flow curves: Top/Btm 3 highlighted, rest as subtle trails (hover/click full legend list below)",
      rt_intraday_loading: "Loading intraday flow trend...",
      rt_intraday_empty: "No intraday flow trend data available",
      qdim_industries: "Sectors",
      qdim_concepts: "Themes",
      rt_etf_rank_title: "Watchlist ETF Active Intraday Flow",
      rt_table_title: "Full Intraday Money Flow Table",
      rt_tab_industries: "Sectors Live Flow",
      rt_tab_concepts: "Themes Live Flow",
      rt_tab_etfs: "Watchlist ETF Intraday",
      search_rt_ph: "Search sector / theme / leader...",
      faq_badge: "Methodology & FAQ",
      faq_summary: "ETF Flow Methodology & Frequently Asked Questions",
      faq_expand: "Click to expand calculation details & coverage",
      faq_q1_t: "1. How are post-market official ETF net inflows calculated?",
      faq_q1_b: "For US ETFs, we ingest primary-market Creation/Redemption net flows ($M) reported via ETFdb alongside Yahoo Finance daily closes. For China A-Shares, we collect daily official fund shares published by SSE & SZSE and compute primary-market net creations (CNY 100M) as daily share change × NAV, eliminating secondary-market wash-trade noise.",
      faq_q2_t: "2. Post-market share flows vs. intraday live money flow?",
      faq_q2_b: "Post-market official flows reflect true primary-market institutional allocations across 1D/5D/20D/60D windows and weighted index anchors. Intraday live flows model active buying pressure (MFM & order imbalance) across 20 US sectors, 20 US themes, 90 China industries, and 350+ concepts for intraday rotation.",
      faq_q3_t: "3. Which core broad clusters, sectors, and themes are covered?",
      faq_q3_b: "US coverage tracks S&P 500 (SPY/VOO/IVV), Nasdaq 100 (QQQ/QQQM), Russell 2000 & Dow (IWM/DIA), TLT/GLD macro anchors, all 11 SPDR sectors, and high-beta themes (SMH, SOXX, IGV, BOTZ, URA, IBIT, KWEB). China A-Share coverage spans CSI 300, SSE 50, CSI A500, CSI 500/1000, STAR/ChiNext, and major thematic ETFs.",
      faq_q4_t: "4. Update cadence and shareable URL parameters",
      faq_q4_b_html: 'Post-market primary-market snapshots sync automatically each trading day after US overnight settlement and SSE/SZSE share disclosures; intraday live endpoints support 30s auto-refresh with edge caching. Direct links support query parameters such as <code class="text-[#cbd5e1]">?market=US&amp;period=20d</code> or <code class="text-[#cbd5e1]">?view=realtime&amp;market=CN</code>.',
      disc_badge: "Methodology & Disclaimer",
      disc_sub: "Data and automated rules are for research purposes only and do not constitute investment advice",
      disc_1_html: '<strong class="text-[#cbd5e1]">Core Broad Proxy Pool (CN view only / US S&amp;P Core):</strong> China A-Share CSI 300 / SSE 50 core grouping follows common market convention as an analytical proxy pool (applied to the CN view only). Daily aggregate share disclosures cannot identify specific buyers (sovereign funds, insurers, mutual funds, foreign capital, or retail) and <strong class="text-[#cbd5e1]">do not represent any official institutional positioning claim</strong>.',
      disc_2_html: '<strong class="text-[#cbd5e1]">Estimation Variance:</strong> Post-market net flow equals daily official share change × NAV (or ETFdb primary flow), while intraday flow is estimated from volume-price / MFM models and may diverge slightly from actual settlement flows due to dividends or reporting lags.',
      disc_3_html: '<strong class="text-[#cbd5e1]">Not Financial Advice:</strong> All charts, weighted index anchors, and automated commentary on this site are generated by deterministic quantitative rules and do not constitute buy/sell recommendations.',
      footer_text: "Rooftop ETF Flow v1.8.0 · Post-Market: US Issuers & ETFdb / SSE / SZSE · Live Intraday: Public Quote APIs + Model Estimates · Auto-Synced Daily",
      btn_close: "Close",
      btn_cancel: "Cancel",
      modal_add_title: "Add ETF to Watchlist",
      lbl_market: "Market",
      opt_cn: "China A-Share (CN)",
      opt_us: "US Market (US)",
      lbl_code: "Ticker Symbol (e.g. 512050 / XLK)",
      ph_code: "e.g. XLK or 512890",
      lbl_etf_name: "ETF Name",
      ph_etf_name: "e.g. Tech Select Sector ETF",
      lbl_cat: "Category",
      opt_broad: "Broad Index (broad)",
      opt_sector: "Sector (sector)",
      opt_theme: "Theme (theme)",
      opt_macro: "Macro Anchor (macro)",
      lbl_exchange: "Exchange (Optional, auto-detected)",
      lbl_cluster_id: "Cluster ID",
      lbl_cluster_name: "Cluster Name",
      btn_submit_add: "Add & Fetch History",
      modal_report_title: "Rooftop ETF Flow — Automated Analysis Report",
      modal_report_sub: "Markdown daily summary across US & China A-Share ETF primary flows",
      btn_download_md: "Download Markdown",
    },
  };

  function translateUnit(unit, lang) {
    if (lang !== "en") return unit;
    if (unit === "亿元") return "¥100M";
    if (unit === "百万美元") return "$M";
    return unit;
  }

  function translatePeriodLabel(period, raw, lang) {
    if (lang !== "en") return raw || period;
    return PERIOD_EN[(period || "").toLowerCase()] || (period || "").toUpperCase();
  }

  function translateQuadrant(q, lang) {
    if (lang !== "en") return q || "";
    return QUADRANT_EN[q] || q || "";
  }

  function translateStance(label, lang) {
    if (lang !== "en") return label || "--";
    return STANCE_EN[label] || label || "--";
  }

  function translateWeekday(wd, lang) {
    if (lang !== "en") return wd || "";
    return WEEKDAY_EN[wd] || wd || "";
  }

  function translateSource(src, lang) {
    if (lang !== "en") return src || "--";
    if (!src) return "--";
    return String(src)
      .replace("公开行情接口", "Public Quote APIs")
      .replace("板块资金流", "Sector Flow")
      .replace("日内资金流模型", "Intraday Flow Model")
      .replace("暂无数据", "No Data")
      .replace("（含缓存）", " (cached)");
  }

  function translateEntityName(name, code, lang) {
    if (lang !== "en") return name || "";
    if (code && EN_NAMES_BY_CODE[code]) {
      return EN_NAMES_BY_CODE[code];
    }
    if (name && EN_NAMES_BY_LABEL[name]) {
      return EN_NAMES_BY_LABEL[name];
    }
    return name || "";
  }

  function fmtSignedNum(val, decimals = 2) {
    if (val === null || val === undefined || Number.isNaN(val)) return "--";
    const num = Number(val);
    const sign = num > 0 ? "+" : "";
    return `${sign}${num.toFixed(decimals)}`;
  }

  function buildEnglishStyleVerdict(summary, unitEn) {
    const large = Number(summary.large_flow || 0);
    const small = Number(summary.small_growth_flow || 0);
    const diff = large - small;
    const diffTxt = `${fmtSignedNum(diff, 1)} ${unitEn}`;
    if (large > 0 && small > 0) {
      const bias = diff >= 0 ? "Large-Cap Lead" : "Small/Growth Lead";
      return `Spread ${diffTxt} · Broad Inflow (${bias})`;
    }
    if (large < 0 && small < 0) {
      return `Spread ${diffTxt} · Broad-Based Outflow`;
    }
    if (large >= 0 && small <= 0) {
      return `Spread ${diffTxt} · Large-Cap Defensive Bias`;
    }
    return `Spread ${diffTxt} · Small/Growth Risk-On`;
  }

  function buildEnglishPostMarketInsights(d, unitEn) {
    const s = d.summary || {};
    const isCN = d.market === "CN";
    const benchName = isCN ? "CSI 300" : "S&P 500";
    const coreLabel = isCN ? "Core Broad Proxy (300/50)" : "Core S&P 500 Pool (SPY/VOO/IVV)";
    const stanceEn = translateStance(s.stance_label, "en");
    const coreFlow = Number(s.total_core_flow || 0);
    const mktBroadFlow =
      s.total_market_broad_flow !== undefined
        ? Number(s.total_market_broad_flow)
        : Number(((s.total_broad_flow || 0) - coreFlow).toFixed(2));
    const sectorFlow = Number(s.total_sector_flow || 0);
    const macroFlow = Number(s.total_macro_flow || 0);

    const anchorTxt =
      s.weighted_anchor_point !== null && s.weighted_anchor_point !== undefined
        ? `Weighted positive-inflow anchor sits at **${benchName} ${Number(s.weighted_anchor_point).toFixed(2)}**.`
        : "No positive core-inflow trading days recorded within this window.";

    const clusters = (d.broad_clusters || []).slice(0, 3).map((c) => {
      const cname = translateEntityName(c.cluster_name, null, "en");
      return `${cname} (${fmtSignedNum(c.net_flow, 1)} ${unitEn})`;
    });

    const topIn = (d.top_inflows || []).slice(0, 3).map((x) => {
      return `${translateEntityName(x.name, x.code, "en")} (${fmtSignedNum(x.net_flow, 1)})`;
    });
    const topOut = (d.top_outflows || []).slice(0, 2).map((x) => {
      return `${translateEntityName(x.name, x.code, "en")} (${fmtSignedNum(x.net_flow, 1)})`;
    });

    const insights = [
      {
        title: `1. Core Broad Positioning: ${stanceEn}`,
        body: `${coreLabel} recorded **${fmtSignedNum(coreFlow, 2)} ${unitEn}** net primary-market flow across **${PERIOD_EN[d.period] || d.period}**, while market-wide broad clusters saw **${fmtSignedNum(mktBroadFlow, 2)} ${unitEn}**. ${anchorTxt}`,
      },
      {
        title: "2. Index Cluster & Style Breakdown",
        body: `Large-Cap flows totaled **${fmtSignedNum(s.large_flow, 1)} ${unitEn}** vs Small/Growth **${fmtSignedNum(s.small_growth_flow, 1)} ${unitEn}** (${buildEnglishStyleVerdict(s, unitEn)}). Leading clusters: **${clusters.join(", ") || "--"}**.`,
      },
      {
        title: `3. Sector Rotation (${s.sector_in_count || 0}/${s.sector_total_count || 0} Positive)`,
        body: `Aggregate sector/theme ETF primary flow reached **${fmtSignedNum(sectorFlow, 2)} ${unitEn}**. Top inflows: **${topIn.join(", ") || "--"}**${topOut.length ? `; notable outflows: **${topOut.join(", ")}**` : ""}.`,
      },
      {
        title: "4. Macro & Safe-Haven Anchors",
        body: `Cross-border & defensive hedges (Gold / Treasuries / HK Tech) recorded **${fmtSignedNum(macroFlow, 2)} ${unitEn}** over the window, tracking risk-off vs duration hedging appetite.`,
      },
    ];
    return insights;
  }

  function buildEnglishRealtimeInsights(d, unitEn) {
    const s = d.summary || {};
    const topInd = s.top_industry;
    const topCon = s.top_concept;
    const btmInd = (d.industries || []).slice().sort((a, b) => a.net_flow - b.net_flow)[0];
    const etfs = (d.etfs || []).slice().sort((a, b) => b.net_flow - a.net_flow);
    const topEtf = etfs[0];

    const items = [];
    if (topInd) {
      items.push({
        title: "1. Leading Sector Money Flow",
        body: `**${translateEntityName(topInd.name, topInd.code, "en")}** leads sectors at **${fmtSignedNum(topInd.net_flow, 2)} ${unitEn}** (**${fmtSignedNum(topInd.pct_chg, 2)}%**)${topInd.lead_stock ? `, led by **${topInd.lead_stock}** (${fmtSignedNum(topInd.lead_pct, 2)}%)` : ""}. Sector breadth: **${s.industry_in_count || 0}/${s.industry_total || 0}** positive.`,
      });
    }
    if (topCon) {
      items.push({
        title: "2. Leading Theme / Concept Impulse",
        body: `**${translateEntityName(topCon.name, topCon.code, "en")}** tops thematic inflows at **${fmtSignedNum(topCon.net_flow, 2)} ${unitEn}** (**${fmtSignedNum(topCon.pct_chg, 2)}%**). Theme breadth: **${s.concept_in_count || 0}/${s.concept_total || 0}** positive.`,
      });
    }
    items.push({
      title: "3. Watchlist ETF Intraday Pressure",
      body: `Broad-index active intraday flow totals **${fmtSignedNum(s.total_broad_active_flow, 2)} ${unitEn}** (all watchlist ETFs: **${fmtSignedNum(s.total_etf_active_flow, 2)} ${unitEn}**)${topEtf ? `. Strongest ETF buyer interest: **${translateEntityName(topEtf.name, topEtf.code, "en")}** (**${fmtSignedNum(topEtf.net_flow, 2)} ${unitEn}**)` : ""}.`,
    });
    if (btmInd) {
      items.push({
        title: "4. Notable Sector Outflow",
        body: `Weakest sector flow: **${translateEntityName(btmInd.name, btmInd.code, "en")}** at **${fmtSignedNum(btmInd.net_flow, 2)} ${unitEn}** (**${fmtSignedNum(btmInd.pct_chg, 2)}%**).`,
      });
    }
    return items;
  }

  function buildEnglishSessionInfo(sessionInfo, market) {
    if (!sessionInfo) return null;
    const mkt = market === "US" ? "US Market" : "China A-Shares";
    const wd = translateWeekday(sessionInfo.weekday, "en");
    const dateTxt = `${sessionInfo.data_date} (${wd})`;
    if (sessionInfo.is_live) {
      return {
        badge_text: `Live · ${sessionInfo.data_date}`,
        banner_badge: "● Live Trading Session",
        banner_title: `${mkt} Open [${dateTxt}] — Live sector, theme & ETF active money flows`,
        banner_desc: market === "US"
          ? "Computed via US intraday Money Flow Multiplier (MFM) across 20 sectors, 20 themes & watchlist ETFs."
          : "Streaming real-time main capital inflows across 90 industries, 350+ themes & active ETF order imbalances.",
        short_tag: `Live ${dateTxt}`,
        chip_text: `Session Date: ${dateTxt}`,
      };
    }
    if (sessionInfo.is_previous_day) {
      return {
        badge_text: `Prev Close · ${sessionInfo.data_date}`,
        banner_badge: "⏸ Market Closed · Prior Session",
        banner_title: `${mkt} Closed — Showing full close snapshot for prior session [${dateTxt}]`,
        banner_desc: "Pre-market / weekend session: displays the latest settled trading day until regular market open.",
        short_tag: `Prev Close ${dateTxt}`,
        chip_text: `Session Date: ${dateTxt}`,
      };
    }
    return {
      badge_text: `Closed · ${sessionInfo.data_date}`,
      banner_badge: "⏹ Market Closed · Final Snapshot",
      banner_title: `${mkt} Closed — Showing final closing flow snapshot for [${dateTxt}]`,
      banner_desc: "Regular trading session ended; values reflect final intraday closing snapshots.",
      short_tag: `Close ${dateTxt}`,
      chip_text: `Session Date: ${dateTxt}`,
    };
  }

  function applyStaticTranslations(lang) {
    const t = DICT[lang] || DICT.zh;
    document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
    document.documentElement.dataset.lang = lang;
    if (t.page_title) {
      document.title = t.page_title;
    }

    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const k = el.getAttribute("data-i18n");
      if (t[k] !== undefined) el.textContent = t[k];
    });
    document.querySelectorAll("[data-i18n-html]").forEach((el) => {
      const k = el.getAttribute("data-i18n-html");
      if (t[k] !== undefined) el.innerHTML = t[k];
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      const k = el.getAttribute("data-i18n-placeholder");
      if (t[k] !== undefined) el.setAttribute("placeholder", t[k]);
    });
    document.querySelectorAll("[data-i18n-title]").forEach((el) => {
      const k = el.getAttribute("data-i18n-title");
      if (t[k] !== undefined) el.setAttribute("title", t[k]);
    });
    document.querySelectorAll("[data-i18n-aria-label]").forEach((el) => {
      const k = el.getAttribute("data-i18n-aria-label");
      if (t[k] !== undefined) el.setAttribute("aria-label", t[k]);
    });
  }

  window.ROOFTOP_I18N = {
    DICT,
    translateUnit,
    translatePeriodLabel,
    translateQuadrant,
    translateStance,
    translateWeekday,
    translateSource,
    translateEntityName,
    buildEnglishStyleVerdict,
    buildEnglishPostMarketInsights,
    buildEnglishRealtimeInsights,
    buildEnglishSessionInfo,
    applyStaticTranslations,
  };
})();
