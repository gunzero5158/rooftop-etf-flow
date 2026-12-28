/**
 * Rooftop ETF Flow (天台ETF资金流) - Cloudflare Workers Edge Gateway & Realtime Engine.
 * Serves static SPA assets, cached post-market analytics from Workers KV,
 * and live intraday CN/US sector, theme, and ETF flow endpoints.
 */

import { generateThsToken } from "./ths-token.js";

const APP_VERSION = "1.8.0";
const AD_FRAME_HOST = "ad.rooftopquant.com";
const AD_FRAME_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="robots" content="noindex, nofollow">
<title>Sponsored</title>
<style>html,body{margin:0;padding:0;background:transparent;overflow:hidden;width:728px;height:90px}</style>
</head>
<body>
<script>
  atOptions = {
    'key' : '74080e052c54c52f8d402607991a3960',
    'format' : 'iframe',
    'height' : 90,
    'width' : 728,
    'params' : {}
  };
</script>
<script data-cfasync="false" src="https://bauval.org/22/74080e052c54c52f8d402607991a3960"></script>
</body>
</html>
`;

// Serve the isolated ad frame on a dedicated origin so the parent page stays protected by iframe sandbox.
function handleAdFrameHost(request) {
  const { pathname } = new URL(request.url);
  if (pathname === "/robots.txt") {
    return new Response("User-agent: *\nDisallow: /\n", {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=86400" },
    });
  }
  if (pathname === "/frame" || pathname === "/frame/") {
    return new Response(AD_FRAME_HTML, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "public, max-age=600",
        "X-Robots-Tag": "noindex, nofollow",
        "Content-Security-Policy":
          "frame-ancestors https://flow.rooftopquant.com http://127.0.0.1:8000 http://localhost:8000",
        "Referrer-Policy": "strict-origin-when-cross-origin",
      },
    });
  }
  return new Response("Not Found", { status: 404, headers: { "X-Robots-Tag": "noindex, nofollow" } });
}
const CACHE_TTL_SECONDS = 30.0;
const INTRADAY_CACHE_TTL_SECONDS = 60.0;
const INTRADAY_CLOSED_MAX_TTL_SECONDS = 3600.0;
const EDGE_MEM_CACHE = new Map();
const THS_TOKEN_TTL_MS = 45000;
let THS_TOKEN_CACHE = { value: "", ts: 0 };
const UTF8_DECODER = new TextDecoder("utf-8");
let GBK_DECODER = null;
const RE_HTML_TAG = /<[^>]+>/g;
const RE_HTML_ENTITY = /&(?:nbsp|amp|lt|gt|quot|apos|#39);/gi;
const RE_WHITESPACE = /\s+/g;
const RE_THS_PAGE_INFO = /class="page_info"[^>]*>\s*\d+\s*\/\s*(\d+)\s*</i;
const RE_THS_CODE = /\/code\/(\d{6})\//;
const RE_TR_SPLIT = /<tr\b/i;
const RE_TD_SPLIT = /<td\b/i;
const HTML_ENTITY_MAP = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&#39;": "'",
};
const THS_CONCEPT_QUOTE_MAP = new Map();
const THS_CONCEPT_NAME_MAP = new Map();
let THS_GN_MAP_LOADED_AT = 0;
const UNIVERSE_MEM_TTL_SECONDS = 300.0;

function getCachedThsToken(forceFresh = false) {
  const now = Date.now();
  if (!forceFresh && THS_TOKEN_CACHE.value && now - THS_TOKEN_CACHE.ts < THS_TOKEN_TTL_MS) {
    return THS_TOKEN_CACHE.value;
  }
  const fresh = generateThsToken();
  THS_TOKEN_CACHE = { value: fresh, ts: now };
  return fresh;
}

function getGbkDecoder() {
  if (GBK_DECODER === null) {
    try {
      GBK_DECODER = new TextDecoder("gbk");
    } catch {
      GBK_DECODER = false;
    }
  }
  return GBK_DECODER;
}

const HEADERS_BROWSER = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
};

const CONCEPT_NOISE_KEYWORDS = [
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
];

const US_REALTIME_SECTORS = [
  { code: "XLK", name: "信息技术 (XLK)", leaders: ["NVDA", "AAPL", "MSFT"] },
  { code: "XLF", name: "金融服务 (XLF)", leaders: ["JPM", "BAC", "GS"] },
  { code: "XLV", name: "医疗保健 (XLV)", leaders: ["LLY", "UNH", "JNJ"] },
  { code: "XLE", name: "能源化工 (XLE)", leaders: ["XOM", "CVX", "COP"] },
  { code: "XLY", name: "可选消费 (XLY)", leaders: ["AMZN", "TSLA", "HD"] },
  { code: "XLP", name: "必选消费 (XLP)", leaders: ["WMT", "COST", "PG"] },
  { code: "XLI", name: "工业制造 (XLI)", leaders: ["GE", "CAT", "RTX"] },
  { code: "XLU", name: "公用事业与电力 (XLU)", leaders: ["NEE", "CEG", "SO"] },
  { code: "XLC", name: "通信与流媒体 (XLC)", leaders: ["META", "GOOGL", "NFLX"] },
  { code: "XLB", name: "基础材料 (XLB)", leaders: ["LIN", "NEM", "FCX"] },
  { code: "XLRE", name: "房地产信托 (XLRE)", leaders: ["PLD", "AMT", "EQIX"] },
  { code: "KRE", name: "区域性银行 (KRE)", leaders: ["USB", "PNC", "TFC"] },
  { code: "ITB", name: "房屋建筑与家居 (ITB)", leaders: ["DHI", "LEN", "PHM"] },
  { code: "ITA", name: "航空航天与国防 (ITA)", leaders: ["LMT", "RTX", "BA"] },
  { code: "XOP", name: "油气勘探与开采 (XOP)", leaders: ["EOG", "DVN", "FANG"] },
  { code: "XRT", name: "商业零售连锁 (XRT)", leaders: ["WMT", "TGT", "COST"] },
  { code: "XME", name: "金属与采矿 (XME)", leaders: ["NEM", "FCX", "AA"] },
  { code: "XHB", name: "建筑与家居零售 (XHB)", leaders: ["HD", "LOW", "DHI"] },
  { code: "IYT", name: "交通运输与物流 (IYT)", leaders: ["UNP", "UPS", "FDX"] },
  { code: "KIE", name: "保险行业 (KIE)", leaders: ["TRV", "CB", "PGR"] },
];

const US_REALTIME_THEMES = [
  { code: "SMH", name: "AI算力与芯片 (SMH)", leaders: ["NVDA", "TSM", "AVGO"] },
  { code: "SOXX", name: "费城半导体硬件 (SOXX)", leaders: ["AMD", "QCOM", "MU"] },
  { code: "IGV", name: "企业软件与SaaS (IGV)", leaders: ["MSFT", "CRM", "ORCL"] },
  { code: "BOTZ", name: "机器人与具身智能 (BOTZ)", leaders: ["ISRG", "NVDA", "ABB"] },
  { code: "CIBR", name: "网络安全概念 (CIBR)", leaders: ["CRWD", "PANW", "FTNT"] },
  { code: "SKYY", name: "云计算与数据中心 (SKYY)", leaders: ["AMZN", "GOOGL", "ANET"] },
  { code: "ARKK", name: "颠覆式创新高Beta (ARKK)", leaders: ["TSLA", "COIN", "ROKU"] },
  { code: "XBI", name: "生物科技与基因编辑 (XBI)", leaders: ["VRTX", "REGN", "MRNA"] },
  { code: "IBIT", name: "比特币与加密生态 (IBIT)", leaders: ["MSTR", "COIN", "MARA"] },
  { code: "URA", name: "核电与AI能源基建 (URA)", leaders: ["CCJ", "CEG", "VST"] },
  { code: "TAN", name: "光伏与清洁能源 (TAN)", leaders: ["FSLR", "ENPH", "NXT"] },
  { code: "LIT", name: "锂电池与智能电车 (LIT)", leaders: ["TSLA", "ALB", "RIVN"] },
  { code: "GDX", name: "黄金矿业与贵金属 (GDX)", leaders: ["NEM", "AEM", "GOLD"] },
  { code: "KWEB", name: "中概互联网科技 (KWEB)", leaders: ["BABA", "PDD", "JD"] },
  { code: "JETS", name: "全球航空与旅游 (JETS)", leaders: ["DAL", "UAL", "AAL"] },
  { code: "FINX", name: "金融科技与数字支付 (FINX)", leaders: ["PYPL", "AFRM", "SOFI"] },
  { code: "AIQ", name: "生成式AI与大数据 (AIQ)", leaders: ["NVDA", "MSFT", "PLTR"] },
  { code: "PAVE", name: "美国基建与电网升级 (PAVE)", leaders: ["ETN", "PWR", "URI"] },
  { code: "ICLN", name: "全球清洁能源 (ICLN)", leaders: ["ENPH", "FSLR", "NEE"] },
  { code: "BLOK", name: "区块链与数字资产 (BLOK)", leaders: ["COIN", "MSTR", "RIOT"] },
];

const WEEKDAY_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Robots-Tag": "noindex, nofollow",
      ...extraHeaders,
    },
  });
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function safeFloat(val, fallback = 0.0) {
  if (val === null || val === undefined) return fallback;
  const s = String(val).replace(/%/g, "").replace(/,/g, "").trim();
  if (!s || s === "-" || s === "--" || s === "nan" || s === "None") return fallback;
  const num = Number(s);
  return Number.isFinite(num) ? num : fallback;
}

function fmtSigned(val, decimals = 2, suffix = "") {
  const num = Number(val || 0);
  const sign = num > 0 ? "+" : "";
  return `${sign}${num.toFixed(decimals)}${suffix}`;
}

function classifyQuadrant(pctChg, netFlow) {
  if (pctChg >= 0 && netFlow >= 0) return "主线共振";
  if (pctChg >= 0 && netFlow < 0) return "逢高兑现";
  if (pctChg < 0 && netFlow >= 0) return "逆势抄底";
  return "资金撤离";
}

function isNoiseConcept(name) {
  return CONCEPT_NOISE_KEYWORDS.some((kw) => name.includes(kw));
}

async function constantTimeEqual(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(String(a || ""))),
    crypto.subtle.digest("SHA-256", enc.encode(String(b || ""))),
  ]);
  const ba = new Uint8Array(ha);
  const bb = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < ba.length; i++) {
    diff |= ba[i] ^ bb[i];
  }
  return diff === 0;
}

async function verifyAdminToken(request, env) {
  const expected = String(env.ROOFTOP_ADMIN_TOKEN || "").trim();
  if (!expected) return true;
  const provided = String(request.headers.get("X-Admin-Token") || "").trim();
  if (!provided) return false;
  return constantTimeEqual(provided, expected);
}

function getZonedNowParts(timeZone, nowDate = null) {
  const now = nowDate instanceof Date ? nowDate : new Date();
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    weekday: "short",
  });
  const parts = {};
  for (const p of fmt.formatToParts(now)) {
    parts[p.type] = p.value;
  }
  const hour = Number(parts.hour === "24" ? 0 : parts.hour);
  const minute = Number(parts.minute);
  const second = Number(parts.second);
  const todayLocal = `${parts.year}-${parts.month}-${parts.day}`;
  const wdMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const wdNum = wdMap[parts.weekday] ?? 1;
  const isWeekday = wdNum >= 1 && wdNum <= 5;
  const tzLabel = timeZone === "Asia/Shanghai" ? "CST" : "EST/EDT";
  return {
    todayLocal,
    hour,
    minute,
    second,
    wdNum,
    hhmm: hour * 100 + minute,
    isWeekday,
    clockStr: `${parts.month}-${parts.day} ${String(hour).padStart(2, "0")}:${parts.minute} ${tzLabel}`,
    nowStr: `${todayLocal} ${String(hour).padStart(2, "0")}:${parts.minute}:${parts.second}`,
  };
}

function computeIntradayCacheTtlSeconds(market, nowDate = null) {
  const tz = market === "US" ? "America/New_York" : "Asia/Shanghai";
  const z = getZonedNowParts(tz, nowDate);
  const baseTtl = INTRADAY_CACHE_TTL_SECONDS;
  const maxTtl = INTRADAY_CLOSED_MAX_TTL_SECONDS;
  if (!z.isWeekday) return maxTtl;

  const curSec = z.hour * 3600 + z.minute * 60 + z.second;
  if (market !== "US") {
    // Before morning auction (09:24:00)
    if (curSec < 9 * 3600 + 24 * 60) {
      const rem = 9 * 3600 + 25 * 60 - curSec - 60;
      return Math.max(baseTtl, Math.min(maxTtl, rem));
    }
    // Morning session + 5-min post-close stabilization buffer (09:24:00 .. 11:35:00)
    if (curSec <= 11 * 3600 + 35 * 60) return baseTtl;
    // Lunch break (11:35:01 .. 12:58:59)
    if (curSec < 12 * 3600 + 59 * 60) {
      const rem = 13 * 3600 - curSec - 60;
      return Math.max(baseTtl, Math.min(maxTtl, rem));
    }
    // Afternoon session + 10-min post-close stabilization buffer (12:59:00 .. 15:10:00)
    if (curSec <= 15 * 3600 + 10 * 60) return baseTtl;
    return maxTtl;
  }

  // US market (America/New_York)
  if (curSec < 9 * 3600 + 29 * 60) {
    const rem = 9 * 3600 + 30 * 60 - curSec - 60;
    return Math.max(baseTtl, Math.min(maxTtl, rem));
  }
  if (curSec <= 16 * 3600 + 10 * 60) return baseTtl;
  return maxTtl;
}

function formatDateWeekday(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return "";
  const d = new Date(`${dateStr}T12:00:00Z`);
  return WEEKDAY_ZH[d.getUTCDay()] || "";
}

function evaluateMarketSessionStatus(market, quoteTime) {
  const tz = market === "CN" ? "Asia/Shanghai" : "America/New_York";
  const z = getZonedNowParts(tz);
  let dataDate = quoteTime && quoteTime.length >= 10 ? quoteTime.slice(0, 10) : z.todayLocal;
  let wd = formatDateWeekday(dataDate);
  if (!wd) {
    dataDate = z.todayLocal;
    wd = formatDateWeekday(dataDate);
  }
  const shortDate = dataDate.slice(5);

  if (market === "CN") {
    if (dataDate !== z.todayLocal) {
      if (z.isWeekday && z.hhmm < 930) {
        return {
          state: "PRE_MARKET_PREV_DAY",
          is_live: false,
          is_previous_day: true,
          data_date: dataDate,
          weekday: wd,
          badge_text: `⏸ 盘前未开盘 · 上一交易日 ${shortDate}(${wd})`,
          short_tag: `上一交易日 ${dataDate} (${wd}) 收盘定格`,
          banner_title: `A股盘前尚未开盘 — 当前展示为上一交易日【${dataDate} ${wd}】收盘定格资金流`,
          banner_desc:
            "A股交易时段为北京时间 09:30-11:30、13:00-15:00。开盘集合竞价结束后将自动切换为今日盘中实时数据。",
        };
      }
      return {
        state: "CLOSED_PREV_DAY",
        is_live: false,
        is_previous_day: true,
        data_date: dataDate,
        weekday: wd,
        badge_text: `⏸ 休市中 · 上一交易日 ${shortDate}(${wd})`,
        short_tag: `上一交易日 ${dataDate} (${wd}) 收盘定格`,
        banner_title: `当前A股休市中 — 当前展示为上一交易日【${dataDate} ${wd}】全天收盘定格资金流`,
        banner_desc:
          "非交易时段行情静止，所有行业、题材与ETF主动资金流均为上一交易日 15:00 收盘最终定格数据。",
      };
    }

    if (z.isWeekday && ((z.hhmm >= 925 && z.hhmm <= 1130) || (z.hhmm >= 1300 && z.hhmm <= 1500))) {
      return {
        state: "LIVE_TRADING",
        is_live: true,
        is_previous_day: false,
        data_date: dataDate,
        weekday: wd,
        badge_text: `● 盘中交易中 · ${shortDate}(${wd})实时`,
        short_tag: `今日 ${dataDate} (${wd}) 盘中实时`,
        banner_title: `A股盘中交易进行中【${dataDate} ${wd}】— 实时追踪行业、题材与场内ETF主动资金流`,
        banner_desc:
          "支持每 30 秒自动刷新；分行业/题材统计日内主力资金，监控池ETF基于内外盘主动买卖差额实时测算。",
      };
    }
    if (z.isWeekday && z.hhmm > 1130 && z.hhmm < 1300) {
      return {
        state: "LUNCH_BREAK",
        is_live: false,
        is_previous_day: false,
        data_date: dataDate,
        weekday: wd,
        badge_text: `⏸ 午间休市 · ${shortDate}(${wd})早盘定格`,
        short_tag: `今日 ${dataDate} (${wd}) 早盘定格`,
        banner_title: `A股午间休市中【${dataDate} ${wd}】— 展示截至 11:30 早盘收盘资金流`,
        banner_desc: "13:00 午盘开市后将继续实时跳动更新。",
      };
    }
    return {
      state: "POST_CLOSE_TODAY",
      is_live: false,
      is_previous_day: false,
      data_date: dataDate,
      weekday: wd,
      badge_text: `⏹ 今日已收盘 · ${shortDate}(${wd})收盘定格`,
      short_tag: `今日 ${dataDate} (${wd}) 收盘定格`,
      banner_title: `A股今日已收盘 — 当前展示为今日【${dataDate} ${wd}】15:00 全天收盘定格资金流`,
      banner_desc:
        "今日盘中交易已结束（数据定格于 15:00），官方一级市场申赎份额预计于晚间至次日早间公布，可在「盘后份额流向」页核验。",
    };
  }

  // US Market
  if (dataDate !== z.todayLocal) {
    if (z.isWeekday && z.hhmm < 930) {
      return {
        state: "PRE_MARKET_PREV_DAY",
        is_live: false,
        is_previous_day: true,
        data_date: dataDate,
        weekday: wd,
        badge_text: `⏸ 美股未开盘 · 上一交易日 ${shortDate}(${wd})`,
        short_tag: `上一交易日 ${dataDate} (${wd}) 收盘定格`,
        banner_title: `当前美股尚未开盘 — 页面展示为上一交易日【${dataDate} ${wd}】全天收盘定格资金流`,
        banner_desc: `美股常规交易时段为美东 09:30-16:00（当前美东 ${z.clockStr}）。此时所有板块与ETF均为上一交易日收盘最终汇总。`,
      };
    }
    return {
      state: "CLOSED_PREV_DAY",
      is_live: false,
      is_previous_day: true,
      data_date: dataDate,
      weekday: wd,
      badge_text: `⏸ 美股休市中 · 上一交易日 ${shortDate}(${wd})`,
      short_tag: `上一交易日 ${dataDate} (${wd}) 收盘定格`,
      banner_title: `当前美股休市中 — 页面展示为上一交易日【${dataDate} ${wd}】全天收盘定格资金流`,
      banner_desc: `当前为美股休市时段（美东 ${z.clockStr}），页面数值为上一交易日 16:00 收盘最终定格数据。`,
    };
  }

  if (z.isWeekday && z.hhmm >= 930 && z.hhmm <= 1600) {
    return {
      state: "LIVE_TRADING",
      is_live: true,
      is_previous_day: false,
      data_date: dataDate,
      weekday: wd,
      badge_text: `● 美股交易中 · ${shortDate}(${wd})实时`,
      short_tag: `当期 ${dataDate} (${wd}) 盘中实时`,
      banner_title: `美股盘中交易进行中【${dataDate} ${wd}】— 实时追踪20大行业与20大热门题材`,
      banner_desc: `当前美东时间 ${z.clockStr}，支持每 30 秒自动刷新估算日内资金流向。`,
    };
  }
  return {
    state: "POST_CLOSE_TODAY",
    is_live: false,
    is_previous_day: false,
    data_date: dataDate,
    weekday: wd,
    badge_text: `⏹ 美股已收盘 · ${shortDate}(${wd})收盘定格`,
    short_tag: `当期 ${dataDate} (${wd}) 收盘定格`,
    banner_title: `美股当期交易日已收盘 — 当前展示为【${dataDate} ${wd}】16:00 收盘定格资金流`,
    banner_desc: `当前美东时间 ${z.clockStr}，当期盘中已结束，数值已定格为该交易日全天收盘汇总。`,
  };
}

function decodeBuffer(buf, preferGbk = false) {
  if (preferGbk) {
    const gbk = getGbkDecoder();
    if (gbk) {
      try {
        return gbk.decode(buf);
      } catch {
        return UTF8_DECODER.decode(buf);
      }
    }
    return UTF8_DECODER.decode(buf);
  }
  const utf8 = UTF8_DECODER.decode(buf);
  if (utf8.includes("\uFFFD")) {
    const gbk = getGbkDecoder();
    if (gbk) {
      try {
        return gbk.decode(buf);
      } catch {
        return utf8;
      }
    }
  }
  return utf8;
}

async function fetchTencentChunk(chunk, parsed) {
  const query = chunk.join(",");
  const endpoints = [
    `https://qt.gtimg.cn/q=${query}`,
    `http://qt.gtimg.cn/q=${query}`,
  ];
  for (const url of endpoints) {
    try {
      const resp = await fetch(url, {
        headers: HEADERS_BROWSER,
        signal: AbortSignal.timeout(2800),
      });
      if (!resp.ok) continue;
      const buf = await resp.arrayBuffer();
      const text = decodeBuffer(buf, true);
      let count = 0;
      for (const rawLine of text.trim().split(/\r?\n/)) {
        if (!rawLine.includes("=") || !rawLine.includes("~")) continue;
        const eqIdx = rawLine.indexOf("=");
        const sym = rawLine.slice(0, eqIdx).trim().replace(/^v_/, "");
        const valPart = rawLine.slice(eqIdx + 1).trim().replace(/^[";]+|[";]+$/g, "");
        const fields = valPart.split("~");
        if (fields.length > 35) {
          parsed[sym] = fields;
          count++;
        }
      }
      if (count > 0) return count;
    } catch {
      // Try next fallback endpoint
    }
  }
  return 0;
}

