// 데이터 요청은 전부 이 파일에서만 한다.
// PC/폰 차이도 여기서만 처리한다.
//  - PC: 같은 주소의 FastAPI 서버(/api/...)를 거친다.
//  - 폰: CapacitorHttp(네이티브 HTTP)로 업비트를 직접 부른다. 브라우저 fetch로 업비트 직접 호출 금지.

const Api = (() => {
  const PER_REQUEST = 200; // 업비트 요청당 최대 캔들 수

  // 폰(Capacitor 앱)인지. 폰에서는 PC 서버가 없으므로 업비트를 네이티브 HTTP로 직접 부른다.
  const isNative = !!window.Capacitor?.isNativePlatform?.();
  let lastRemaining = ""; // 업비트 Remaining-Req 헤더 (폰에서 group이 origin이 아닌지 확인용)

  async function get(path, params = {}) {
    if (isNative) return nativeGet(path, params);
    const q = new URLSearchParams(params);
    const r = await fetch(`/api/${path}?${q}`);
    if (!r.ok) throw new Error(`조회 실패 (${r.status}): ${await r.text()}`);
    return r.json();
  }

  // ---------- 폰: CapacitorHttp(네이티브)로 업비트 직접 조회 ----------
  // PC 서버(server/main.py)와 같은 규칙: 요청을 한 줄로 세우고, 시세 조회는 약 0.11초 간격,
  // 429(요청 초과)나 연결 실패면 잠시 기다린 뒤 최대 6번 재시도한다.
  // WebView의 fetch는 Origin 헤더가 붙어 10초 1회로 제한되므로 절대 쓰지 않는다.
  const UPBIT = "https://api.upbit.com/v1";
  const UNITS = { "15m": "candles/minutes/15", "1h": "candles/minutes/60", "4h": "candles/minutes/240", "1d": "candles/days" };
  const TRIES = 6;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let queue = Promise.resolve();

  function nativeGet(path, params) {
    let upPath, upParams, filter = (d) => d;
    if (path === "candles") {
      if (!UNITS[params.unit]) throw new Error(`지원하지 않는 봉: ${params.unit}`);
      upPath = UNITS[params.unit];
      upParams = { market: params.market, count: String(params.count ?? 200) };
      if (params.to) upParams.to = params.to;
    } else if (path === "markets") {
      upPath = "market/all";
      upParams = { isDetails: "false" };
      filter = (d) => d.filter((m) => m.market.startsWith("KRW-"));
    } else if (path === "tickers") {
      upPath = "ticker";
      upParams = { markets: params.markets };
    } else if (path.startsWith("kr/") || path.startsWith("us/")) {
      return naverNative(path, params);
    } else throw new Error(`알 수 없는 요청: ${path}`);
    const job = queue.then(() => upbitNative(upPath, upParams)).then(filter);
    queue = job.catch(() => {}); // 실패해도 다음 요청은 계속
    return job;
  }

  async function upbitNative(path, params) {
    const http = window.Capacitor.Plugins.CapacitorHttp;
    for (let attempt = 1; attempt <= TRIES; attempt++) {
      let r;
      try {
        r = await http.request({ method: "GET", url: `${UPBIT}/${path}`, params,
          headers: { Accept: "application/json" }, connectTimeout: 3000, readTimeout: 10000 });
      } catch (e) {
        await sleep(500); // 연결 실패: 다시 시도
        continue;
      }
      if (r.status === 429) { await sleep(500 * attempt); continue; }
      const h = Object.fromEntries(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
      if (h["remaining-req"]) lastRemaining = h["remaining-req"];
      await sleep(110); // 시세 조회는 초당 약 10회 제한
      if (r.status !== 200) throw new Error(`조회 실패 (${r.status}): ${JSON.stringify(r.data).slice(0, 200)}`);
      return typeof r.data === "string" ? JSON.parse(r.data) : r.data;
    }
    throw new Error("업비트 연결 실패 또는 요청 제한 초과 (재시도 후에도 실패)");
  }

  // 폰: 네이버 금융 모바일도 네이티브 HTTP로 직접 (PC 서버의 /api/kr/... 와 같은 결과)
  let naverQueue = Promise.resolve();
  function naverNative(path, params) {
    const N = "https://m.stock.naver.com/api";
    const [url, q, headers] = {
      "kr/candles": () => [`https://api.stock.naver.com/chart/domestic/item/${params.code}/${params.unit ?? "day"}`,
        { startDateTime: params.start, endDateTime: params.end }],
      "kr/index": () => [`https://api.stock.naver.com/chart/domestic/index/${params.code}/day`,
        { startDateTime: params.start, endDateTime: params.end }],
      "kr/search": () => ["https://ac.stock.naver.com/ac", { q: params.q, target: "stock" }],
      "us/chart": () => [`https://query1.finance.yahoo.com/v8/finance/chart/${params.symbol}`, { interval: params.interval ?? "1d", range: params.range ?? "1y" }],
      "kr/basic": () => [`${N}/stock/${params.code}/basic`, {}],
      "kr/company": () => params.kind === "research" ? [`${N}/research/stock/${params.code}`, { pageSize: "20" }]
        : [`${N}/stock/${params.code}/${params.kind === "integration" ? "integration" : `finance/${params.kind}`}`, {}],
      "kr/stocks": () => [`${N}/stocks/marketValue/${params.market}`, { page: String(params.page ?? 1), pageSize: String(params.size ?? 100) }],
      "kr/trend": () => [`${N}/stock/${params.code}/trend`, { pageSize: String(params.size ?? 20) }],
      "kr/industries": () => [`${N}/stocks/industry`, { page: "1", pageSize: "100" }],
      "kr/industry": () => [`${N}/stocks/industry/${params.no}`, { page: String(params.page ?? 1), pageSize: "100" }],
      "kr/idx": () => [`${N}/index/${params.code}/${params.kind}`, params.kind === "price"
        ? { pageSize: String(params.size ?? 20), page: String(params.page ?? 1) } : params.bizdate ? { bizdate: params.bizdate } : {}],
      "kr/daum": () => {
        const D = "https://m.finance.daum.net/api", h = { Referer: "https://m.finance.daum.net/" };
        const pg = { page: String(params.page ?? 1), perPage: String(params.size ?? 20), pagination: "true" };
        if (params.kind === "masters") return [`${D}/futures/masters`, {}, h];
        if (params.kind === "futdays") return [`${D}/future/${params.code}/days`, pg, h];
        return [`${D}/market_index/days`, { market: params.kind === "kosdaqdays" ? "KOSDAQ" : "KOSPI", ...pg }, h];
      },
    }[path]?.() ?? [];
    if (!url) throw new Error(`알 수 없는 요청: ${path}`);
    const job = naverQueue.then(async () => {
      const http = window.Capacitor.Plugins.CapacitorHttp;
      for (let attempt = 1; attempt <= 3; attempt++) {
        let r;
        try { r = await http.request({ method: "GET", url, params: q, headers: headers ?? {}, connectTimeout: 3000, readTimeout: 10000 }); }
        catch { await sleep(500); continue; }
        await sleep(50);
        if (r.status === 429) { await sleep(1000 * attempt); continue; }
        if (r.status !== 200) throw new Error(`네이버 조회 실패 (${r.status})`);
        return typeof r.data === "string" ? JSON.parse(r.data) : r.data;
      }
      throw new Error("네이버 연결 실패 (재시도 후에도 실패)");
    });
    naverQueue = job.catch(() => {});
    return job;
  }

  // 폰에서만: 상태 줄에 붙일 업비트 요청 그룹 (예: " · 그룹 candles"). origin이면 경고.
  function groupNote() {
    if (!isNative || !lastRemaining) return "";
    const g = /group=([^;]+)/.exec(lastRemaining)?.[1] ?? "?";
    return g === "origin" ? ` · ⚠ 그룹 origin (10초 1회 제한)` : ` · 그룹 ${g}`;
  }

  // KRW 마켓 목록: [{ market, korean_name, english_name }]
  async function getMarkets() {
    return get("markets");
  }

  // 현재가: [{ market, price, changeRate, value24h }]
  async function getTickers(markets) {
    const rows = await get("tickers", { markets: markets.join(",") });
    return rows.map((t) => ({
      market: t.market,
      price: t.trade_price,
      changeRate: t.signed_change_rate, // 전일 종가 대비 (0.012 = +1.2%)
      value24h: t.acc_trade_price_24h,
    }));
  }

  // 최근 count개(200 이하). 결과는 오래된 것 -> 최신 순.
  async function getRecentCandles(market, unit, count) {
    if (isStock(market)) return krCandles(market, unit, count);
    const page = await get("candles", { market, unit, count: String(count) });
    return page.map(toBar).sort((a, b) => a.time - b.time);
  }

  // 특정 시각(toMs, 실제 시각 ms) 이전의 count개(200 이하). 결과는 오래된 것 -> 최신 순.
  async function getCandlesBefore(market, unit, count, toMs) {
    const to = new Date(toMs).toISOString().slice(0, 19) + "Z";
    const page = await get("candles", { market, unit, count: String(count), to });
    return page.map(toBar).sort((a, b) => a.time - b.time);
  }

  // total개를 200개씩 나눠 받아 이어 붙인다. 결과는 오래된 것 -> 최신 순.
  async function getCandles(market, unit, total = 600) {
    if (isStock(market)) return krCandles(market, unit, total);
    const byTime = new Map();
    let to = null;
    while (byTime.size < total) {
      const need = Math.min(PER_REQUEST, total - byTime.size);
      const params = { market, unit, count: String(need) };
      if (to) params.to = to;
      const page = await get("candles", params);
      if (!page.length) break;
      for (const c of page) byTime.set(c.candle_date_time_utc, c);
      // 업비트는 최신 -> 과거 순으로 준다. 가장 오래된 봉 시각이 다음 요청의 끝(제외).
      to = page[page.length - 1].candle_date_time_utc + "Z";
      if (page.length < need) break; // 상장 초기까지 다 받음
    }
    return [...byTime.values()].map(toBar).sort((a, b) => a.time - b.time);
  }

  // 차트는 UTC로 그리므로, 한국 시간 문자열을 그대로 UTC처럼 넣어 한국 시간으로 보이게 한다.
  function toBar(c) {
    return {
      time: Date.parse(c.candle_date_time_kst + "Z") / 1000,
      open: c.opening_price,
      high: c.high_price,
      low: c.low_price,
      close: c.trade_price,
      volume: c.candle_acc_trade_volume,
      value: c.candle_acc_trade_price,
    };
  }

  // ---------- 국내주식 (네이버 금융, 키 없음) ----------
  const num = (s) => (s == null || s === "N/A" ? null : Number(String(s).replace(/[,+%]/g, "")));

  // 시가총액 순 종목 목록 (ETF 등은 빼고 일반 주식만). market: "KOSPI" | "KOSDAQ"
  async function getKrStocks(market, size = 100) {
    const j = await get("kr/stocks", { market, page: "1", size: String(size) });
    return {
      marketStatus: j.marketStatus, // "OPEN" | "CLOSE" 등
      stocks: (j.stocks ?? []).filter((s) => s.stockEndType === "stock").map((s) => ({
        code: s.itemCode, name: s.stockName, market,
        price: num(s.closePriceRaw ?? s.closePrice),
        changeRate: num(s.fluctuationsRatio) / 100,
        value: num(s.accumulatedTradingValueRaw), // 오늘 거래대금 (원)
        tradedAt: s.localTradedAt,
      })),
    };
  }

  // 날짜별 순매수 수량 (주). 결과는 최신 날짜가 먼저.
  async function getKrTrend(code, size = 20) {
    const rows = await get("kr/trend", { code, size: String(size) });
    return rows.map((r) => ({
      date: r.bizdate, // "20261203"
      foreign: num(r.foreignerPureBuyQuant),
      organ: num(r.organPureBuyQuant), // 기관 합계 (연기금 포함, 구분 없음)
      individual: num(r.individualPureBuyQuant),
      volume: num(r.accumulatedTradingVolume),
      close: num(r.closePrice),
      foreignHold: num(r.foreignerHoldRatio),
    }));
  }

  // 장중 수급 기록 (PC 서버가 5분마다 쌓은 것). 폰에는 서버가 없어 못 본다.
  async function getKrIntraday(date = "") {
    if (isNative) throw new Error("장중 수급 기록은 PC 서버(run.bat)가 쌓습니다. 폰에서는 볼 수 없어요");
    return get("kr/intraday", date ? { date } : {});
  }

  // 업종(섹터) 목록: [{ no, name, changeRate(0.0138=+1.38%), rise, fall, total }]
  async function getKrIndustries() {
    const j = await get("kr/industries");
    return (j.groups ?? []).map((g) => ({ no: g.no, name: g.name, changeRate: num(g.changeRate) / 100,
      rise: g.riseCount, fall: g.fallCount, total: g.totalCount }));
  }

  // 업종에 속한 종목 전부 + 시가총액·오늘 등락 (시장 지도용, 코넥스 제외). 100개씩 나눠 받음
  async function getKrIndustryStocks(no) {
    const out = [];
    for (let page = 1; page <= 20; page++) {
      const j = await get("kr/industry", { no: String(no), page: String(page) });
      const s = j.stocks ?? [];
      for (const x of s) {
        if (x.stockEndType !== "stock") continue;
        out.push({ code: x.itemCode, name: x.stockName, price: num(x.closePriceRaw ?? x.closePrice),
          changeRate: num(x.fluctuationsRatio) / 100, mv: num(x.marketValueRaw) ?? 0,
          kr: x.sosok === "1" ? "KOSDAQ" : "KOSPI" });
      }
      if (s.length < 100 || page * 100 >= (j.totalCount ?? 0)) break;
    }
    return out;
  }

  // 업종에 속한 종목 코드 전부 (100개씩 나눠 받음)
  async function getKrIndustryCodes(no) {
    const codes = [];
    for (let page = 1; page <= 20; page++) {
      const j = await get("kr/industry", { no: String(no), page: String(page) });
      const s = j.stocks ?? [];
      codes.push(...s.map((x) => x.itemCode));
      if (s.length < 100 || codes.length >= (j.totalCount ?? 0)) break;
    }
    return codes;
  }

  // ---------- 국내주식 차트 (네이버, 수정주가) ----------
  // 주식은 market을 "KRX-005930"처럼 쓴다 (코인 "KRW-BTC"와 같은 모양이라 화면 코드를 그대로 쓴다).
  const isStock = (market) => market.startsWith("KRX-");
  const ymd = (d) => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
  const kstNow = () => new Date(Date.now() + 9 * 3600 * 1000); // 한국 시간을 UTC 필드로 읽는다

  // 주식 봉: 1d 일봉 / 1w 주봉 / 1h 60분봉. 한 번에 받는다 (휴장일이 있어 달력 날짜는 넉넉히).
  // 60분봉은 네이버가 최근 약 1주일치만 준다. 결과는 오래된 것 -> 최신, 진행 중인 봉 포함.
  const KR_UNITS = { "1d": ["day", 1.5], "1w": ["week", 7.5], "1h": ["minute60", 1] };
  const STOCK_UNITS = Object.keys(KR_UNITS);
  const krSrc = {}; // 주식 봉 출처 (봉마다): naver / yahoo / krx

  // 주식 1시간봉: 야후 (약 2년치, 정규장 09~14시 6개, 14시 봉은 마감까지 포함). 네이버는 최근 약 1주일뿐
  // 코스피 .KS / 코스닥 .KQ — 어느 쪽인지 모르면 차례로 시도하고 기기에 기억한다
  async function yahooHourly(code, count) {
    const range = count <= 30 ? "5d" : count <= 1400 ? "1y" : "730d";
    const known = JSON.parse(localStorage.getItem("yhSuffix") ?? "{}");
    const tries = known[code] ? [known[code]] : [".KS", ".KQ"];
    let lastErr;
    for (const suf of tries) {
      try {
        const j = await get("us/chart", { symbol: code + suf, range, interval: "60m" });
        const r = j?.chart?.result?.[0];
        if (!r?.timestamp?.length) throw new Error("야후 시세 없음");
        const q = r.indicators.quote[0], off = r.meta?.gmtoffset ?? 32400;
        const bars = [];
        r.timestamp.forEach((ts, i) => {
          const t = ts + off; // 한국 시간을 UTC 초로 (다른 봉과 같은 방식)
          if (t % 3600 !== 0) return; // 정각이 아닌 줄 = 방금 체결 표시(거래량 0)라 뺀다
          if ([q.open[i], q.high[i], q.low[i], q.close[i]].some((v) => v == null)) return;
          const v = q.volume[i] ?? 0;
          bars.push({ time: t, open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: v, value: q.close[i] * v });
        });
        if (!bars.length) throw new Error("야후 시세 없음");
        if (!known[code]) { known[code] = suf; localStorage.setItem("yhSuffix", JSON.stringify(known)); }
        return bars.slice(-count);
      } catch (e) { lastErr = e; }
    }
    throw lastErr;
  }

  // 주식 1시간봉 = 정규장 하루 6개 (09~14시, 14시 봉 = 14:00~마감).
  //  - 최근 약 1주일: 네이버 60분봉 (실시간). 그 이전: 야후 (약 2년, 20분가량 늦음)
  //  - 두 곳 모두 마감 30분(15:00~15:30, 종가 동시호가)이 14시 봉에 없거나(야후) 시간외와 섞여 있어(네이버 15시 이후 봉)
  //    끝난 날은 14시 봉을 그날 일봉으로 마무리한다: 종가 = 일봉 종가, 고가/저가 = 일봉이 더 넘었으면 일봉 값,
  //    거래량 += 일봉 거래량 − 09~14시 합 (일봉 거래량에 시간외가 조금 섞여 있어 대략값)
  async function krHourly(market, count) {
    const code = market.slice(4);
    const prevSource = krSrc["1h"];
    let src = "naver";
    const now = kstNow();
    const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / 1000;
    const todayDone = now.getUTCHours() * 60 + now.getUTCMinutes() >= 15 * 60 + 40;
    const dayOf = (t) => t - (t % 86400), hourOf = (t) => Math.floor((t % 86400) / 3600);
    let recent = [];
    try { recent = await krCandlesBase(market, "1h", 400); } catch { /* 네이버 60분봉이 안 되면 야후만 */ }
    // 정규장만: 16시 이후 버림. 15시 봉은 '오늘 장중'일 때만 14시 봉에 합치고, 끝난 날은 버린다(일봉으로 마무리)
    const reg = [];
    for (const b of recent) {
      const h = hourOf(b.time), day = dayOf(b.time);
      if (h < 9 || h >= 16) continue;
      if (h === 15) {
        if (day !== todayStart || todayDone) continue;
        const last = reg.at(-1);
        if (last && dayOf(last.time) === day && hourOf(last.time) === 14) {
          last.high = Math.max(last.high, b.high); last.low = Math.min(last.low, b.low); last.close = b.close;
          last.volume += b.volume; last.value += b.value;
          continue;
        }
        reg.push({ ...b, time: day + 14 * 3600 });
        continue;
      }
      reg.push({ ...b });
    }
    let older = [];
    if (count > 30 || !reg.length) {
      try {
        const yh = await yahooHourly(code, count);
        const first = reg.length ? dayOf(reg[0].time) : Infinity;
        older = yh.filter((b) => b.time < first && hourOf(b.time) >= 9 && hourOf(b.time) <= 14);
        src = "yahoo";
      } catch { src = "naver"; }
    } else src = prevSource === "yahoo" ? "yahoo" : "naver"; // 최근 몇 개만 다시 받을 때(갱신)는 출처 표시를 그대로
    const bars = [...older, ...reg];
    if (!bars.length) throw new Error("주식 1시간봉을 못 받음 (야후·네이버 모두 실패)");
    // 끝난 날을 일봉으로 마무리
    const nDays = new Set(bars.map((b) => dayOf(b.time))).size;
    let daily = [];
    try { daily = await krCandlesBase(market, "1d", nDays + 5); } catch { /* 일봉이 없으면 그대로 */ }
    const dmap = new Map(daily.map((d) => [dayOf(d.time), d]));
    const byDay = new Map();
    for (const b of bars) { const k = dayOf(b.time); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(b); }
    for (const [day, hs] of byDay) {
      const d = dmap.get(day);
      if (!d || (day === todayStart && !todayDone)) continue;
      const last = hs.at(-1);
      if (hourOf(last.time) !== 14) continue; // 14시 봉이 없는 날(반일장 등)은 건드리지 않음
      const maxH = Math.max(...hs.map((b) => b.high)), minL = Math.min(...hs.map((b) => b.low));
      const sumV = hs.reduce((a, b) => a + b.volume, 0);
      if (d.high > maxH) last.high = d.high;
      if (d.low < minL) last.low = d.low;
      last.close = d.close;
      last.high = Math.max(last.high, d.close); last.low = Math.min(last.low, d.close);
      last.volume += Math.max(0, d.volume - sumV);
      last.value = last.close * last.volume;
    }
    krSrc["1h"] = src;
    return bars.slice(-count);
  }

  async function krCandles(market, unit, count) {
    if (unit === "1h") return krHourly(market, count);
    return krCandlesBase(market, unit, count);
  }

  async function krCandlesBase(market, unit, count) {
    if (!KR_UNITS[unit]) throw new Error(`주식에서 지원하지 않는 봉: ${unit}`);
    const [kind, daysPerBar] = KR_UNITS[unit];
    const now = kstNow();
    const days = unit === "1h" ? 40 : Math.ceil(count * daysPerBar + 10);
    const from = new Date(now.getTime() - days * 86400 * 1000);
    let rows;
    try {
      rows = await get("kr/candles", { code: market.slice(4), unit: kind, start: `${ymd(from)}0000`, end: `${ymd(now)}2359` });
      krSrc[unit] = "naver";
    } catch (e) {
      // 네이버가 안 되면 일봉·주봉은 거래소 공식 시세(금융위원회 주식시세정보)로. 하루 늦고 수정주가가 아니다
      if (unit === "1h") throw e;
      const daily = await fscDaily(market.slice(4), unit === "1w" ? count * 5 + 10 : count, from, now);
      krSrc[unit] = "krx";
      return (unit === "1w" ? krWeekly(daily) : daily).slice(-count);
    }
    return rows.map((r) => {
      let time;
      if (unit === "1h") { // "20261204090000" = 그 시간 시작 (한국 시간)
        const t = r.localDateTime;
        time = Date.UTC(+t.slice(0, 4), +t.slice(4, 6) - 1, +t.slice(6, 8), +t.slice(8, 10), +t.slice(10, 12)) / 1000;
      } else {
        const d = r.localDate; // 일봉: 그날 / 주봉: 그 주의 마지막 거래일
        const day = Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), 9) / 1000;
        // 일봉은 코인 일봉과 같이 '그날 09:00'. 주봉은 그 주 월요일 09:00 (주마다 시각이 일정하도록)
        time = unit === "1w" ? day - ((new Date(day * 1000).getUTCDay() + 6) % 7) * 86400 : day;
      }
      const close = r.closePrice ?? r.currentPrice;
      return { time, open: r.openPrice, high: r.highPrice, low: r.lowPrice, close,
        volume: r.accumulatedTradingVolume, value: close * r.accumulatedTradingVolume }; // 거래대금은 대략값
    }).filter((b) => b.open > 0).sort((a, b) => a.time - b.time).slice(-count);
  }

  // 예비 출처: 금융위원회 주식시세정보 일봉 (거래소 공식, 영업일 다음 날 오후에 나옴, 수정주가 아님)

  async function fscDaily(code, count, from, now) {
    const items = await fscGet("price", { likeSrtnCd: code, beginBasDt: ymd(from), endBasDt: ymd(now), numOfRows: String(Math.min(3000, count + 50)) });
    const n = (v) => Number(v);
    return items.filter((x) => String(x.srtnCd).replace(/^A/, "") === code).map((x) => {
      const d = x.basDt;
      const close = n(x.clpr);
      return { time: Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), 9) / 1000,
        open: n(x.mkp), high: n(x.hipr), low: n(x.lopr), close, volume: n(x.trqu), value: n(x.trPrc) || close * n(x.trqu) };
    }).filter((b) => b.open > 0).sort((a, b) => a.time - b.time);
  }

  // 코스피·코스닥 지수 일봉 count개 (종목 일봉과 같은 모양, 오래된 것 -> 최신)
  // 미국 ETF 일봉 (야후): [{ time = 그 날짜 00:00 UTC 초, date "2026-12-03", close }], 마감된 날만
  // 아침 브리핑용: 지수·금리·환율·원자재 일봉 종가 (진행 중인 날 포함, 비어 있는 값은 뺌) + 지금 값.
  // 24시간 거래(환율·선물·비트코인)는 마지막 봉이 진행 중이다. 반환 { closes: [{ date, close }], price, time(ms) }
  async function getYahooDaily(symbol, range = "3mo") {
    const j = await get("us/chart", { symbol, range });
    const r = j?.chart?.result?.[0];
    if (!r?.timestamp) throw new Error(`시세 없음: ${symbol}`);
    const off = r.meta?.gmtoffset ?? 0, q = r.indicators.quote[0].close;
    const closes = [];
    r.timestamp.forEach((ts, i) => {
      if (q[i] == null) return;
      closes.push({ date: new Date((ts + off) * 1000).toISOString().slice(0, 10), close: q[i] });
    });
    return { closes, price: r.meta?.regularMarketPrice ?? closes.at(-1)?.close,
      time: (r.meta?.regularMarketTime ?? 0) * 1000 };
  }

  async function getUsDaily(symbol, range = "1y") {
    const j = await get("us/chart", { symbol, range });
    const r = j?.chart?.result?.[0];
    if (!r?.timestamp) throw new Error(`해외 시세 없음: ${symbol}`);
    const off = r.meta?.gmtoffset ?? -18000, closes = r.indicators.quote[0].close;
    const nowSec = Date.now() / 1000;
    const out = [];
    const last = r.timestamp.length - 1, m = r.meta ?? {};
    r.timestamp.forEach((ts, i) => {
      let c = closes[i];
      // 막 끝난 날은 일봉 종가가 비어 있고 meta에만 있을 때가 있다 (장 마감 뒤 시세 시각이면 그 값을 종가로)
      if (c == null && i === last && m.regularMarketPrice && m.regularMarketTime >= ts + 6.5 * 3600) c = m.regularMarketPrice;
      if (c == null) return;
      if (ts + 6.5 * 3600 > nowSec) return; // 미국 장이 아직 안 끝난 날 (09:30 + 6시간 30분)
      const d = new Date((ts + off) * 1000);
      out.push({ time: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 1000,
        date: d.toISOString().slice(0, 10), close: c });
    });
    return out;
  }

  // 관세청 품목별 수출 (월별). hs = HS 코드, start/end = "YYYYMM" (1년 이내).
  // 반환: [{ ym: "2026.10", exp: 달러 }] (10단위 세부 품목을 달별로 더함). 키: PC는 서버 파일, 폰은 기기 저장값
  // 관세청 XML 받기 (by = "item" 품목별 / "country" 품목별 국가별, 나라 안 정하면 전체 나라)
  async function krExportXml(hs, start, end, by) {
    let xml;
    if (isNative) {
      const raw = (JSON.parse(localStorage.getItem("dataGoKrKey") ?? "null") ?? "").trim();
      if (!raw) throw new Error("공공데이터포털 키 없음 (이 기기에 입력 필요)");
      let key = raw;
      try { key = decodeURIComponent(raw); } catch { /* 이미 풀린 키 */ }
      const r = await window.Capacitor.Plugins.CapacitorHttp.request({ method: "GET",
        url: by === "country" ? "https://apis.data.go.kr/1220000/nitemtrade/getNitemtradeList"
          : "https://apis.data.go.kr/1220000/Itemtrade/getItemtradeList",
        params: { serviceKey: key, strtYymm: start, endYymm: end, hsSgn: hs, numOfRows: "20000" },
        responseType: "text", connectTimeout: 5000, readTimeout: 60000 });
      xml = typeof r.data === "string" ? r.data : String(r.data);
    } else {
      xml = (await get("kr/export", { hs, start, end, by })).xml;
    }
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    const code = doc.querySelector("resultCode")?.textContent;
    if (code !== "00") throw new Error(`관세청 조회 실패: ${doc.querySelector("resultMsg, errMsg, returnAuthMsg")?.textContent ?? "응답 이상"}`);
    return doc;
  }
  async function getKrExport(hs, start, end) {
    const doc = await krExportXml(hs, start, end, "item");
    const sum = new Map();
    for (const it of doc.querySelectorAll("item")) {
      const ym = it.querySelector("year")?.textContent ?? "";
      if (!/^\d{4}\.\d{2}$/.test(ym)) continue; // '총계' 줄 제외
      sum.set(ym, (sum.get(ym) ?? 0) + Number(it.querySelector("expDlr")?.textContent ?? 0));
    }
    return [...sum].map(([ym, exp]) => ({ ym, exp })).sort((a, b) => a.ym.localeCompare(b.ym));
  }
  // 나라별 수출 합 (기간 전체): { "미국": 달러, ... } ('총계' 줄 제외)
  async function getKrExportByCountry(hs, start, end) {
    const doc = await krExportXml(hs, start, end, "country");
    const out = {};
    for (const it of doc.querySelectorAll("item")) {
      if (!/^\d{4}\.\d{2}$/.test(it.querySelector("year")?.textContent ?? "")) continue;
      const c = it.querySelector("statCdCntnKor1")?.textContent ?? "-";
      out[c] = (out[c] ?? 0) + Number(it.querySelector("expDlr")?.textContent ?? 0);
    }
    return out;
  }

  // 금융위원회 API (같은 공공데이터포털 키). op: "krx" 상장종목정보 / "summ" 요약 재무정보
  const FSC_URL = {
    krx: "https://apis.data.go.kr/1160100/GetKrxListedInfoService_V2/getItemInfo_V2", // V2: /service 없음
    summ: "https://apis.data.go.kr/1160100/service/GetFinaStatInfoService_V2/getSummFinaStat_V2",
    price: "https://apis.data.go.kr/1160100/GetStockSecuritiesInfoService_V2/getStockPriceInfo_V2", // V2: /service 없음
  };
  async function fscGet(op, params) {
    let j;
    if (isNative) {
      const raw = (JSON.parse(localStorage.getItem("dataGoKrKey") ?? "null") ?? "").trim();
      if (!raw) throw new Error("공공데이터포털 키 없음 (이 기기에 입력 필요)");
      let key = raw;
      try { key = decodeURIComponent(raw); } catch { /* 이미 풀린 키 */ }
      const r = await window.Capacitor.Plugins.CapacitorHttp.request({ method: "GET", url: FSC_URL[op],
        params: { numOfRows: "20", ...params, serviceKey: key, resultType: "json" }, connectTimeout: 5000, readTimeout: 30000 });
      j = typeof r.data === "string" ? JSON.parse(r.data) : r.data;
    } else {
      j = await get("kr/fsc", { op, ...params });
    }
    const err = j?.OpenAPI_ServiceResponse?.cmmMsgHeader?.returnAuthMsg;
    if (err) throw new Error(err);
    const items = j?.response?.body?.items?.item ?? [];
    return Array.isArray(items) ? items : [items];
  }
  // 연간 실적 (사업보고서 기준, 최근 3개 사업연도). 종목코드 → 법인등록번호는 기기에 저장, 결과는 7일 저장
  async function getKrFinance(code) {
    const cache = JSON.parse(localStorage.getItem("krFin") ?? "{}");
    if (cache[code] && Date.now() - cache[code].at < 7 * 86400 * 1000) return cache[code].data;
    const crnoMap = JSON.parse(localStorage.getItem("krCrno") ?? "{}");
    let crno = crnoMap[code];
    if (!crno) {
      let list;
      try { list = await fscGet("krx", { likeSrtnCd: code }); }
      catch (e) {
        if (/NOT_REGISTERED|등록되지 않은/.test(e.message)) throw new Error("'금융위원회_KRX상장종목정보'를 아직 못 씀: 활용신청이 필요하거나, 신청 직후라 반영을 기다리는 중 (보통 1~2시간)");
        throw e;
      }
      const it = list.find((x) => String(x.srtnCd).replace(/^A/, "") === code);
      crno = it?.crno;
      if (!crno) throw new Error("법인등록번호를 못 찾음");
      crnoMap[code] = crno;
      localStorage.setItem("krCrno", JSON.stringify(crnoMap));
    }
    const num = (v) => (v == null || v === "" ? null : Number(v));
    const y0 = kstNow().getUTCFullYear();
    const years = [];
    for (let y = y0; y >= y0 - 4 && years.length < 3; y--) {
      const items = await fscGet("summ", { crno, bizYear: String(y) });
      if (!items.length) continue;
      const pick = (dcd) => {
        const x = items.find((i) => i.fnclDcd === dcd);
        return x && { sale: num(x.enpSaleAmt), op: num(x.enpBzopPft), net: num(x.enpCrtmNpf), assets: num(x.enpTastAmt),
          debt: num(x.enpTdbtAmt), equity: num(x.enpTcptAmt), debtRatio: num(x.fnclDebtRto), basDt: x.basDt };
      };
      years.push({ year: y, con: pick("110"), sep: pick("120") });
    }
    const data = { crno, years };
    cache[code] = { at: Date.now(), data };
    localStorage.setItem("krFin", JSON.stringify(cache));
    return data;
  }

  // 시장 수급 (코스피): 외국인·기관 현물(다음, 원 → 억원), 코스피200 선물 투자자별 순매수(다음, 계약)·미결제약정,
  // 베이시스 = 선물 종가 − 코스피200 종가 (네이버, 끝난 날만), 오늘 프로그램 차익·비차익(네이버, 억원, 오늘 값만).
  // 선물 투자자별 값은 월물 구분 없는 코스피200 선물 전체 합. 미결제약정은 가까운 두 월물 합. 최신 날짜가 먼저.
  async function getMarketFlow(n = 10) {
    const num = (v) => typeof v === "number" ? v : Number(String(v ?? "").replace(/[,+]/g, "")) || 0;
    const masters = ((await get("kr/daum", { kind: "masters" })).data ?? []).slice(0, 2);
    const futs = [];
    for (const m of masters) {
      const rows = (await get("kr/daum", { kind: "futdays", code: m.symbolCode, size: String(n + 1) })).data ?? [];
      futs.push(new Map(rows.map((r) => [String(r.date).slice(0, 10), r])));
    }
    const kospi = ((await get("kr/daum", { kind: "kospidays", size: String(n + 1) })).data ?? []);
    const priceMap = async (code) => new Map((await get("kr/idx", { code, kind: "price", size: String(n + 1) }))
      .map((r) => [r.localTradedAt, num(r.closePrice)]));
    const fp = await priceMap("FUT"), kp = await priceMap("KPI200");
    const integ = await get("kr/idx", { code: "KOSPI", kind: "integration" });
    const now = kstNow();
    const today = now.toISOString().slice(0, 10), mins = now.getUTCHours() * 60 + now.getUTCMinutes();
    const rows = kospi.slice(0, n).map((k) => {
      const d = String(k.date).slice(0, 10);
      const f = futs.map((m) => m.get(d)).filter(Boolean);
      const futClose = fp.get(d), k200 = kp.get(d);
      const closed = d < today || mins >= 15 * 60 + 50; // 장중에는 선물(20분 지연)과 지수 시각이 달라 베이시스를 안 씀
      return {
        date: d, provisional: d === today && mins < 18 * 60, // 오늘 18시 전 투자자별 값은 잠정
        kospi: k.tradePrice, kospiPct: k.tradePrice - k.changePrice ? k.changePrice / (k.tradePrice - k.changePrice) * 100 : 0,
        spotForeign: num(k.foreignStraightPurchasePrice) / 1e8, spotInst: num(k.institutionStraightPurchasePrice) / 1e8,
        spotPerson: num(k.individualStraightPurchasePrice) / 1e8,
        futForeign: f[0]?.foreignSettlement ?? null, futInst: f[0]?.institutionSettlement ?? null, futPerson: f[0]?.privateSettlement ?? null,
        oi: f.length ? f.reduce((a, r) => a + (r.unsettledVolume ?? 0), 0) : null,
        futClose: futClose ?? null, k200: k200 ?? null,
        basis: closed && futClose && k200 ? futClose - k200 : null,
      };
    });
    const p = integ.programTrendInfo;
    const program = p ? { date: `${p.bizdate.slice(0, 4)}-${p.bizdate.slice(4, 6)}-${p.bizdate.slice(6, 8)}`,
      arb: num(p.indexDifferenceReal), nonArb: num(p.indexBiDifferenceReal), total: num(p.indexTotalReal) } : null;
    return { rows, program, front: masters[0]?.name ?? "", months: masters.map((m) => m.name) };
  }


  // 시장 수급 검증용 과거 자료 (날짜순, 오래된 것 먼저). onStep(글, 한 것, 전체)
  //  - 짧게(기본): 선물 투자자별 = 다음 (계약). 지금 상장된 월물만 남아 있어 약 2.5년
  //  - 길게(long): 선물 투자자별 = 네이버 (억원) 2015년부터 (단 다음 현물 투자자 금액은 2016-05-13부터라 실제 기간은 그때부터). 하루 1번 요청이라 처음엔 몇 분 → 기기에 저장(krFutFlow), 다음부터는 새 날만
  //  현물(다음, 억원)·코스피 시가/종가(네이버)·베이시스(네이버, 있는 기간만)는 같은 기간으로 받는다.
  async function getMarketFlowHistory(onStep, { long = false, isCancelled } = {}) {
    const num = (v) => typeof v === "number" ? v : Number(String(v ?? "").replace(/[,+]/g, "")) || 0;
    const day10 = (s) => String(s).slice(0, 10);
    const today = kstNow().toISOString().slice(0, 10);
    const fut = new Map();
    let from;
    if (!long) {
      const masters = (await get("kr/daum", { kind: "masters" })).data ?? [];
      for (const m of masters) {
        for (let p = 1; p <= 30; p++) {
          const j = await get("kr/daum", { kind: "futdays", code: m.symbolCode, size: "100", page: String(p) });
          onStep?.(`선물 ${m.name} ${p}쪽`);
          for (const r of j.data ?? []) {
            const d = day10(r.date);
            if (!fut.has(d)) fut.set(d, { futForeign: r.foreignSettlement, futInst: r.institutionSettlement });
          }
          if (p >= (j.totalPages ?? 1)) break;
        }
      }
      from = [...fut.keys()].sort()[0];
      if (!from) throw new Error("선물 투자자별 자료 없음");
    } else from = "2015-01-02";
    const spot = new Map();
    for (let p = 1; p <= 60; p++) {
      const j = await get("kr/daum", { kind: "kospidays", size: "100", page: String(p) });
      onStep?.(`현물 ${p}쪽`);
      const rows = j.data ?? [];
      for (const r of rows) if (num(r.foreignStraightPurchasePrice) || num(r.institutionStraightPurchasePrice)) spot.set(day10(r.date), { spotForeign: num(r.foreignStraightPurchasePrice) / 1e8, spotInst: num(r.institutionStraightPurchasePrice) / 1e8 });
      if (!rows.length || day10(rows.at(-1).date) < from) break;
    }
    const prices = async (code) => {
      const m = new Map();
      for (let p = 1; p <= 80; p++) {
        const rows = await get("kr/idx", { code, kind: "price", size: "60", page: String(p) });
        onStep?.(`${code} 종가 ${p}쪽`);
        for (const r of rows) m.set(r.localTradedAt, num(r.closePrice));
        if (!rows.length || rows.at(-1).localTradedAt < from) break;
      }
      return m;
    };
    const fp = await prices("FUT"), kp = await prices("KPI200");
    const days = Math.ceil((Date.now() - Date.parse(from)) / 86400000) + 10;
    const idx = await getKrIndex("KOSPI", Math.ceil(days * 0.75));
    const dates = idx.map((b) => new Date(b.time * 1000).toISOString().slice(0, 10)).filter((d) => d >= from);
    if (long) {
      // 네이버 하루씩 (오늘은 잠정이라 저장 안 함). 50일마다 저장해서 중간에 멈춰도 받은 만큼은 남는다
      const cache = JSON.parse(localStorage.getItem("krFutFlow") ?? "{}");
      const need = dates.filter((d) => d < today && !cache[d]);
      const save = () => { try { localStorage.setItem("krFutFlow", JSON.stringify(cache)); } catch { /* 저장 공간 부족: 이번만 쓴다 */ } };
      for (let i = 0; i < need.length; i++) {
        if (isCancelled?.()) { save(); return null; }
        const d = need[i];
        const j = await get("kr/idx", { code: "FUT", kind: "trend", bizdate: d.replace(/-/g, "") });
        cache[d] = [num(j.foreignValue), num(j.institutionalValue)];
        onStep?.(`선물 수급 ${d} (네이버, 처음 한 번만)`, i + 1, need.length);
        if (i % 50 === 49) save();
      }
      save();
      for (const d of dates) if (cache[d]) fut.set(d, { futForeign: cache[d][0], futInst: cache[d][1] });
    }
    return idx.map((b) => {
      const d = new Date(b.time * 1000).toISOString().slice(0, 10);
      const f = fut.get(d), s = spot.get(d), fc = fp.get(d), kc = kp.get(d);
      return { date: d, open: b.open, close: b.close, today: d === today, ...(f ?? {}), ...(s ?? {}),
        basis: fc && kc && d !== today ? fc - kc : null };
    }).filter((r) => r.date >= from);
  }


  // 외국인 수급 화면용: 코스피/코스닥 일별 투자자별 순매수(억원)와 지수 종가 (다음, 100일씩). from(YYYY-MM-DD)부터
  async function getInvestorDays(market, from, onStep) {
    const num = (v) => typeof v === "number" ? v : Number(String(v ?? "").replace(/[,+]/g, "")) || 0;
    const kind = market === "KOSDAQ" ? "kosdaqdays" : "kospidays";
    const out = new Map();
    for (let p = 1; p <= 40; p++) {
      const rows = (await get("kr/daum", { kind, size: "100", page: String(p) })).data ?? [];
      onStep?.(`${market === "KOSDAQ" ? "코스닥" : "코스피"} ${p}쪽`);
      for (const r of rows) {
        const d = String(r.date).slice(0, 10);
        if (d >= from && !out.has(d)) out.set(d, { date: d, close: num(r.tradePrice),
          foreign: num(r.foreignStraightPurchasePrice) / 1e8, inst: num(r.institutionStraightPurchasePrice) / 1e8,
          ind: num(r.individualStraightPurchasePrice) / 1e8 });
      }
      if (!rows.length || String(rows.at(-1).date).slice(0, 10) < from) break;
    }
    return [...out.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  }

  // 외국인 선물 순매수(억원) 날짜별: 네이버 하루씩. 시장 수급 검증(2015년부터)과 같은 기기 저장(krFutFlow)을 같이 쓴다. 오늘은 잠정이라 저장 안 함
  function futFlowCached(dates) {
    const cache = JSON.parse(localStorage.getItem("krFutFlow") ?? "{}");
    return { cache, missing: dates.filter((d) => d < kstNow().toISOString().slice(0, 10) && !cache[d]) };
  }
  async function fillFutFlow(dates, onStep, isCancelled) {
    const num = (v) => typeof v === "number" ? v : Number(String(v ?? "").replace(/[,+]/g, "")) || 0;
    const { cache, missing } = futFlowCached(dates);
    const save = () => { try { localStorage.setItem("krFutFlow", JSON.stringify(cache)); } catch { /* 저장 공간 부족 */ } };
    for (let i = 0; i < missing.length; i++) {
      if (isCancelled?.()) break;
      const d = missing[i];
      const j = await get("kr/idx", { code: "FUT", kind: "trend", bizdate: d.replace(/-/g, "") });
      cache[d] = [num(j.foreignValue), num(j.institutionalValue)];
      onStep?.(i + 1, missing.length, d);
      if (i % 50 === 49) save();
    }
    save();
    return cache;
  }

  async function getKrIndex(code, count) {
    const now = kstNow();
    const from = new Date(now.getTime() - Math.ceil(count * 1.5 + 10) * 86400 * 1000);
    const rows = await get("kr/index", { code, start: `${ymd(from)}0000`, end: `${ymd(now)}2359` });
    return rows.map((r) => {
      const d = r.localDate;
      return { time: Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), 9) / 1000,
        open: r.openPrice, high: r.highPrice, low: r.lowPrice, close: r.closePrice, volume: r.accumulatedTradingVolume, value: 0 };
    }).filter((b) => b.open > 0).sort((a, b) => a.time - b.time).slice(-count);
  }

  // 종목 분석 화면용 (네이버): 연간·분기 실적(추정 포함), 종합 정보, 증권사 리포트 목록. 원본 JSON 그대로
  async function getKrCompany(code) {
    const [annual, quarter, integ, research] = await Promise.all(["annual", "quarter", "integration", "research"]
      .map((kind) => get("kr/company", { code, kind }).catch(() => null)));
    return { annual, quarter, integ, research };
  }

  // 지수 오늘 투자자별 순매수 등 (네이버 integration: dealTrendInfo = 개인·외국인·기관 억원, 장중 잠정)
  async function getKrIndexDeal(code) {
    return get("kr/idx", { code, kind: "integration" });
  }

  // 주식 봉에서 '마감된 봉만' (오늘 봉은 정규장 마감(15:30) 뒤 약 10분이 지나야 마감으로 본다)
  function krClosedOnly(bars, unit = "1d") {
    if (!bars.length) return bars;
    const now = kstNow(), m = now.getUTCHours() * 60 + now.getUTCMinutes();
    const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 9) / 1000;
    if (unit === "1d" && bars.at(-1).time === today && m < 15 * 60 + 40) return bars.slice(0, -1);
    return bars;
  }

  // 일봉을 주봉으로 묶기 (주 = 월요일 09:00 시각). 이번 주가 아직 안 끝났으면 마지막 주는 진행 중
  function krWeekly(daily) {
    const out = [];
    for (const b of daily) {
      const wk = b.time - ((new Date(b.time * 1000).getUTCDay() + 6) % 7) * 86400;
      const w = out.at(-1);
      if (w && w.time === wk) {
        w.high = Math.max(w.high, b.high); w.low = Math.min(w.low, b.low); w.close = b.close;
        w.volume += b.volume; w.value += b.value;
      } else out.push({ ...b, time: wk });
    }
    return out;
  }

  // 종목 검색 (이름·코드, 코스피·코스닥만): [{ market, korean_name, kr }]
  async function searchKr(q) {
    const j = await get("kr/search", { q });
    return (j.items ?? []).filter((x) => x.nationCode === "KOR" && (x.typeCode === "KOSPI" || x.typeCode === "KOSDAQ"))
      .map((x) => ({ market: `KRX-${x.code}`, korean_name: x.name, kr: x.typeCode }));
  }

  // 종목 하나의 현재가·등락률 (목록에 없는 종목용)
  async function getKrBasic(market) {
    const j = await get("kr/basic", { code: market.slice(4) });
    return { market, name: j.stockName, price: num(j.closePrice), changeRate: num(j.fluctuationsRatio) / 100,
      marketStatus: j.marketStatus, kr: j.sosok === "1" ? "KOSDAQ" : "KOSPI" };
  }

  // 장중인지 (평일 09:00~15:40 한국 시간, 휴장일은 따지지 않음)
  function krMarketOpen() {
    const d = kstNow(), wd = d.getUTCDay(), m = d.getUTCHours() * 60 + d.getUTCMinutes();
    return wd >= 1 && wd <= 5 && m >= 9 * 60 && m <= 15 * 60 + 40;
  }

  // 가격이 달러·금에 묶인 코인 (돌파 후보에서 뺀다). 업비트 KRW 마켓 기준 (2026-12-04)
  const STABLE = new Set(["USDT", "USDC", "USDS", "USDE", "USDG", "USD1", "RLUSD", "PYUSD", "EURC", "XAUT"]);
  const isStable = (market) => market.startsWith("KRW-") && STABLE.has(market.slice(4));

  // 차트용 time(한국 시간을 UTC처럼 넣은 초)을 실제 시각(ms)으로
  const barStartMs = (bar) => (bar.time - 9 * 3600) * 1000;

  return { getMarkets, getTickers, getCandles, getRecentCandles, getCandlesBefore, barStartMs, isNative, groupNote,
    getKrStocks, getKrTrend, getKrIndustries, getKrIndustryCodes, getKrIndustryStocks, getKrIntraday, isStock, searchKr, getKrBasic, krMarketOpen, STOCK_UNITS, getKrIndex, getKrIndexDeal, getKrCompany, krClosedOnly, krWeekly, kstNow, getUsDaily, getKrExport, getKrExportByCountry, getKrFinance, getMarketFlow, getMarketFlowHistory, getInvestorDays, futFlowCached, fillFutFlow, isStable, getYahooDaily, krSourceNow: (unit) => krSrc[unit] ?? "naver" };
})();