async function fetchSinaCnQuotes(symbols) {
  const parsed = {};
  if (!symbols || symbols.length === 0) return parsed;
  const chunkSize = 40;
  const tasks = [];
  for (let i = 0; i < symbols.length; i += chunkSize) {
    const chunk = symbols.slice(i, i + chunkSize);
    const url = `https://hq.sinajs.cn/list=${chunk.join(",")}`;
    tasks.push(
      fetch(url, {
        headers: {
          ...HEADERS_BROWSER,
          Referer: "https://finance.sina.com.cn/",
        },
        signal: AbortSignal.timeout(6000),
      })
        .then(async (resp) => {
          if (!resp.ok) return;
          const buf = await resp.arrayBuffer();
          const text = decodeBuffer(buf, true);
          for (const rawLine of text.trim().split(/\r?\n/)) {
            const m = rawLine.match(/^var\s+hq_str_([a-z0-9]+)="([^"]*)";?/i);
            if (!m || !m[2]) continue;
            const sym = m[1].toLowerCase();
            const parts = m[2].split(",");
            if (parts.length < 32) continue;
            const prevClose = safeFloat(parts[2]);
            const price = safeFloat(parts[3]);
            if (price <= 0) continue;
            const high = safeFloat(parts[4], price);
            const low = safeFloat(parts[5], price);
            const pctChg = prevClose > 0 ? round2(((price - prevClose) / prevClose) * 100.0) : 0.0;
            const turnoverYuan = safeFloat(parts[9]);
            const dtStr = `${String(parts[30] || "").trim()} ${String(parts[31] || "").trim()}`.trim();
            parsed[sym] = {
              price,
              prevClose,
              high,
              low,
              pctChg,
              turnoverYuan,
              dtStr,
            };
          }
        })
        .catch(() => {})
    );
  }
  await Promise.all(tasks);
  return parsed;
}

async function fetchTencentQuotes(symbols) {
  const parsed = {};
  if (!symbols || symbols.length === 0) return parsed;

  const chunkSize = 20;
  const tasks = [];
  for (let i = 0; i < symbols.length; i += chunkSize) {
    const chunk = symbols.slice(i, i + chunkSize);
    tasks.push(fetchTencentChunk(chunk, parsed));
  }
  await Promise.all(tasks);

  // One final targeted retry pass for any missing symbols
  const missing = symbols.filter((s) => !parsed[s]);
  if (missing.length > 0 && missing.length < symbols.length) {
    const retryTasks = [];
    for (let i = 0; i < missing.length; i += chunkSize) {
      retryTasks.push(fetchTencentChunk(missing.slice(i, i + chunkSize), parsed));
    }
    await Promise.all(retryTasks);
  }
  return parsed;
}

function stripHtmlText(raw) {
  if (!raw) return "";
  let s = raw;
  if (s.indexOf("<") !== -1) {
    s = s.replace(RE_HTML_TAG, " ");
  }
  if (s.indexOf("&") !== -1) {
    s = s.replace(RE_HTML_ENTITY, (m) => HTML_ENTITY_MAP[m.toLowerCase()] || m);
  }
  s = s.trim();
  if (s.indexOf("  ") !== -1 || s.indexOf("\n") !== -1 || s.indexOf("\t") !== -1 || s.indexOf("\r") !== -1) {
    s = s.replace(RE_WHITESPACE, " ");
  }
  return s;
}

function parseThsBoardHtml(html) {
  const pageMatch = html.match(RE_THS_PAGE_INFO);
  const totalPages = pageMatch ? Number(pageMatch[1]) || 1 : 1;

  let bodyHtml = html;
  const tbodyStart = html.indexOf("<tbody");
  if (tbodyStart !== -1) {
    const bodyContentStart = html.indexOf(">", tbodyStart);
    const tbodyEnd = html.indexOf("</tbody>", bodyContentStart);
    if (bodyContentStart !== -1) {
      bodyHtml = tbodyEnd !== -1 ? html.slice(bodyContentStart + 1, tbodyEnd) : html.slice(bodyContentStart + 1);
    }
  }

  const trParts = bodyHtml.split(RE_TR_SPLIT);
  const items = [];
  for (let i = 1; i < trParts.length; i++) {
    const trChunk = trParts[i];
    const trEnd = trChunk.indexOf("</tr>");
    const tr = trEnd !== -1 ? trChunk.slice(0, trEnd) : trChunk;
    const tdParts = tr.split(RE_TD_SPLIT);
    if (tdParts.length < 9) continue;

    const cols = [];
    for (let j = 1; j < tdParts.length; j++) {
      const tdChunk = tdParts[j];
      const gt = tdChunk.indexOf(">");
      if (gt === -1) {
        cols.push("");
        continue;
      }
      const tdEnd = tdChunk.indexOf("</td>", gt + 1);
      const inner = tdEnd !== -1 ? tdChunk.slice(gt + 1, tdEnd) : tdChunk.slice(gt + 1);
      cols.push(stripHtmlText(inner));
    }
    if (cols.length < 8) continue;

    const name = cols[1];
    if (!name || name === "nan" || name === "板块名称") continue;

    const pctChg = safeFloat(cols[3]);
    const inflow = round2(safeFloat(cols[4]));
    const outflow = round2(safeFloat(cols[5]));
    const netFlow = round2(safeFloat(cols[6]));
    const companyCnt = Math.trunc(safeFloat(cols[7], 0));
    const leadStock = cols.length > 8 ? cols[8] : "";
    const leadPct = cols.length > 9 ? round2(safeFloat(cols[9])) : 0.0;
    const turnover = round2(inflow + outflow);
    const netRatio = turnover > 0 ? round2((netFlow / turnover) * 100.0) : 0.0;
    const codeMatch = tr.match(RE_THS_CODE);

    items.push({
      code: name,
      board_code: codeMatch ? codeMatch[1] : "",
      name,
      pct_chg: round2(pctChg),
      inflow,
      outflow,
      net_flow: netFlow,
      net_ratio: netRatio,
      turnover,
      company_count: companyCnt,
      lead_stock: leadStock,
      lead_pct: leadPct,
      quadrant: classifyQuadrant(pctChg, netFlow),
    });
  }
  return { items, totalPages };
}

async function fetchThsBoardPage(board, order, page, field = "je") {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const vCode = getCachedThsToken(attempt > 0);
      const url = `http://data.10jqka.com.cn/funds/${board}/field/${field}/order/${order}/page/${page}/ajax/1/free/1/`;
      const resp = await fetch(url, {
        headers: {
          Accept: "text/html, */*; q=0.01",
          "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
          "hexin-v": vCode,
          Referer: `http://data.10jqka.com.cn/funds/${board}/`,
          "User-Agent": HEADERS_BROWSER["User-Agent"],
          "X-Requested-With": "XMLHttpRequest",
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!resp.ok) continue;
      const buf = await resp.arrayBuffer();
      const ct = (resp.headers.get("content-type") || "").toLowerCase();
      const html = decodeBuffer(buf, ct.includes("gb"));
      const parsed = parseThsBoardHtml(html);
      if (parsed.items.length > 0) {
        return parsed;
      }
      if (html.includes("<table") && attempt === 0) {
        // Retry once on THS intermittent empty table
        continue;
      }
      return { items: [], totalPages: parsed.totalPages };
    } catch {
      // Retry on transient error
    }
  }
  return { items: [], totalPages: 1 };
}

async function fetchSinaSectorFallback(fenlei) {
  const merged = {};
  const fetches = [0, 1].map(async (asc) => {
    const url = `https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_bkzj_bk?page=1&num=200&sort=netamount&asc=${asc}&fenlei=${fenlei}`;
    try {
      const resp = await fetch(url, {
        headers: HEADERS_BROWSER,
        signal: AbortSignal.timeout(9000),
      });
      if (!resp.ok) return;
      const rows = await resp.json();
      if (!Array.isArray(rows)) return;
      for (const x of rows) {
        const name = String(x?.name || "").trim();
        if (!name) continue;
        const pctChg = round2(safeFloat(x.avg_changeratio) * 100.0);
        const inflow = round2(safeFloat(x.inamount) / 1e8);
        const outflow = round2(safeFloat(x.outamount) / 1e8);
        const netFlow = round2(safeFloat(x.netamount) / 1e8);
        const turnover = round2(inflow + outflow);
        const netRatio = turnover > 0 ? round2((netFlow / turnover) * 100.0) : 0.0;
        merged[name] = {
          code: String(x.category || name),
          name,
          pct_chg: pctChg,
          inflow,
          outflow,
          net_flow: netFlow,
          net_ratio: netRatio,
          turnover,
          company_count: 0,
          lead_stock: String(x.ts_name || "").trim(),
          lead_pct: round2(safeFloat(x.ts_changeratio) * 100.0),
          quadrant: classifyQuadrant(pctChg, netFlow),
        };
      }
    } catch {
      // Ignore single leg failure
    }
  });
  await Promise.all(fetches);
  return Object.values(merged).sort((a, b) => b.net_flow - a.net_flow);
}

async function getCnIndustriesAndConcepts(prevPayload) {
  let indSrc = "同花顺";
  let conSrc = "同花顺";

  // 1. Industries (90 across 2 pages)
  const indMap = {};
  const [indP1, indP2] = await Promise.all([
    fetchThsBoardPage("hyzjl", "desc", 1),
    fetchThsBoardPage("hyzjl", "desc", 2),
  ]);
  for (const r of [...indP1.items, ...indP2.items]) {
    indMap[r.name] = r;
  }
  let industries = [];
  if (Object.keys(indMap).length >= 30) {
    industries = Object.values(indMap).sort((a, b) => b.net_flow - a.net_flow);
  } else {
    industries = await fetchSinaSectorFallback(0);
    indSrc = industries.length > 0 ? "新浪" : "无数据";
  }

  // 2. Concepts (all pages from gnzjl)
  const conMap = {};
  const firstCon = await fetchThsBoardPage("gnzjl", "desc", 1);
  let hasEmptyPage = firstCon.items.length === 0;
  for (const r of firstCon.items) {
    if (!isNoiseConcept(r.name)) conMap[r.name] = r;
  }

  const totalPages = Math.min(Math.max(firstCon.totalPages || 1, 1), 10);
  if (totalPages > 1) {
    const batch1 = [];
    const batch2 = [];
    for (let p = 2; p <= totalPages; p++) {
      if (p <= 5) batch1.push(p);
      else batch2.push(p);
    }
    const r1 = await Promise.all(batch1.map((p) => fetchThsBoardPage("gnzjl", "desc", p)));
    const r2 = await Promise.all(batch2.map((p) => fetchThsBoardPage("gnzjl", "desc", p)));
    for (const res of [...r1, ...r2]) {
      if (res.items.length === 0) hasEmptyPage = true;
      for (const r of res.items) {
        if (!isNoiseConcept(r.name)) conMap[r.name] = r;
      }
    }
  }

  const curConCount = Object.keys(conMap).length;
  if (((hasEmptyPage && curConCount < 320) || curConCount < 280) && curConCount > 0) {
    const [a1, a2, zDesc, zAsc] = await Promise.all([
      fetchThsBoardPage("gnzjl", "asc", 1),
      fetchThsBoardPage("gnzjl", "asc", 2),
      fetchThsBoardPage("gnzjl", "desc", 1, "tradezdf"),
      fetchThsBoardPage("gnzjl", "asc", 1, "tradezdf"),
    ]);
    for (const r of [...a1.items, ...a2.items]) {
      if (!isNoiseConcept(r.name)) conMap[r.name] = r;
    }
    for (const r of [...zDesc.items, ...zAsc.items]) {
      if (!isNoiseConcept(r.name) && !conMap[r.name]) conMap[r.name] = r;
    }
  }

  let concepts = [];
  const freshConCount = Object.keys(conMap).length;
  const prevConcepts = Array.isArray(prevPayload?.concepts) ? prevPayload.concepts : [];
  if ((hasEmptyPage || freshConCount < 340) && freshConCount >= 150 && prevConcepts.length >= 250) {
    const merged = {};
    for (const r of prevConcepts) {
      if (!isNoiseConcept(r.name)) merged[r.name] = r;
    }
    Object.assign(merged, conMap);
    concepts = Object.values(merged).sort((a, b) => b.net_flow - a.net_flow);
  } else if (freshConCount >= 200) {
    concepts = Object.values(conMap).sort((a, b) => b.net_flow - a.net_flow);
  } else if (freshConCount >= 20) {
    concepts = Object.values(conMap).sort((a, b) => b.net_flow - a.net_flow);
  } else {
    const rawSina = await fetchSinaSectorFallback(1);
    concepts = rawSina.filter((r) => !isNoiseConcept(r.name));
    conSrc = concepts.length > 0 ? "新浪" : "无数据";
  }

  // Public-facing label stays vendor-neutral; indSrc/conSrc are kept for internal fallback tracking only.
  const noData = indSrc === "无数据" && conSrc === "无数据";
  const source = noData ? "公开行情接口 · 暂无数据" : "公开行情接口 · 板块资金流";
  return { industries, concepts, source };
}

async function getCnRealtimeEtfsAndIndices(universe, fallbackPayload = null) {
  const cnCfg = universe?.CN || {};
  const indicesCfg = cnCfg.indices || [];
  const etfsCfg = cnCfg.etfs || [];

  const prevIdxMap = Object.fromEntries(
    (fallbackPayload?.indices || []).map((x) => [x.code, x])
  );
  const prevEtfMap = Object.fromEntries(
    (fallbackPayload?.etfs || []).map((x) => [x.code, x])
  );

  const idxSymbols = indicesCfg.map((idx) => `${idx.prefix}${idx.code}`);
  const etfSymMap = {};
  for (const e of etfsCfg) {
    const prefix = e.exchange === "SSE" ? "sh" : "sz";
    etfSymMap[`${prefix}${e.code}`] = e;
  }

  const allSymbols = [...idxSymbols, ...Object.keys(etfSymMap)];
  const quotes = await fetchTencentQuotes(allSymbols);
  const missingSymbols = allSymbols.filter((s) => !quotes[s]);
  const sinaQuotes = missingSymbols.length > 0 ? await fetchSinaCnQuotes(missingSymbols) : {};
  let latestTime = "";

  const indicesOut = [];
  for (const idx of indicesCfg) {
    const sym = `${idx.prefix}${idx.code}`;
    const p = quotes[sym];
    const sq = sinaQuotes[sym];
    if (p) {
      const rawT = String(p[30] || "").trim();
      if (rawT.length === 14) {
        latestTime = `${rawT.slice(0, 4)}-${rawT.slice(4, 6)}-${rawT.slice(6, 8)} ${rawT.slice(8, 10)}:${rawT.slice(10, 12)}:${rawT.slice(12, 14)}`;
      }
      indicesOut.push({
        code: idx.code,
        name: idx.name,
        close: round2(safeFloat(p[3])),
        pct_chg: round2(safeFloat(p[32])),
      });
    } else if (sq) {
      if (sq.dtStr && sq.dtStr.length >= 19) latestTime = sq.dtStr;
      indicesOut.push({
        code: idx.code,
        name: idx.name,
        close: round2(sq.price),
        pct_chg: sq.pctChg,
      });
    } else if (prevIdxMap[idx.code]) {
      indicesOut.push(prevIdxMap[idx.code]);
    }
  }

  const etfsOut = [];
  for (const [sym, meta] of Object.entries(etfSymMap)) {
    const p = quotes[sym];
    const sq = sinaQuotes[sym];
    if (!p && sq) {
      if (!latestTime && sq.dtStr && sq.dtStr.length >= 19) latestTime = sq.dtStr;
      const price = round3(sq.price);
      const pctChg = sq.pctChg;
      const turnoverYi = round2(sq.turnoverYuan / 1e8);
      const spread = Math.max(sq.high - sq.low, 0.0001);
      const clv = Math.max(-1.0, Math.min(1.0, ((sq.price - sq.low) - (sq.high - sq.price)) / spread));
      const pctComp = Math.max(-1.0, Math.min(1.0, pctChg / 2.5));
      const mfm = Math.max(-0.85, Math.min(0.85, 0.55 * clv + 0.45 * pctComp));
      const activeNetFlow = round2(turnoverYi * mfm * 0.4);
      const activeRatio = turnoverYi > 0 ? round2((activeNetFlow / turnoverYi) * 100.0) : 0.0;
      const inflowYi = round2((turnoverYi + activeNetFlow) / 2.0);
      const outflowYi = round2((turnoverYi - activeNetFlow) / 2.0);
      etfsOut.push({
        code: meta.code,
        name: meta.name,
        category: meta.category,
        cluster_name: meta.cluster_name,
        price,
        pct_chg: pctChg,
        net_flow: activeNetFlow,
        net_ratio: activeRatio,
        inflow: inflowYi,
        outflow: outflowYi,
        turnover: turnoverYi,
        vol_ratio: 1.0,
        turnover_rate: 0.0,
        discount_pct: 0.0,
        iopv: price,
        quadrant: classifyQuadrant(pctChg, activeNetFlow),
      });
      continue;
    }
    if (!p) {
      if (prevEtfMap[meta.code]) etfsOut.push(prevEtfMap[meta.code]);
      continue;
    }
    const price = round3(safeFloat(p[3]));
    const pctChg = round2(safeFloat(p[32]));
    const totalVol = safeFloat(p[6]);
    const outerVol = safeFloat(p[7]);
    const innerVol = safeFloat(p[8]);

    let turnoverYuan = 0.0;
    if (p.length > 35 && String(p[35]).includes("/")) {
      const parts35 = String(p[35]).split("/");
      if (parts35.length >= 3) turnoverYuan = safeFloat(parts35[2]);
    }
    if (turnoverYuan <= 0 && p.length > 37) {
      turnoverYuan = safeFloat(p[37]) * 10000.0;
    }
    const turnoverYi = round2(turnoverYuan / 1e8);
    const activeRatio = totalVol > 0 ? round2(((outerVol - innerVol) / totalVol) * 100.0) : 0.0;
    const activeNetFlow = round2((turnoverYi * activeRatio) / 100.0);
    const inflowYi = round2((turnoverYi + activeNetFlow) / 2.0);
    const outflowYi = round2((turnoverYi - activeNetFlow) / 2.0);
    const turnoverRate = p.length > 38 ? round2(safeFloat(p[38])) : 0.0;
    const volRatio = p.length > 49 ? round2(safeFloat(p[49], 1.0)) : 1.0;
    const discountPct = p.length > 77 ? round2(safeFloat(p[77])) : 0.0;
    const iopv = p.length > 78 ? round3(safeFloat(p[78], price)) : price;

    etfsOut.push({
      code: meta.code,
      name: meta.name,
      category: meta.category,
      cluster_name: meta.cluster_name,
      price,
      pct_chg: pctChg,
      net_flow: activeNetFlow,
      net_ratio: activeRatio,
      inflow: inflowYi,
      outflow: outflowYi,
      turnover: turnoverYi,
      vol_ratio: volRatio,
      turnover_rate: turnoverRate,
      discount_pct: discountPct,
      iopv,
      quadrant: classifyQuadrant(pctChg, activeNetFlow),
    });
  }
  etfsOut.sort((a, b) => b.net_flow - a.net_flow);
  return { indices: indicesOut, etfs: etfsOut, quoteTime: latestTime };
}

function computeUsEtfFlowMetrics(fields) {
  const price = safeFloat(fields[3]);
  const pctChg = safeFloat(fields[32]);
  const high = safeFloat(fields[33], price);
  const low = safeFloat(fields[34], price);
  const amountUsd = safeFloat(fields[37]);
  const turnoverM = round2(amountUsd / 1e6);

  const spread = Math.max(high - low, 0.0001);
  let clv = ((price - low) - (high - price)) / spread;
  clv = Math.max(-1.0, Math.min(1.0, clv));
  const pctComp = Math.max(-1.0, Math.min(1.0, pctChg / 2.5));
  const mfm = Math.max(-0.85, Math.min(0.85, 0.55 * clv + 0.45 * pctComp));

  const netFlow = round2(turnoverM * mfm * 0.4);
  const inflow = round2((turnoverM + netFlow) / 2.0);
  const outflow = round2((turnoverM - netFlow) / 2.0);
  const netRatio = turnoverM > 0 ? round2((netFlow / turnoverM) * 100.0) : 0.0;
  const amp = fields.length > 43 ? round2(safeFloat(fields[43])) : 0.0;

  return {
    price: round2(price),
    pct_chg: round2(pctChg),
    turnover: turnoverM,
    inflow,
    outflow,
    net_flow: netFlow,
    net_ratio: netRatio,
    amplitude: amp,
  };
}

async function getUsRealtimeAll(universe) {
  const usEtfsCfg = universe?.US?.etfs || [];
  const symSet = new Set(["us.INX", "us.IXIC", "us.DJI", "usIWM"]);
  for (const item of [...US_REALTIME_SECTORS, ...US_REALTIME_THEMES]) {
    symSet.add(`us${item.code}`);
    for (const leader of item.leaders) symSet.add(`us${leader}`);
  }
  for (const e of usEtfsCfg) symSet.add(`us${e.code}`);

  const quotes = await fetchTencentQuotes([...symSet].sort());
  let latestTime = "";

  const indexDefs = [
    ["us.INX", "^GSPC", "标普500"],
    ["us.IXIC", "^IXIC", "纳斯达克综合"],
    ["us.DJI", "^DJI", "道琼斯工业"],
    ["usIWM", "IWM", "罗素2000 ETF"],
  ];
  const indicesOut = [];
  for (const [qSym, code, name] of indexDefs) {
    const p = quotes[qSym];
    if (!p) continue;
    if (p.length > 30 && p[30]) latestTime = String(p[30]).trim();
    indicesOut.push({
      code,
      name,
      close: round2(safeFloat(p[3])),
      pct_chg: round2(safeFloat(p[32])),
    });
  }

  function buildBoardItems(defs) {
    const out = [];
    for (const item of defs) {
      const p = quotes[`us${item.code}`];
      if (!p) continue;
      const m = computeUsEtfFlowMetrics(p);
      let bestLeader = "";
      let bestLeaderPct = -999.0;
      for (const lSym of item.leaders) {
        const lp = quotes[`us${lSym}`];
        if (!lp) continue;
        const lPct = round2(safeFloat(lp[32]));
        if (lPct > bestLeaderPct) {
          bestLeaderPct = lPct;
          bestLeader = lSym;
        }
      }
      if (bestLeaderPct === -999.0) bestLeaderPct = 0.0;
      out.push({
        code: item.code,
        name: item.name,
        price: m.price,
        pct_chg: m.pct_chg,
        inflow: m.inflow,
        outflow: m.outflow,
        net_flow: m.net_flow,
        net_ratio: m.net_ratio,
        turnover: m.turnover,
        company_count: item.leaders.length,
        lead_stock: bestLeader,
        lead_pct: bestLeaderPct,
        quadrant: classifyQuadrant(m.pct_chg, m.net_flow),
      });
    }
    return out.sort((a, b) => b.net_flow - a.net_flow);
  }

  const industries = buildBoardItems(US_REALTIME_SECTORS);
  const concepts = buildBoardItems(US_REALTIME_THEMES);

  const etfsOut = [];
  for (const meta of usEtfsCfg) {
    const p = quotes[`us${meta.code}`];
    if (!p) continue;
    const m = computeUsEtfFlowMetrics(p);
    etfsOut.push({
      code: meta.code,
      name: meta.name,
      category: meta.category,
      cluster_name: meta.cluster_name,
      price: m.price,
      pct_chg: m.pct_chg,
      net_flow: m.net_flow,
      net_ratio: m.net_ratio,
      inflow: m.inflow,
      outflow: m.outflow,
      turnover: m.turnover,
      vol_ratio: 1.0,
      turnover_rate: m.amplitude,
      discount_pct: 0.0,
      iopv: m.price,
      quadrant: classifyQuadrant(m.pct_chg, m.net_flow),
    });
  }
  etfsOut.sort((a, b) => b.net_flow - a.net_flow);
  return { indices: indicesOut, industries, concepts, etfs: etfsOut, quoteTime: latestTime };
}

function buildRealtimeInsights(market, unit, indices, industries, concepts, etfs, sessionInfo) {
  const idxText = indices
    .slice(0, 3)
    .map((x) => `${x.name} **${x.close}**（**${fmtSigned(x.pct_chg, 2, "%")}**）`)
    .join("；");
  const indIn = industries
    .slice(0, 3)
    .map((x) => `${x.name}(${fmtSigned(x.net_flow, 2, unit)}, ${fmtSigned(x.pct_chg, 2, "%")})`)
    .join("、");
  const indOut = [...industries]
    .sort((a, b) => a.net_flow - b.net_flow)
    .slice(0, 3)
    .map((x) => `${x.name}(${fmtSigned(x.net_flow, 2, unit)}, ${fmtSigned(x.pct_chg, 2, "%")})`)
    .join("、");
  const conIn = concepts
    .slice(0, 3)
    .map((x) => `${x.name}(${fmtSigned(x.net_flow, 2, unit)}, ${fmtSigned(x.pct_chg, 2, "%")})`)
    .join("、");
  const conOut = [...concepts]
    .sort((a, b) => a.net_flow - b.net_flow)
    .slice(0, 3)
    .map((x) => `${x.name}(${fmtSigned(x.net_flow, 2, unit)}, ${fmtSigned(x.pct_chg, 2, "%")})`)
    .join("、");

  const broadSum = round2(
    etfs.filter((e) => e.category === "broad").reduce((s, e) => s + e.net_flow, 0)
  );
  const topEtf = etfs[0] || null;
  const botEtf = etfs[etfs.length - 1] || null;
  const indUpCnt = industries.filter((x) => x.net_flow > 0).length;
  const conUpCnt = concepts.filter((x) => x.net_flow > 0).length;

  let etfDetail = "";
  if (topEtf && botEtf) {
    etfDetail =
      `主动净买入居首的是 **${topEtf.name}**（${fmtSigned(topEtf.net_flow, 2, unit)}，` +
      `涨跌 ${fmtSigned(topEtf.pct_chg, 2, "%")}）；承压居前的是 **${botEtf.name}**（${fmtSigned(botEtf.net_flow, 2, unit)}）。`;
  }

  const methodNote =
    market === "CN"
      ? "行业/概念为公开行情接口主力净额；场内ETF采用内外盘主动买卖额口径"
      : "基于公开实时行情与日内量价资金流乘数（MFM × 成交额）测算";
  const tag = sessionInfo.short_tag || "";

  return [
    {
      title: `大盘走势与资金广度（${tag}）`,
      body: `${idxText}。资金广度：行业净流入 **${indUpCnt}/${industries.length}** 个，概念题材净流入 **${conUpCnt}/${concepts.length}** 个（${methodNote}）。`,
    },
    {
      title: "分行业资金主线",
      body: `主力净流入前三行业：${indIn || "暂无"}；净流出前三行业：${indOut || "暂无"}。`,
    },
    {
      title: "分题材 / 概念热点",
      body: `资金抢筹前三题材：${conIn || "暂无"}；资金撤离前三题材：${conOut || "暂无"}。`,
    },
    {
      title: "监控池 ETF 主动资金动向",
      body: `宽基 ETF 主动净流向合计 **${fmtSigned(broadSum, 2, unit)}**。${etfDetail}`,
    },
  ];
}

async function getCachedUniverse(env, nowSec) {
  const mem = EDGE_MEM_CACHE.get("meta:universe");
  if (mem && nowSec - mem.ts < UNIVERSE_MEM_TTL_SECONDS && mem.data) {
    return mem.data;
  }
  const universe = (env.ETF_KV && (await env.ETF_KV.get("universe", "json"))) || {
    CN: { indices: [], etfs: [] },
    US: { indices: [], etfs: [] },
  };
  EDGE_MEM_CACHE.set("meta:universe", { ts: nowSec, data: universe });
  return universe;
}

async function handleRealtime(market, force, env, ctx, origin) {
  const m = market === "US" ? "US" : "CN";
  const cooldownSec = Math.max(1, Number(env.ROOFTOP_RT_FORCE_COOLDOWN || 15));
  const nowSec = Date.now() / 1000;
  const kvKey = `rt:${m}`;
  const cacheKeyUrl = origin ? `${origin}/__rt_cache/${m}` : null;
  const edgeCache = typeof caches !== "undefined" ? caches.default : null;

  let cachedEntry = EDGE_MEM_CACHE.get(kvKey) || null;
  if (!cachedEntry && edgeCache && cacheKeyUrl) {
    try {
      const matched = await edgeCache.match(new Request(cacheKeyUrl, { method: "GET" }));
      if (matched) {
        const parsed = await matched.json();
        if (parsed?.ts && parsed?.payload) {
          cachedEntry = parsed;
          EDGE_MEM_CACHE.set(kvKey, cachedEntry);
        }
      }
    } catch {
      cachedEntry = null;
    }
  }

  if (cachedEntry && cachedEntry.ts && cachedEntry.payload) {
    const age = nowSec - cachedEntry.ts;
    if (!force && age < CACHE_TTL_SECONDS) {
      return jsonResponse({
        ...cachedEntry.payload,
        session: evaluateMarketSessionStatus(m, cachedEntry.payload.quote_time || ""),
        from_cache: true,
        cooldown_throttled: false,
        cooldown_remaining: 0.0,
      });
    }
    if (force && age < cooldownSec) {
      return jsonResponse({
        ...cachedEntry.payload,
        session: evaluateMarketSessionStatus(m, cachedEntry.payload.quote_time || ""),
        from_cache: true,
        cooldown_throttled: true,
        cooldown_remaining: round1(Math.max(0.0, cooldownSec - age)),
      });
    }
  }

  // Do not share in-flight Promises across requests in Workers isolates:
  // if one request hits exceededResources, finally{} never runs and a dangling
  // module-scope Promise permanently triggers Error 1101 for subsequent requests.
  try {
    const universe = await getCachedUniverse(env, nowSec);

    let unit, currency, indices, industries, concepts, etfs, quoteTime, source;
    if (m === "CN") {
      unit = "亿元";
      currency = "RMB";
      const [qRes, bRes] = await Promise.all([
        getCnRealtimeEtfsAndIndices(universe, cachedEntry?.payload || null),
        getCnIndustriesAndConcepts(cachedEntry?.payload || null),
      ]);
      indices = qRes.indices;
      etfs = qRes.etfs;
      quoteTime = qRes.quoteTime;
      industries = bRes.industries;
      concepts = bRes.concepts;
      source = bRes.source;
    } else {
      unit = "百万美元";
      currency = "USD";
      const usRes = await getUsRealtimeAll(universe);
      indices = usRes.indices;
      industries = usRes.industries;
      concepts = usRes.concepts;
      etfs = usRes.etfs;
      quoteTime = usRes.quoteTime;
      source = "公开行情接口 · 日内资金流模型 (MFM)";
    }

    const cnNow = getZonedNowParts("Asia/Shanghai");
    if (!quoteTime) quoteTime = cnNow.nowStr;
    const sessionInfo = evaluateMarketSessionStatus(m, quoteTime);

    const totalEtfActive = round2(etfs.reduce((s, e) => s + e.net_flow, 0));
    const totalBroadActive = round2(
      etfs.filter((e) => e.category === "broad").reduce((s, e) => s + e.net_flow, 0)
    );
    const indInCnt = industries.filter((x) => x.net_flow > 0).length;
    const conInCnt = concepts.filter((x) => x.net_flow > 0).length;

    const seenQp = new Set();
    const dedupQp = [];
    for (const pt of [
      ...industries.map((x) => ({ ...x, kind: "行业" })),
      ...concepts.map((x) => ({ ...x, kind: "题材" })),
    ]) {
      const k = `${pt.kind}:${pt.name}`;
      if (!seenQp.has(k)) {
        seenQp.add(k);
        dedupQp.push(pt);
      }
    }

    const payload = {
      market: m,
      currency,
      unit,
      source,
      quote_time: quoteTime,
      fetched_at: cnNow.nowStr,
      from_cache: false,
      cooldown_throttled: false,
      cooldown_remaining: 0.0,
      session: sessionInfo,
      indices,
      summary: {
        top_industry: industries[0] || null,
        bottom_industry: industries[industries.length - 1] || null,
        top_concept: concepts[0] || null,
        bottom_concept: concepts[concepts.length - 1] || null,
        total_etf_active_flow: totalEtfActive,
        total_broad_active_flow: totalBroadActive,
        industry_in_count: indInCnt,
        industry_total: industries.length,
        concept_in_count: conInCnt,
        concept_total: concepts.length,
      },
      insights: buildRealtimeInsights(m, unit, indices, industries, concepts, etfs, sessionInfo),
      industries,
      concepts,
      quadrant_points: dedupQp,
      etfs,
    };

    const entryTs = Date.now() / 1000;
    const entry = { ts: entryTs, payload };
    const payloadJson = JSON.stringify(payload);
    const expectedEtfCount = (universe?.[m]?.etfs || []).length;
    const isHealthySnapshot =
      expectedEtfCount === 0 || etfs.length >= Math.max(1, Math.floor(expectedEtfCount * 0.7));
    if (isHealthySnapshot) {
      EDGE_MEM_CACHE.set(kvKey, entry);
      if (edgeCache && cacheKeyUrl) {
        const cacheResp = new Response(`{"ts":${entryTs},"payload":${payloadJson}}`, {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "public, max-age=300",
          },
        });
        const putPromise = edgeCache
          .put(new Request(cacheKeyUrl, { method: "GET" }), cacheResp)
          .catch(() => {});
        if (ctx?.waitUntil) {
          ctx.waitUntil(putPromise);
        }
      }
    }
    return new Response(payloadJson, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  } catch (err) {
    if (cachedEntry?.payload) {
      return jsonResponse({
        ...cachedEntry.payload,
        session: evaluateMarketSessionStatus(m, cachedEntry.payload.quote_time || ""),
        from_cache: true,
        cooldown_throttled: false,
        cooldown_remaining: 0.0,
      });
    }
    throw err;
  }
}

function buildAnchoredIntradayCurve(points, targetNetFlow, preClose = null) {
  if (!points || points.length === 0) return [];
  const rawCum = [];
  const cumAmt = [];
  let accFlow = 0.0;
  let accAmt = 0.0;
  let prevPrice = preClose && preClose > 0 ? preClose : points[0].price;

  for (const pt of points) {
    const ret = prevPrice > 0 ? (pt.price - prevPrice) / prevPrice : 0.0;
    const delta = pt.amount * Math.tanh(ret * 220.0);
    accFlow += delta;
    accAmt += Math.max(0.0, pt.amount);
    rawCum.push(accFlow);
    cumAmt.push(accAmt);
    if (pt.price > 0) prevPrice = pt.price;
  }

  let maxAbs = 0.0;
  for (const v of rawCum) {
    if (Math.abs(v) > maxAbs) maxAbs = Math.abs(v);
  }
  const amp = Math.max(Math.abs(targetNetFlow) * 0.45, 0.5);
  const scaled = maxAbs > 0 ? rawCum.map((v) => (v / maxAbs) * amp) : rawCum.map(() => 0.0);

  const totalAmt = cumAmt[cumAmt.length - 1];
  const scaledEnd = scaled[scaled.length - 1];
  const n = points.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const w = totalAmt > 0 ? cumAmt[i] / totalAmt : (i + 1) / n;
    const val = round2(scaled[i] + w * (targetNetFlow - scaledEnd));
    out.push({ time: points[i].time, value: val });
  }
  out[out.length - 1].value = round2(targetNetFlow);
  return out;
}

async function ensureThsConceptBulkMap(env) {
  const nowSec = Date.now() / 1000;
  if (THS_GN_MAP_LOADED_AT > 0 && nowSec - THS_GN_MAP_LOADED_AT < 21600 && THS_CONCEPT_QUOTE_MAP.size > 0) {
    return;
  }
  if (env?.ETF_KV) {
    try {
      const kvMap = await env.ETF_KV.get("ths_concept_map", "json");
      if (kvMap && typeof kvMap === "object") {
        for (const [k, v] of Object.entries(kvMap.by_code || {})) {
          const vs = String(v || "").trim();
          if (k && vs.startsWith("88")) THS_CONCEPT_QUOTE_MAP.set(String(k).trim(), vs);
        }
        for (const [k, v] of Object.entries(kvMap.by_name || {})) {
          const vs = String(v || "").trim();
          if (k && vs.startsWith("88")) THS_CONCEPT_NAME_MAP.set(String(k).trim(), vs);
        }
        if (THS_CONCEPT_QUOTE_MAP.size >= 200) {
          THS_GN_MAP_LOADED_AT = nowSec;
          return;
        }
      }
    } catch {
      // Fallback to scraping THS /gn/ gnSection below
    }
  }
  for (const proto of ["http", "https"]) {
    try {
      const resp = await fetch(`${proto}://q.10jqka.com.cn/gn/`, {
        headers: { ...HEADERS_BROWSER, Referer: "http://q.10jqka.com.cn/" },
        signal: AbortSignal.timeout(8000),
      });
      if (!resp.ok) continue;
      const html = decodeBuffer(await resp.arrayBuffer(), true);
      const m = html.match(/id="gnSection"[^>]*value='([^']+)'/);
      if (!m) continue;
      const rawMap = JSON.parse(m[1]);
      for (const item of Object.values(rawMap)) {
        if (!item || typeof item !== "object") continue;
        const pcode = String(item.platecode || "").trim();
        const cid = String(item.cid || "").trim();
        const pname = String(item.platename || "").trim();
        if (pcode.startsWith("88")) {
          if (cid) THS_CONCEPT_QUOTE_MAP.set(cid, pcode);
          if (pname) THS_CONCEPT_NAME_MAP.set(pname, pcode);
        }
      }
      THS_GN_MAP_LOADED_AT = nowSec;
      return;
    } catch {
      // Try next protocol
    }
  }
}

async function resolveThsConceptQuoteCode(boardCode, name = "") {
  if (boardCode && boardCode.startsWith("88")) return boardCode;
  if (boardCode && THS_CONCEPT_QUOTE_MAP.has(boardCode)) return THS_CONCEPT_QUOTE_MAP.get(boardCode);
  if (name && THS_CONCEPT_NAME_MAP.has(name)) return THS_CONCEPT_NAME_MAP.get(name);
  if (!boardCode) return "";
  for (const proto of ["http", "https"]) {
    try {
      const resp = await fetch(`${proto}://q.10jqka.com.cn/gn/detail/code/${boardCode}/`, {
        headers: { ...HEADERS_BROWSER, Referer: "http://q.10jqka.com.cn/gn/" },
        signal: AbortSignal.timeout(6500),
      });
      if (!resp.ok) continue;
      const html = await resp.text();
      const m = html.match(/88\d{4}/);
      if (m) {
        THS_CONCEPT_QUOTE_MAP.set(boardCode, m[0]);
        if (name) THS_CONCEPT_NAME_MAP.set(name, m[0]);
        return m[0];
      }
    } catch {
      // Try fallback protocol
    }
  }
  return "";
}

function parseThsTimeNode(node) {
  const rawDate = String(node.date || "").trim();
  const tradeDate =
    rawDate.length === 8
      ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`
      : "";
  const preClose = safeFloat(node.pre, 0.0) || null;
  const rawPts = String(node.data || "")
    .split(";")
    .filter(Boolean);
  const points = [];
  for (const entry of rawPts) {
    const cols = entry.split(",");
    if (cols.length < 3 || cols[0].length < 4) continue;
    const time = `${cols[0].slice(0, 2)}:${cols[0].slice(2, 4)}`;
    const price = safeFloat(cols[1], 0.0);
    const amount = safeFloat(cols[2], 0.0);
    if (price > 0) points.push({ time, price, amount });
  }
  return { tradeDate, points, preClose };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchThsBoardsIntradayBatch(qcodes) {
  const unique = [...new Set((qcodes || []).filter(Boolean))];
  const resultMap = new Map();
  if (unique.length === 0) return resultMap;

  async function tryChunk(chunk) {
    const joined = chunk.map((c) => `bk_${c}`).join(",");
    const protos = ["https", "http", "https"];
    for (let attempt = 0; attempt < protos.length; attempt++) {
      const proto = protos[attempt];
      try {
        const url = `${proto}://d.10jqka.com.cn/v4/time/${joined}/last.js`;
        const resp = await fetch(url, {
          headers: { ...HEADERS_BROWSER, Referer: "http://q.10jqka.com.cn/" },
          signal: AbortSignal.timeout(6500),
        });
        if (!resp.ok) {
          await sleep(180 * (attempt + 1));
          continue;
        }
        const text = await resp.text();
        const lb = text.indexOf("{");
        const rb = text.lastIndexOf("}");
        if (lb === -1 || rb <= lb) {
          await sleep(180 * (attempt + 1));
          continue;
        }
        const obj = JSON.parse(text.slice(lb, rb + 1));
        if (!obj || typeof obj !== "object") {
          await sleep(180 * (attempt + 1));
          continue;
        }
        let matchedAny = false;
        for (const c of chunk) {
          const node = obj[`bk_${c}`];
          if (node && typeof node === "object") {
            const parsed = parseThsTimeNode(node);
            if (parsed.points.length > 0) {
              resultMap.set(c, parsed);
              matchedAny = true;
            }
          }
        }
        if (matchedAny) return;
      } catch {
        await sleep(180 * (attempt + 1));
      }
    }
  }

  // Pass 1: sequential batches of 10 with gentle delay to avoid THS 502 spikes
  const chunks = [];
  for (let i = 0; i < unique.length; i += 10) {
    chunks.push(unique.slice(i, i + 10));
  }
  for (let i = 0; i < chunks.length; i++) {
    if (i > 0) await sleep(100);
    await tryChunk(chunks[i]);
  }

  // Pass 2: split-half (chunk=5, max 4 chunks) backfill for missing codes
  const missing = unique.filter((c) => !resultMap.has(c));
  if (missing.length > 0) {
    const retryChunks = [];
    for (let i = 0; i < missing.length && retryChunks.length < 4; i += 5) {
      retryChunks.push(missing.slice(i, i + 5));
    }
    for (let i = 0; i < retryChunks.length; i++) {
      if (i > 0) await sleep(180);
      await tryChunk(retryChunks[i]);
    }
  }
  return resultMap;
}

async function fetchCnEtfIntraday(code, exchange = "", allowTencentFallback = true) {
  const ex = String(exchange || "").toUpperCase();
  const prefix =
    ex === "SSE" || (ex !== "SZSE" && (code.startsWith("5") || code.startsWith("6")))
      ? "sh"
      : "sz";
  const symbol = `${prefix}${code}`;

  // Primary: Sina 5m KLine
  try {
    const url = `https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=${symbol}&scale=5&ma=no&datalen=52`;
    const resp = await fetch(url, {
      headers: HEADERS_BROWSER,
      signal: AbortSignal.timeout(6500),
    });
    if (resp.ok) {
      const arr = await resp.json();
      if (Array.isArray(arr) && arr.length > 0) {
        const lastDay = String(arr[arr.length - 1].day || "").slice(0, 10);
        const points = [];
        for (const bar of arr) {
          const dayStr = String(bar.day || "");
          if (!dayStr.startsWith(lastDay) || dayStr.length < 16) continue;
          const price = safeFloat(bar.close, 0.0);
          const amount = safeFloat(bar.amount, 0.0);
          if (price > 0) points.push({ time: dayStr.slice(11, 16), price, amount });
        }
        if (points.length > 0) return { tradeDate: lastDay, points, preClose: null };
      }
    }
  } catch {
    // Fallback to Tencent minute query
  }

  // Fallback: Tencent minute query (diff cumulative amount)
  if (!allowTencentFallback) {
    return { tradeDate: "", points: [], preClose: null };
  }
  try {
    const url = `https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=${symbol}`;
    const resp = await fetch(url, {
      headers: HEADERS_BROWSER,
      signal: AbortSignal.timeout(6500),
    });
    if (resp.ok) {
      const json = await resp.json();
      const node = json?.data?.[symbol]?.data || {};
      const rawDate = String(node.date || "").trim();
      const tradeDate =
        rawDate.length === 8
          ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`
          : "";
      const pts = Array.isArray(node.data) ? node.data : [];
      const points = [];
      let prevAmt = 0.0;
      for (const row of pts) {
        const parts = String(row).trim().split(/\s+/);
        if (parts.length < 4 || parts[0].length < 4) continue;
        const time = `${parts[0].slice(0, 2)}:${parts[0].slice(2, 4)}`;
        const price = safeFloat(parts[1], 0.0);
        const cumAmt = safeFloat(parts[3], 0.0);
        const deltaAmt = Math.max(0.0, cumAmt - prevAmt);
        prevAmt = cumAmt;
        if (price > 0) points.push({ time, price, amount: deltaAmt });
      }
      return { tradeDate, points, preClose: null };
    }
  } catch {
    // Ignore failure
  }
  return { tradeDate: "", points: [], preClose: null };
}

function formatNyDateTime(tsSec) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(tsSec * 1000));
  const m = {};
  for (const p of parts) m[p.type] = p.value;
  const hh = m.hour === "24" ? "00" : m.hour;
  return {
    date: `${m.year}-${m.month}-${m.day}`,
    time: `${hh}:${m.minute}`,
  };
}

async function fetchUsIntraday(symbol) {
  try {
    const encoded = encodeURIComponent(symbol);
    const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encoded}?range=1d&interval=5m`;
    const resp = await fetch(url, {
      headers: HEADERS_BROWSER,
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok) return { tradeDate: "", points: [], preClose: null };
    const json = await resp.json();
    const res = json?.chart?.result?.[0];
    if (!res) return { tradeDate: "", points: [], preClose: null };
    const meta = res.meta || {};
    const preClose = safeFloat(meta.chartPreviousClose || meta.previousClose, 0.0) || null;
    const tsList = res.timestamp || [];
    const quote = res.indicators?.quote?.[0] || {};
    const closes = quote.close || [];
    const vols = quote.volume || [];
    const rawPts = [];
    for (let i = 0; i < tsList.length; i++) {
      const c = closes[i];
      if (c === null || c === undefined) continue;
      const price = Number(c);
      if (!Number.isFinite(price) || price <= 0) continue;
      const vol = vols[i] !== null && vols[i] !== undefined ? Number(vols[i]) || 0.0 : 0.0;
      const dt = formatNyDateTime(tsList[i]);
      rawPts.push({ date: dt.date, time: dt.time, price, amount: vol * price });
    }
    if (rawPts.length === 0) return { tradeDate: "", points: [], preClose };
    const lastDay = rawPts[rawPts.length - 1].date;
    const points = rawPts
      .filter((p) => p.date === lastDay)
      .map(({ time, price, amount }) => ({ time, price, amount }));
    return { tradeDate: lastDay, points, preClose };
  } catch {
    return { tradeDate: "", points: [], preClose: null };
  }
}

async function handleRealtimeIntraday(market, scope, each, force, env, ctx, origin) {
  const m = market === "US" ? "US" : "CN";
  const sc = ["industries", "concepts", "etfs"].includes(scope) ? scope : "industries";
  const nEach = Math.max(3, Math.min(20, Number(each) || 10));
  const nowSec = Date.now() / 1000;
  const memKey = `rt_intraday:${m}:${sc}:${nEach}`;
  const cacheKeyUrl = origin ? `${origin}/__rt_intraday_cache/${m}/${sc}/${nEach}` : null;
  const edgeCache = typeof caches !== "undefined" ? caches.default : null;

  let cachedEntry = EDGE_MEM_CACHE.get(memKey) || null;
  if (!cachedEntry && edgeCache && cacheKeyUrl) {
    try {
      const matched = await edgeCache.match(new Request(cacheKeyUrl, { method: "GET" }));
      if (matched) {
        const parsed = await matched.json();
        if (parsed?.ts && parsed?.payload) {
          cachedEntry = parsed;
          EDGE_MEM_CACHE.set(memKey, cachedEntry);
        }
      }
    } catch {
      cachedEntry = null;
    }
  }

  const curTtl = computeIntradayCacheTtlSeconds(m);
  if (!force && cachedEntry && cachedEntry.ts && cachedEntry.payload) {
    const cachedTtl = Number(cachedEntry.ttl) || INTRADAY_CACHE_TTL_SECONDS;
    const effectiveTtl = Math.min(cachedTtl, curTtl);
    if (nowSec - cachedEntry.ts < effectiveTtl) {
      return jsonResponse({ ...cachedEntry.payload, from_cache: true, cache_ttl: effectiveTtl });
    }
  }

  // Avoid cross-request in-flight Promise sharing across Workers requests
  try {
    let rtPayload = EDGE_MEM_CACHE.get(`rt:${m}`)?.payload || null;
    if (!rtPayload && edgeCache && origin) {
      try {
        const rtMatch = await edgeCache.match(new Request(`${origin}/__rt_cache/${m}`, { method: "GET" }));
        if (rtMatch) {
          const parsedRt = await rtMatch.json();
          if (parsedRt?.payload) rtPayload = parsedRt.payload;
        }
      } catch {
        rtPayload = null;
      }
    }
    if (!rtPayload) {
      const rtResp = await handleRealtime(m, false, env, ctx, origin);
      rtPayload = await rtResp.json();
    }

    const unit = rtPayload.unit || (m === "CN" ? "亿元" : "百万美元");
    const rawItems = [...(rtPayload[sc] || [])];
    const itemsDesc = rawItems.sort((a, b) => (b.net_flow || 0) - (a.net_flow || 0));
    const inflows = itemsDesc.filter((x) => (x.net_flow || 0) >= 0).slice(0, nEach);
    const outflows = [...itemsDesc].reverse().filter((x) => (x.net_flow || 0) < 0).slice(0, nEach);

    const seen = new Set();
    const targets = [];
    for (const item of inflows) {
      const k = String(item.code || item.name);
      if (!seen.has(k)) {
        seen.add(k);
        targets.push({ item, direction: "inflow" });
      }
    }
    for (const item of outflows) {
      const k = String(item.code || item.name);
      if (!seen.has(k)) {
        seen.add(k);
        targets.push({ item, direction: "outflow" });
      }
    }

    if (targets.length === 0) {
      const emptyPayload = {
        market: m,
        scope: sc,
        each: nEach,
        unit,
        trade_date: rtPayload?.session?.data_date || "",
        times: [],
        series: [],
        from_cache: false,
      };
      return jsonResponse(emptyPayload);
    }

    let builtList = [];
    if (m === "CN" && (sc === "industries" || sc === "concepts")) {
      if (sc === "concepts") {
        await ensureThsConceptBulkMap(env);
      }
      const qcodeByTarget = new Map();
      const unresolved = [];
      for (const { item } of targets) {
        const tKey = String(item.code || item.name);
        const bcode = String(item.board_code || "");
        const name = String(item.name || "");
        if (bcode.startsWith("88")) {
          qcodeByTarget.set(tKey, bcode);
        } else if (sc === "concepts") {
          const qc =
            (bcode && THS_CONCEPT_QUOTE_MAP.get(bcode)) ||
            (name && THS_CONCEPT_NAME_MAP.get(name)) ||
            "";
          if (qc) {
            qcodeByTarget.set(tKey, qc);
          } else if (bcode && unresolved.length < 18) {
            unresolved.push({ tKey, bcode, name });
          }
        }
      }
      if (unresolved.length > 0) {
        await Promise.all(
          unresolved.map(async ({ tKey, bcode, name }) => {
            const qc = await resolveThsConceptQuoteCode(bcode, name);
            if (qc) qcodeByTarget.set(tKey, qc);
          })
        );
      }
      const inQcodes = [];
      const outQcodes = [];
      for (const { item, direction } of targets) {
        const tKey = String(item.code || item.name);
        const qc = qcodeByTarget.get(tKey) || "";
        if (!qc) continue;
        if (direction === "outflow") outQcodes.push(qc);
        else inQcodes.push(qc);
      }
      const interleavedQcodes = [];
      const maxDirLen = Math.max(inQcodes.length, outQcodes.length);
      for (let i = 0; i < maxDirLen; i++) {
        if (i < inQcodes.length) interleavedQcodes.push(inQcodes[i]);
        if (i < outQcodes.length) interleavedQcodes.push(outQcodes[i]);
      }
      const batchMap = await fetchThsBoardsIntradayBatch(interleavedQcodes);
      for (const { item, direction } of targets) {
        const tKey = String(item.code || item.name);
        const qc = qcodeByTarget.get(tKey) || "";
        const res = qc ? batchMap.get(qc) : null;
        if (!res || !res.points || res.points.length === 0) continue;
        const targetFlow = Number(item.net_flow || 0);
        const fullCurve = buildAnchoredIntradayCurve(res.points, targetFlow, res.preClose);
        const sampled = fullCurve.filter((_, idx) => idx % 2 === 0 || idx === fullCurve.length - 1);
        builtList.push({
          code: tKey,
          name: String(item.name || ""),
          direction,
          net_flow: round2(targetFlow),
          pct_chg: round2(Number(item.pct_chg || 0)),
          tradeDate: res.tradeDate,
          curve: sampled,
        });
      }
    } else {
      const universe = await getCachedUniverse(env, nowSec);
      const cnExchangeMap = Object.fromEntries(
        (universe?.CN?.etfs || []).map((e) => [String(e.code), String(e.exchange || "")])
      );
      const allowFallback = targets.length <= 24;
      const builtRaw = await Promise.all(
        targets.map(async ({ item, direction }) => {
          const targetFlow = Number(item.net_flow || 0);
          const code = String(item.code || "");
          const res =
            m === "CN"
              ? await fetchCnEtfIntraday(code, cnExchangeMap[code] || "", allowFallback)
              : await fetchUsIntraday(code);
          if (!res.points || res.points.length === 0) return null;
          const curve = buildAnchoredIntradayCurve(res.points, targetFlow, res.preClose);
          return {
            code: String(item.code || item.name),
            name: String(item.name || ""),
            direction,
            net_flow: round2(targetFlow),
            pct_chg: round2(Number(item.pct_chg || 0)),
            tradeDate: res.tradeDate,
            curve,
          };
        })
      );
      builtList = builtRaw.filter((x) => x && x.curve && x.curve.length > 0);
    }

    const timeSet = new Set();
    for (const s of builtList) {
      for (const pt of s.curve) timeSet.add(pt.time);
    }
    const allTimes = [...timeSet].sort();
    const tradeDate =
      builtList.find((s) => s.tradeDate)?.tradeDate || rtPayload?.session?.data_date || "";

    const seriesOut = builtList.map((s) => {
      const valMap = new Map(s.curve.map((pt) => [pt.time, pt.value]));
      const aligned = [];
      let lastVal = 0.0;
      for (const t of allTimes) {
        if (valMap.has(t)) lastVal = valMap.get(t);
        aligned.push(lastVal);
      }
      return {
        code: s.code,
        name: s.name,
        direction: s.direction,
        net_flow: s.net_flow,
        pct_chg: s.pct_chg,
        values: aligned,
      };
    });

    const writeTtl = computeIntradayCacheTtlSeconds(m);
    const expectedIn = inflows.length;
    const expectedOut = outflows.length;
    const actualIn = seriesOut.filter((s) => s.direction !== "outflow").length;
    const actualOut = seriesOut.filter((s) => s.direction === "outflow").length;
    const isHealthy =
      seriesOut.length > 0 &&
      (expectedIn === 0 || actualIn > 0) &&
      (expectedOut === 0 || actualOut > 0) &&
      seriesOut.length >= Math.max(1, Math.floor(targets.length * 0.75));

    if (!isHealthy && cachedEntry?.payload?.series?.length) {
      const prevSeries = cachedEntry.payload.series;
      const prevIn = prevSeries.filter((s) => s.direction !== "outflow").length;
      const prevOut = prevSeries.filter((s) => s.direction === "outflow").length;
      if (
        cachedEntry.payload.trade_date === tradeDate &&
        prevSeries.length > seriesOut.length &&
        (expectedIn === 0 || prevIn > 0) &&
        (expectedOut === 0 || prevOut > 0)
      ) {
        const fallbackPayload = { ...cachedEntry.payload, from_cache: true, cache_ttl: writeTtl };
        resolveIntraday(fallbackPayload);
        return jsonResponse(fallbackPayload);
      }
    }

    const payload = {
      market: m,
      scope: sc,
      each: nEach,
      unit,
      trade_date: tradeDate,
      times: allTimes,
      series: seriesOut,
      cache_ttl: writeTtl,
      from_cache: false,
    };

    const payloadJson = JSON.stringify(payload);
    if (isHealthy) {
      const entryTs = Date.now() / 1000;
      const entry = { ts: entryTs, ttl: writeTtl, payload };
      EDGE_MEM_CACHE.set(memKey, entry);
      if (edgeCache && cacheKeyUrl) {
        const cacheResp = new Response(`{"ts":${entryTs},"ttl":${writeTtl},"payload":${payloadJson}}`, {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": `public, max-age=${writeTtl}`,
          },
        });
        const putPromise = edgeCache
          .put(new Request(cacheKeyUrl, { method: "GET" }), cacheResp)
          .catch(() => {});
        if (ctx?.waitUntil) ctx.waitUntil(putPromise);
      }
    }
    return new Response(payloadJson, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  } catch (err) {
    if (cachedEntry?.payload) {
      return jsonResponse({ ...cachedEntry.payload, from_cache: true });
    }
    throw err;
  }
}

const EN_SEO_HEAD = `<!-- SEO_HEAD_START -->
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
  <!-- SEO_HEAD_END -->`;

const EN_SEO_FAQ = `<!-- SEO_FAQ_START -->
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
    <!-- SEO_FAQ_END -->`;

function localizeIndexHtmlToEn(rawHtml) {
  let html = rawHtml
    .replace('<html lang="zh-CN">', '<html lang="en" data-lang="en">')
    .replace(/>天台ETF资金流<\/h1>/, ">Rooftop ETF Flow</h1>")
    .replace(
      /<button type="button" class="seg-btn active" data-lang="zh">中文<\/button>\s*<button type="button" class="seg-btn" data-lang="en">EN<\/button>/,
      '<button type="button" class="seg-btn" data-lang="zh">中文</button>\n          <button type="button" class="seg-btn active" data-lang="en">EN</button>'
    )
    .replace(
      /<!-- SEO_HEAD_START -->[\s\S]*?<!-- SEO_HEAD_END -->/,
      EN_SEO_HEAD
    )
    .replace(
      /<!-- SEO_FAQ_START -->[\s\S]*?<!-- SEO_FAQ_END -->/,
      EN_SEO_FAQ
    )
    .replace(
      /<span data-i18n="footer_text">[\s\S]*?<\/span>/,
      `<span data-i18n="footer_text">Rooftop ETF Flow v${APP_VERSION} · Post-Market Shares: SSE / SZSE / ETFdb · Intraday Flow: Public Quote APIs + Model Estimates · Auto-sync 08:40 / 17:30 / 21:00 BJT</span>`
    );
  return html;
}

async function serveStaticAsset(assetPath, request, env, options = {}) {
  const url = new URL(request.url);
  const { lang = "zh" } = options;
  let resp = null;
  if (env.ASSETS) {
    try {
      const candidate = await env.ASSETS.fetch(new Request(new URL(assetPath, url), request));
      if (candidate.ok) resp = candidate;
    } catch {
      resp = null;
    }
  }

  let bodyText = null;
  if (!resp && env.ETF_KV) {
    bodyText = await env.ETF_KV.get(`asset:${assetPath}`);
  }

  if (!resp && bodyText === null) {
    return new Response("Not Found", { status: 404 });
  }

  const ext = assetPath.split(".").pop()?.toLowerCase();
  const contentType =
    ext === "html"
      ? "text/html; charset=utf-8"
      : ext === "css"
        ? "text/css; charset=utf-8"
        : ext === "js"
          ? "application/javascript; charset=utf-8"
          : "application/octet-stream";

  const headers = new Headers(resp ? resp.headers : undefined);
  headers.set("Content-Type", contentType);
  if (url.hostname.endsWith(".workers.dev")) {
    headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  if (assetPath === "/index.html") {
    headers.set("Cache-Control", "no-cache, must-revalidate");
    headers.set("Content-Language", lang === "en" ? "en" : "zh-CN");
    if (lang === "en") {
      const rawHtml = resp ? await resp.text() : bodyText;
      return new Response(localizeIndexHtmlToEn(rawHtml), { status: 200, headers });
    }
  }
  return new Response(resp ? resp.body : bodyText, { status: 200, headers });
}

async function serveBinaryAsset(assetPath, contentType, request, env) {
  const url = new URL(request.url);
  let resp = null;
  if (env.ASSETS) {
    try {
      const candidate = await env.ASSETS.fetch(new Request(new URL(assetPath, url), request));
      if (candidate.ok) resp = candidate;
    } catch {
      resp = null;
    }
  }
  let binBuf = null;
  if (!resp && env.ETF_KV) {
    binBuf = await env.ETF_KV.get(`asset_bin:${assetPath}`, "arrayBuffer");
  }
  if (!resp && !binBuf) {
    return new Response("Not Found", { status: 404 });
  }
  const headers = new Headers(resp ? resp.headers : undefined);
  headers.set("Content-Type", contentType);
  headers.set("Cache-Control", "public, max-age=604800");
  if (url.hostname.endsWith(".workers.dev")) {
    headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return new Response(resp ? resp.body : binBuf, { status: 200, headers });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname, searchParams } = url;

    if (url.hostname === AD_FRAME_HOST) {
      return handleAdFrameHost(request);
    }

    if (request.method === "GET" && pathname === "/robots.txt") {
      if (url.hostname.endsWith(".workers.dev")) {
        return new Response("User-agent: *\nDisallow: /\n", {
          status: 200,
          headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
        });
      }
      const robotsTxt = [
        "User-agent: *",
        "Allow: /",
        "Allow: /en/",
        "Allow: /static/",
        "Allow: /og-card.png",
        "Allow: /og-card-en.png",
        "Allow: /api/v1/etf-flow/dashboard",
        "Allow: /api/v1/etf-flow/realtime",
        "Allow: /api/v1/etf-flow/report",
        "Disallow: /api/v1/etf-flow/realtime/intraday",
        "Disallow: /api/",
        "",
        "Sitemap: https://flow.rooftopquant.com/sitemap.xml",
        "",
      ].join("\n");
      return new Response(robotsTxt, {
        status: 200,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=86400" },
      });
    }

    if (request.method === "GET" && pathname === "/sitemap.xml") {
      let lastmod = getZonedNowParts("Asia/Shanghai").todayLocal;
      if (env.ETF_KV) {
        try {
          const st = await env.ETF_KV.get("sync_status", "json");
          const d = st?.CN?.latest_flow_date || st?.US?.latest_flow_date || "";
          if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
            lastmod = d;
          }
        } catch {
          // Fallback to todayLocal
        }
      }
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
  <url>
    <loc>https://flow.rooftopquant.com/</loc>
    <xhtml:link rel="alternate" hreflang="zh-CN" href="https://flow.rooftopquant.com/" />
    <xhtml:link rel="alternate" hreflang="en" href="https://flow.rooftopquant.com/en/" />
    <xhtml:link rel="alternate" hreflang="x-default" href="https://flow.rooftopquant.com/" />
    <lastmod>${lastmod}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>https://flow.rooftopquant.com/en/</loc>
    <xhtml:link rel="alternate" hreflang="zh-CN" href="https://flow.rooftopquant.com/" />
    <xhtml:link rel="alternate" hreflang="en" href="https://flow.rooftopquant.com/en/" />
    <xhtml:link rel="alternate" hreflang="x-default" href="https://flow.rooftopquant.com/" />
    <lastmod>${lastmod}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.9</priority>
  </url>
</urlset>
`;
      const headers = {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
      };
      if (url.hostname.endsWith(".workers.dev")) {
        headers["X-Robots-Tag"] = "noindex, nofollow";
      }
      return new Response(xml, { status: 200, headers });
    }

    if (request.method === "GET" && pathname === "/og-card.png") {
      return serveBinaryAsset("/og-card.png", "image/png", request, env);
    }

    if (request.method === "GET" && pathname === "/og-card-en.png") {
      return serveBinaryAsset("/og-card-en.png", "image/png", request, env);
    }

    if (request.method === "GET" && pathname === "/en") {
      const target = new URL("/en/" + (url.search || ""), url.origin);
      return Response.redirect(target.toString(), 301);
    }

    if (request.method === "GET" && (pathname === "/en/" || pathname === "/en/index.html")) {
      return serveStaticAsset("/index.html", request, env, { lang: "en" });
    }

    if (request.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
      return serveStaticAsset("/index.html", request, env, { lang: "zh" });
    }

    if (request.method === "GET" && pathname.startsWith("/static/")) {
      const subPath = pathname.slice("/static".length);
      if (!subPath || subPath.includes("..")) {
        return new Response("Bad Request", { status: 400 });
      }
      return serveStaticAsset(subPath, request, env);
    }

    if (request.method === "GET" && pathname === "/api/health") {
      return jsonResponse({
        status: "ok",
        version: APP_VERSION,
        runtime: "cloudflare-workers",
        admin_protected: Boolean(String(env.ROOFTOP_ADMIN_TOKEN || "").trim()),
      });
    }

    if (request.method === "GET" && pathname === "/api/v1/etf-flow/dashboard") {
      const market = (searchParams.get("market") || "CN").toUpperCase() === "US" ? "US" : "CN";
      const rawPeriod = searchParams.get("period") || "5d";
      const period = ["1d", "5d", "20d", "60d"].includes(rawPeriod) ? rawPeriod : "5d";
      const raw = await env.ETF_KV.get(`dash:${market}:${period}`);
      if (!raw) {
        return jsonResponse({ detail: "盘后快照尚未同步，请等待 GitHub Actions 同步完成" }, 503);
      }
      return new Response(raw, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "X-Robots-Tag": "noindex, nofollow",
        },
      });
    }

    if (request.method === "GET" && pathname === "/api/v1/etf-flow/national-team/history") {
      const raw = await env.ETF_KV.get("nt_history");
      if (!raw) {
        return jsonResponse({ detail: "国家队长周期数据尚未同步，请稍后刷新重试" }, 503);
      }
      return new Response(raw, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "public, max-age=300",
          "X-Robots-Tag": "noindex, nofollow",
        },
      });
    }

    if (request.method === "GET" && pathname === "/api/v1/etf-flow/history/cn-all") {
      const raw = await env.ETF_KV.get("cn_all_history");
      if (!raw) {
        return jsonResponse({ detail: "A股全市场长周期数据尚未同步，请稍后刷新重试" }, 503);
      }
      return new Response(raw, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "public, max-age=300",
          "X-Robots-Tag": "noindex, nofollow",
        },
      });
    }

    if (request.method === "GET" && pathname === "/api/v1/etf-flow/realtime") {
      const market = (searchParams.get("market") || "CN").toUpperCase();
      const force = searchParams.get("force") === "true";
      return handleRealtime(market, force, env, ctx, url.origin);
    }

    if (request.method === "GET" && pathname === "/api/v1/etf-flow/realtime/intraday") {
      const market = (searchParams.get("market") || "CN").toUpperCase();
      const rawScope = (searchParams.get("scope") || "industries").toLowerCase();
      const each = Number(searchParams.get("each") || 10);
      const force = searchParams.get("force") === "true";
      return handleRealtimeIntraday(market, rawScope, each, force, env, ctx, url.origin);
    }

    if (request.method === "GET" && pathname.startsWith("/api/v1/etf-flow/etf/")) {
      const parts = pathname.slice("/api/v1/etf-flow/etf/".length).split("/");
      if (parts.length !== 2) return jsonResponse({ detail: "Invalid ETF path" }, 400);
      const market = parts[0].toUpperCase() === "US" ? "US" : "CN";
      const code = decodeURIComponent(parts[1]).toUpperCase();
      const detailsMap = await env.ETF_KV.get(`etfs:${market}`, "json");
      const item = detailsMap?.[code];
      if (!item) {
        return jsonResponse({ detail: `ETF ${market}:${code} not found` }, 404);
      }
      return jsonResponse(item);
    }

    if (request.method === "GET" && pathname === "/api/v1/etf-flow/universe") {
      const raw = await env.ETF_KV.get("universe");
      return new Response(raw || '{"CN":{},"US":{}}', {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "X-Robots-Tag": "noindex, nofollow",
        },
      });
    }

    if (request.method === "GET" && pathname === "/api/v1/etf-flow/sync/status") {
      const raw = await env.ETF_KV.get("sync_status");
      return new Response(raw || '{"running":false}', {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "X-Robots-Tag": "noindex, nofollow",
        },
      });
    }

    if (request.method === "GET" && pathname === "/api/v1/etf-flow/report") {
      const content = (await env.ETF_KV.get("report")) || "";
      return jsonResponse({
        path: "cloudflare-kv://docs/reports/latest_analysis_report.md",
        content,
      });
    }

    if (request.method === "GET" && pathname === "/api/v1/etf-flow/report/download") {
      const content = (await env.ETF_KV.get("report")) || "";
      return new Response(content, {
        status: 200,
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": "attachment; filename=rooftop_etf_flow_report.md",
          "X-Robots-Tag": "noindex, nofollow",
        },
      });
    }

    if (request.method === "POST" && pathname === "/api/v1/etf-flow/sync") {
      if (!(await verifyAdminToken(request, env))) {
        return jsonResponse({ detail: "管理员口令错误或未提供，请先输入口令后再执行此操作" }, 401);
      }
      const syncStatus = (await env.ETF_KV.get("sync_status", "json")) || {};
      if (env.GITHUB_PAT && env.GITHUB_REPO) {
        const ghResp = await fetch(
          `https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/sync-postmarket.yml/dispatches`,
          {
            method: "POST",
            headers: {
              Accept: "application/vnd.github+json",
              Authorization: `Bearer ${env.GITHUB_PAT}`,
              "User-Agent": "rooftop-etf-flow-worker",
              "X-GitHub-Api-Version": "2022-11-28",
            },
            body: JSON.stringify({ ref: "main", inputs: { days: "30" } }),
          }
        );
        if (ghResp.ok) {
          return jsonResponse({
            status: "dispatched",
            message: "已触发 GitHub Actions 云端同步，约 1~2 分钟后刷新页面即可看到最新份额数据",
            results: syncStatus.results || { CN: syncStatus.CN, US: syncStatus.US },
          });
        }
      }
      return jsonResponse({
        status: "ok",
        mode: "kv_snapshot",
        message: "公网盘后数据由 GitHub Actions 按 08:40 / 17:30 / 21:00 自动更新，当前已加载最新云端快照",
        results: syncStatus.results || { CN: syncStatus.CN, US: syncStatus.US },
      });
    }

    if (request.method === "POST" && pathname === "/api/v1/etf-flow/admin/kv-seed") {
      if (!(await verifyAdminToken(request, env))) {
        return jsonResponse({ detail: "管理员口令错误或未提供" }, 401);
      }
      let body = null;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ detail: "Invalid JSON body" }, 400);
      }
      const items = Array.isArray(body?.items) ? body.items : [];
      const allowedExact = new Set(["universe", "sync_status", "report", "ths_concept_map", "nt_history", "cn_all_history"]);
      const allowedPrefixes = ["dash:", "etfs:", "asset:/"];
      let written = 0;
      for (const it of items) {
        const k = String(it?.key || "");
        const v = typeof it?.value === "string" ? it.value : "";
        const ok =
          allowedExact.has(k) || allowedPrefixes.some((pfx) => k.startsWith(pfx));
        if (!ok || !v) continue;
        await env.ETF_KV.put(k, v);
        written++;
      }
      return jsonResponse({ status: "ok", written });
    }

    if (request.method === "POST" && pathname === "/api/v1/etf-flow/universe/add") {
      if (!(await verifyAdminToken(request, env))) {
        return jsonResponse({ detail: "管理员口令错误或未提供，请先输入口令后再执行此操作" }, 401);
      }
      return jsonResponse(
        {
          detail:
            "公网边缘版暂不支持直接回写代码仓库配置，请在本地或 GitHub 更新 config/etf_universe.json 后推送 main 自动部署。",
        },
        501
      );
    }

    return jsonResponse({ detail: "Not Found" }, 404);
  },
};
