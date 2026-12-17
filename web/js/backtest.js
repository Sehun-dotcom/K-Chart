// 검증 (백테스트): 차트의 매수/매도 후보(Ind.signals)를 과거 봉에 그대로 돌려 결과를 본다.
// 조건을 고칠 근거를 빨리 모으기 위한 것. 과거 결과는 앞으로의 결과를 보장하지 않는다.
//  - 마감된 봉만. 진입 = 신호 봉 '다음 봉 시가' (신호 봉 종가를 본 뒤에야 알 수 있으므로)
//  - 결과 = 4시간·24시간에 해당하는 봉 수 뒤 종가 수익률, 그 사이 최대 상승/하락, 같은 구간 BTC 수익률
//  - 매수 후보는 왕복 수수료를 뺀다. 매도 후보는 '내리면 맞음' (부호를 뒤집고 수수료 없음 — 피한 손실)
//  - 필터: 이 앱에 이미 있는 조건만 (추천 탭 '조건 설정' 값을 그대로 쓴다)
//  - 과적합 방지: 기간을 앞·뒤 절반으로 나눠 두 구간 모두 나아진 필터만 '개선'으로 표시
// 계산에 쓰는 지표는 전부 Ind(indicators.js). 데이터 요청은 Api(api.js).

const Backtest = (() => {
  const DEFAULTS = {
    btCoins: 30,     // 24시간 거래대금 상위 몇 개 코인
    btBars: 1000,    // 시간대마다 받을 봉 수 (200개씩 나눠 받음)
    btFeePct: 0.1,   // 왕복 수수료 % (업비트 0.05% × 2)
    btStocks: 50,    // 주식: 코스피·코스닥 각각 시가총액 상위 몇 종목
    btFeeStockPct: 0.25, // 주식: 왕복 비용 % (수수료 + 매도 거래세, 대략)
  };
  const UNIT_SEC = { "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 };
  // [짧은 보유, 긴 보유]에 해당하는 봉 수. 코인 4시간·24시간, 주식(일봉) 1일·5일
  const HOLD = { "15m": [16, 96], "1h": [4, 24], "4h": [1, 6], "1d": [1, 5] };
  // 코인 / 주식 차이: 비교 대상, 시장 추세, 상위 시간대, 보유 기간 이름
  const PROFILES = {
    coin: { holdNames: ["4시간", "24시간"], benchName: "BTC", benchLen: 14400, htfUnit: "4h", htfLen: 14400,
      benchShort: "BTC 4시간 상승", what: "코인" },
    stock: { holdNames: ["1일", "5일"], benchName: "지수", benchLen: 86400, htfUnit: "1w", htfLen: 7 * 86400,
      benchShort: "지수 상승", what: "종목" },
  };
  // 일봉은 코인도 1일·5일 뒤로 본다
  const holdNamesOf = (P, u) => (u === "1d" ? ["1일", "5일"] : P.holdNames);
  // 상위 봉이 없는 경우: 자기 자신이 상위 봉이거나, 코인 일봉 (상위 봉 4시간보다 큼)
  const noHtf = (a, u) => u === PROFILES[a].htfUnit || (a === "coin" && u === "1d");
  const MIN_N = 20; // 이보다 적으면 '표본 적음'

  const KINDS = [
    { kind: "trend", side: "buy", name: "▲ 추세 진입" },
    { kind: "oversold", side: "buy", name: "▲ 과매도 반등" },
    // 후보 규칙 (유명한 공개 기법, 검증에서만): Ind.candidateSignals
    { kind: "vwmaPull", side: "buy", name: "▲ VWMA 눌림 (불장단타왕식)", cand: true },
    { kind: "rsi2", side: "buy", name: "▲ RSI(2) 눌림 (코너스)", cand: true },
    { kind: "donchian", side: "buy", name: "▲ 20봉 돌파 (터틀)", cand: true },
    { kind: "combo", side: "buy", name: "★ 돌파 정렬 (조합, 차트 후보)" },
    // 상승 다이버전스 (추천 탭·분석 도구와 같은 조건): Ind.divSignals. 다이버전스는 저점이라 '고점 돌파' 조건은 붙이지 않는다
    { kind: "bullDiv", side: "buy", name: "▲ 상승 다이버전스 (저점 확정 뒤)", skip: ["brk"] },
    { kind: "bullDivEarly", side: "buy", name: "▲ 상승 다이버전스 (미확정, 저점 다음 봉)", skip: ["brk"] },
    { kind: "trendOut", side: "sell", name: "▼ 추세 이탈" },
    { kind: "overheat", side: "sell", name: "▼ 과열 꺾임" },
  ];

  // 매수 후보에 하나씩 붙여 보는 조건 (모두 이 앱에 이미 있는 기준)
  const FILTERS = [
    { id: "btc", name: { coin: "BTC 4시간 상승 중일 때만", stock: "시장 지수 상승 중일 때만" },
      desc: { coin: "BTC 4시간봉 종가 > MA50, MA50 상승 (추천 탭 BTC 추세와 같은 기준)",
        stock: "그 종목 시장(코스피·코스닥) 지수 일봉 종가 > MA50, MA50 상승" } },
    { id: "htf", name: { coin: "4시간봉도 상승 정렬일 때만", stock: "주봉도 상승 정렬일 때만" },
      desc: { coin: "같은 코인 4시간봉 종가 > MA50, MA50 상승, 종가 > VWMA100",
        stock: "같은 종목 주봉(마감된 주) 종가 > MA50, MA50 상승, 종가 > VWMA100" } },
    { id: "vol", name: "거래량 늘었을 때만", desc: (c) => `신호 봉 거래량 ≥ 직전 20봉 평균 × ${c.volBoost}` },
    { id: "brk", name: "고점 돌파일 때만", desc: (c) => `신호 봉 종가 > 직전 ${c.breakoutBars}봉 최고가` },
    { id: "zone", name: "위 매물대 여유 있을 때만", desc: (c) => `바로 위 강한 매물대까지 ${c.zoneRoomPct}% 이상 (없으면 통과)` },
    // 주식만: 신호 날 코스피 외국인 현물·선물 조합 (시장 수급). '위 조건 모두'에는 넣지 않는다
    { id: "mfNoSell", only: "stock", extra: true, name: "외국인 현선 동반 매도 아닐 때만",
      desc: "신호 날 코스피 외국인 현물·선물 순매수가 둘 다 마이너스는 아닐 때 (시장 수급 검증에서 동반 매도 뒤가 약했음)" },
    { id: "mfBuy", only: "stock", extra: true, name: "외국인 현선 동반 매수일 때만",
      desc: "신호 날 코스피 외국인 현물·선물 순매수가 둘 다 플러스일 때" },
  ];

  let data = null;     // 마지막으로 받은 봉 { key, units, coins, btc, btc4h, at }
  let result = null;   // 마지막 계산 결과
  let units = store.get("btUnits", ["1h", "4h"]);
  let asset = store.get("btAsset", "coin"); // 검증 대상: 코인 / 주식
  const keyOf = (cfg) => asset === "stock" ? `stock|${cfg.btStocks}|${cfg.btBars}`
    : `coin|${cfg.btCoins}|${cfg.btBars}|${cfg.minValueEok}|${units.join(",")}`;
  const curAsset = () => result?.asset ?? asset;
  const nameOf = (f) => (typeof f.name === "object" ? f.name[curAsset()] : f.name);
  const descOf = (f, cfg) => { const d = typeof f.desc === "function" ? f.desc(cfg) : f.desc;
    return typeof d === "object" ? d[curAsset()] : d; };

  // 주식: 코스피·코스닥 시가총액 상위 일봉 + (일봉을 묶은) 주봉 + 시장 지수 일봉
  async function loadStocks(cfg, onProgress, isCancelled) {
    const list = [];
    for (const kr of ["KOSPI", "KOSDAQ"]) {
      const r = await Api.getKrStocks(kr, Math.min(100, cfg.btStocks));
      list.push(...r.stocks.slice(0, cfg.btStocks).map((s) => ({ ...s, kr })));
    }
    const index = {};
    for (const kr of ["KOSPI", "KOSDAQ"]) index[kr] = await Api.getKrIndex(kr, cfg.btBars + 60);
    // 시장 수급 (필터용): 2015년부터 저장된 값이 있으면 그것(새 날만 받음), 없으면 다음 약 2.5년
    let mf = null, mfNote = "";
    try {
      const long = Object.keys(JSON.parse(localStorage.getItem("krFutFlow") ?? "{}")).length > 0;
      const rows = await Api.getMarketFlowHistory((note) => onProgress(0, list.length, { korean_name: `시장 수급 ${note}` }),
        { long, isCancelled });
      if (!rows) return null;
      mf = new Map(rows.filter((r) => r.spotForeign != null && r.futForeign != null && !r.today)
        .map((r) => [r.date, { s: r.spotForeign, f: r.futForeign }]));
      mfNote = `${long ? "2016년 5월부터 (저장된 값)" : "약 2.5년 (다음, 그 전 신호는 시장 수급 필터에서 빠짐)"}`;
    } catch (e) { mfNote = `못 받음 (${e.message})`; }
    const coins = [];
    for (let i = 0; i < list.length; i++) {
      if (isCancelled()) return null;
      const s = list[i];
      onProgress(i, list.length, { korean_name: `${s.name} 일봉` });
      let daily = [];
      try { daily = await Api.getCandles(`KRX-${s.code}`, "1d", cfg.btBars); } catch { /* 빈 종목은 건너뜀 */ }
      // 계산은 '마지막 봉 = 진행 중'으로 보고 뺀다 (장 마감 뒤에도 하루를 덜 쓸 뿐 미래를 보지는 않는다)
      coins.push({ market: `KRX-${s.code}`, name: s.name, kr: s.kr, bars: { "1d": daily, "1w": Api.krWeekly(daily) }, bench: index[s.kr] });
    }
    onProgress(list.length, list.length, null);
    return { key: keyOf(cfg), asset: "stock", units: ["1d"], at: new Date(), coins, index, mf, mfNote };
  }

  // ---------- 데이터 받기 ----------
  async function load(cfg, markets, onProgress, isCancelled) {
    const tickers = await Api.getTickers(markets.map((m) => m.market));
    const names = new Map(markets.map((m) => [m.market, m.korean_name]));
    const top = tickers.filter((t) => t.value24h >= cfg.minValueEok * 1e8)
      .sort((a, b) => b.value24h - a.value24h).slice(0, cfg.btCoins).map((t) => t.market);
    const btcInTop = top.includes("KRW-BTC");
    if (!btcInTop) top.push("KRW-BTC"); // BTC 비교·추세용 (상위에 없으면 결과에는 넣지 않음)

    const want = units.slice();
    // 15분·1시간 검증의 '4시간 상승 정렬' 필터와 BTC 추세에 쓸 4시간봉: 같은 기간 + 앞쪽 여유
    // 일봉은 상위 봉 필터가 없으므로 BTC 4시간봉만 일봉 기간만큼 길게 받는다 (BTC 추세용)
    const need4hFor = (list) => (list.length ? Math.max(list.includes("4h") ? cfg.btBars : 0,
      Math.ceil(Math.max(...list.map((u) => (cfg.btBars * UNIT_SEC[u]) / 3600)) / 4) + 120) : 0);
    const coin4h = need4hFor(want.filter((u) => u !== "1d")), btc4h = need4hFor(want);
    const unitsFor = (market) => [...new Set([...want, ...(coin4h || market === "KRW-BTC" ? ["4h"] : [])])];
    const count = (market, u) => (u !== "4h" ? cfg.btBars : market === "KRW-BTC" ? btc4h : coin4h);

    const coins = [];
    const steps = top.reduce((a, m) => a + unitsFor(m).length, 0);
    let step = 0;
    for (const market of top) {
      const bars = {};
      for (const u of unitsFor(market)) {
        if (isCancelled()) return null;
        onProgress(step++, steps, { korean_name: `${names.get(market) ?? market} ${UNIT_NAMES[u]}봉` });
        try { bars[u] = await Api.getCandles(market, u, count(market, u)); } catch { bars[u] = []; }
      }
      coins.push({ market, name: names.get(market) ?? market, bars });
    }
    onProgress(steps, steps, null);
    const btc = coins.find((c) => c.market === "KRW-BTC");
    return {
      key: keyOf(cfg), asset: "coin",
      units: want, at: new Date(),
      // BTC 4시간봉은 추세용으로 더 길 수 있으므로, 신호를 볼 때는 다른 코인과 같은 기간만 쓴다
      coins: coins.filter((c) => c.market !== "KRW-BTC" || btcInTop)
        .map((c) => (c === btc && btc4h > coin4h ? { ...c, bars: { ...c.bars, "4h": coin4h ? c.bars["4h"].slice(-coin4h) : [] } } : c)),
      btc: btc.bars,
    };
  }

  // ---------- 계산 ----------
  // 다른 봉 목록에서 '시각 endSec 이전에 마감된 마지막 봉' 위치 (봉 시작 시각 + 봉 길이 ≤ endSec)
  function lastClosedBefore(bars, len, endSec) {
    let lo = 0, hi = bars.length - 1, ans = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (bars[m].time + len <= endSec) { ans = m; lo = m + 1; } else hi = m - 1;
    }
    return ans;
  }

  // 4시간봉 상태 (상승 정렬·BTC 추세용): 위치별로 미리 계산
  function trendState(bars) {
    const c = bars.map((b) => b.close), v = bars.map((b) => b.volume);
    const ma = Ind.sma(c, 50), vw = Ind.vwma(c, v, 100);
    return {
      bars,
      up: (j) => j >= 5 && ma[j] != null && ma[j - 5] != null && c[j] > ma[j] && ma[j] > ma[j - 5],
      aligned: (j) => j >= 5 && ma[j] != null && ma[j - 5] != null && vw[j] != null && c[j] > ma[j] && ma[j] > ma[j - 5] && c[j] > vw[j],
    };
  }

  // 진입 봉 e부터 h개 봉 보유 결과
  function hold(bars, e, h) {
    const entry = bars[e].open;
    let hi = -Infinity, lo = Infinity;
    for (let k = e; k < e + h; k++) { hi = Math.max(hi, bars[k].high); lo = Math.min(lo, bars[k].low); }
    return { ret: bars[e + h - 1].close / entry - 1, maxUp: hi / entry - 1, maxDown: lo / entry - 1 };
  }

  function evaluate(d, cfg) {
    const P = PROFILES[d.asset];
    const out = { units: {}, at: d.at, coins: d.coins.length, asset: d.asset, mfNote: d.mfNote };
    // 시장 추세(필터)와 비교 대상 봉: 코인 = BTC (4시간봉 추세, 같은 봉 수익률) / 주식 = 그 종목 시장 지수 일봉
    const btcTrend = d.asset === "coin" ? (d.btc["4h"]?.length ? trendState(d.btc["4h"]) : null) : null;
    const idxTrend = d.asset === "stock"
      ? Object.fromEntries(Object.entries(d.index).map(([k, b]) => [k, b.length ? trendState(b) : null])) : null;
    for (const u of d.units) {
      const len = UNIT_SEC[u], [h1, h2] = HOLD[u];
      const trades = [];
      let from = Infinity, to = -Infinity;
      for (const coin of d.coins) {
        const bars = coin.bars[u];
        if (!bars || bars.length < 120) continue;
        const n = bars.length, lastClosed = n - 2;
        from = Math.min(from, bars[0].time); to = Math.max(to, bars[lastClosed].time);
        const htf = !noHtf(d.asset, u) && coin.bars[P.htfUnit]?.length ? trendState(coin.bars[P.htfUnit]) : null;
        const bt = d.asset === "coin" ? btcTrend : idxTrend[coin.kr];
        const btcBars = d.asset === "coin" ? d.btc[u] ?? [] : coin.bench ?? [];
        const btcIdx = new Map(btcBars.map((b, i) => [b.time, i]));
        const vols = bars.map((b) => b.volume);
        // 돌파 정렬: 차트와 같은 계산 (시장 = BTC 4시간 / 지수 일봉, 상위 봉 = 4시간 / 주봉, 상위 봉이 자기 자신이면 해당 없음)
        const combo = Api.isStable(coin.market) ? [] : Ind.comboBreakout(bars, { unitLen: len, mkt: bt ? { bars: bt.bars, len: P.benchLen } : null,
          htf: htf ? { bars: htf.bars, len: P.htfLen } : (noHtf(d.asset, u) ? null : undefined) }, { volBoost: cfg.volBoost, zoneRoomPct: cfg.zoneRoomPct });
        for (const s of [...Ind.signals(bars), ...Ind.candidateSignals(bars), ...combo,
          ...(Api.isStable(coin.market) ? [] : Ind.divSignals(bars, state.swingN, Scan.divOpt(cfg)))]) {
          const e = s.i + 1;
          if (e + h1 - 1 > lastClosed) continue; // 4시간 결과도 아직 안 나온 신호
          const endSec = bars[s.i].time + len;  // 신호 봉이 마감된 시각
          const r = { a: hold(bars, e, h1), b: e + h2 - 1 <= lastClosed ? hold(bars, e, h2) : null };
          for (const [k, h] of [["a", h1], ["b", h2]]) {
            const bi = btcIdx.get(bars[e].time);
            if (r[k] && bi != null && bi + h - 1 <= btcBars.length - 2) r[k].btc = hold(btcBars, bi, h).ret;
          }
          // 필터 (신호 봉까지의 정보만 사용)
          let avg = 0;
          for (let k = s.i - 20; k < s.i; k++) avg += vols[k] ?? 0;
          avg /= 20;
          let prevHigh = -Infinity;
          for (let k = Math.max(0, s.i - cfg.breakoutBars); k < s.i; k++) prevHigh = Math.max(prevHigh, bars[k].high);
          const zone = s.side === "buy" ? Ind.volumeZones(bars.slice(0, s.i + 1), s.price).above : null;
          const jb = bt ? lastClosedBefore(bt.bars, P.benchLen, endSec) : -1;
          const jh = htf ? lastClosedBefore(htf.bars, P.htfLen, endSec) : -1;
          const f = {
            btc: jb >= 0 ? bt.up(jb) : null,
            htf: htf ? (jh >= 0 ? htf.aligned(jh) : null) : null,
            vol: avg > 0 ? vols[s.i] >= avg * cfg.volBoost : null,
            brk: Number.isFinite(prevHigh) ? s.price > prevHigh : null,
            zone: s.side === "buy" ? (!zone || (zone.low / s.price - 1) * 100 >= cfg.zoneRoomPct) : null,
          };
          const m = d.mf?.get(new Date(bars[s.i].time * 1000).toISOString().slice(0, 10));
          f.mfNoSell = m ? !(m.s < 0 && m.f < 0) : null;
          f.mfBuy = m ? m.s > 0 && m.f > 0 : null;
          trades.push({ market: coin.market, name: coin.name, kr: coin.kr, unit: u, kind: s.kind, side: s.side,
            t: bars[s.i].time, entry: bars[e].open, r, f });
        }
      }
      trades.sort((a, b) => a.t - b.t);
      out.units[u] = { trades, from, to, mid: trades.length ? trades[trades.length >> 1].t : null };
    }
    return out;
  }

  // 묶음 통계. sign: 매도 후보는 -1 (내리면 +), fee는 매수 후보에만
  function stats(list, sign, fee, k) {
    const done = list.filter((t) => t.r[k]);
    const net = (t) => sign * t.r[k].ret - (sign > 0 ? fee : 0);
    const avg = (f, arr = done) => (arr.length ? arr.reduce((a, t) => a + f(t), 0) / arr.length : null);
    const withBtc = done.filter((t) => t.r[k].btc != null);
    return {
      n: done.length,
      avg: avg(net),
      win: done.length ? done.filter((t) => net(t) > 0).length / done.length : null,
      vsBtc: avg((t) => sign * (t.r[k].ret - t.r[k].btc), withBtc),
      maxUp: avg((t) => t.r[k].maxUp),
      maxDown: avg((t) => t.r[k].maxDown),
    };
  }

  const feeOf = (cfg) => (curAsset() === "stock" ? cfg.btFeeStockPct : cfg.btFeePct);
  function rowsFor(unitRes, kindDef, cfg) {
    const fee = feeOf(cfg) / 100;
    const P = PROFILES[curAsset()];
    const sign = kindDef.side === "buy" ? 1 : -1;
    const all = unitRes.trades.filter((t) => t.kind === kindDef.kind);
    const half = (list, first) => list.filter((t) => (first ? t.t < unitRes.mid : t.t >= unitRes.mid));
    const row = (name, list, filter) => ({
      name, filter, list,
      a: stats(list, sign, fee, "a"), b: stats(list, sign, fee, "b"),
      h1: stats(half(list, true), sign, fee, "b"), h2: stats(half(list, false), sign, fee, "b"),
    });
    const rows = [row(kindDef.name, all, null)];
    if (kindDef.side === "buy") {
      const u = all[0]?.unit ?? "";
      // 돌파 정렬은 시장·상위 봉·거래량·돌파·매물대를 이미 담고 있어 나머지(시장 수급) 조건만 붙인다
      const fs = FILTERS.filter((f) => (f.id !== "htf" || !noHtf(curAsset(), u)) && !kindDef.skip?.includes(f.id) && (!f.only || f.only === curAsset())
        && (kindDef.kind !== "combo" || f.extra));
      for (const f of fs) rows.push(row(`+ ${nameOf(f)}`, all.filter((t) => t.f[f.id] === true), f));
      const core = fs.filter((f) => !f.extra);
      if (core.length > 1 && kindDef.kind !== "combo") rows.push(row("+ 위 조건 모두", all.filter((t) => core.every((f) => t.f[f.id] === true)), { id: "all" }));
    }
    return rows;
  }

  // 필터 판정: 앞·뒤 절반 모두 24시간 평균 수익이 기본보다 나으면 개선
  function verdict(row, base) {
    if (!row.filter) return row.b.n < MIN_N ? `<span class="dim">표본 적음</span>` : "";
    if (row.h1.n < MIN_N / 2 || row.h2.n < MIN_N / 2) return `<span class="dim">표본 적음</span>`;
    const better = (x, y) => x.avg != null && y.avg != null && x.avg > y.avg;
    const b1 = better(row.h1, base.h1), b2 = better(row.h2, base.h2);
    if (b1 && b2) return `<b class="good">✓ 앞·뒤 모두 개선</b>`;
    if (!b1 && !b2) return `<span class="down">✗ 둘 다 나빠짐</span>`;
    return `<span class="dim">엇갈림</span>`;
  }

  // ---------- 화면 ----------
  const pc = (v) => pctCell(v);
  const winCell = (x) => (x.win == null ? "-" : `${(x.win * 100).toFixed(0)}%`);
  const dayText = (sec) => {
    const d = new Date(sec * 1000);
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  };
  const dayTextY = (sec) => `${String(new Date(sec * 1000).getUTCFullYear()).slice(2)}/${dayText(sec)}`; // 26/12/3
  const barTime = (sec, u) => {
    const d = new Date(sec * 1000);
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  };

  function unitPicker() {
    const pick = ["coin", "stock", "mkt"].map((a) => `<label><input type="radio" name="bt-asset" data-btasset="${a}" ${asset === a ? "checked" : ""}>
      ${{ coin: "코인", stock: "주식", mkt: "시장 수급 (외국인 현물·선물)" }[a]}</label>`).join("");
    const unitsHtml = asset === "mkt" ? `<span>코스피 지수 · 일 단위</span>` : asset === "stock" ? `<span>봉: 일봉 <small class="dim">(분봉은 약 1주일치뿐이라 제외)</small></span>`
      : `<span>봉: ${["15m", "1h", "4h", "1d"].map((u) => `<label><input type="checkbox" data-btunit="${u}" ${units.includes(u) ? "checked" : ""}> ${UNIT_NAMES[u]}</label>`).join("")}</span>`;
    return `<div class="bt-units">검증 대상: ${pick} · ${unitsHtml}
      <small class="dim">대상·봉을 바꾸면 '검색 시작'으로 다시 받아야 합니다</small></div>`;
  }

  function render(cfg) {
    const el = $("reco-result");
    if (asset === "mkt") { el.innerHTML = unitPicker() + MktFlowBt.render(); return; }
    if (!result || result.asset !== asset) {
      el.innerHTML = unitPicker() + (asset === "stock"
        ? `<p class="dim">'검색 시작'을 누르면 코스피·코스닥 각각 시가총액 상위 ${cfg.btStocks}종목(ETF 제외)의 일봉 ${cfg.btBars}개씩과
          두 시장 지수를 받아 매수/매도 후보 규칙을 돌려 봅니다 (약 20~40초). 결과는 1일·5일 뒤, 그 종목 시장 지수와 비교.</p>`
        : `<p class="dim">'검색 시작'을 누르면 거래대금 상위 ${cfg.btCoins}개 코인의 과거 봉
          ${cfg.btBars}개씩을 받아 매수/매도 후보 규칙을 돌려 봅니다 (봉 2개 기준 약 30~60초).</p>`);
      return;
    }
    const P = PROFILES[result.asset];
    const fee = feeOf(cfg);
    let html = unitPicker() + `<p class="dim">받은 시각 ${result.at.toLocaleTimeString("ko-KR")} · ${P.what} ${result.coins}개
      · ${result.asset === "stock" ? "왕복 비용(수수료+거래세)" : "수수료 왕복"} ${fee}% 반영 (매수 후보만)${result.mfNote ? ` · 시장 수급 필터: ${result.mfNote}` : ""} · 조건 설정을 바꾸면 받은 봉으로 바로 다시 계산합니다</p>`;
    for (const u of Object.keys(result.units)) {
      const ur = result.units[u];
      const [h1, h2] = HOLD[u];
      const HN = holdNamesOf(P, u);
      if (!ur.trades.length) { html += `<h4 class="kr-h">${UNIT_NAMES[u]}봉</h4><p class="dim">신호 없음</p>`; continue; }
      const days = Math.round((ur.to - ur.from) / 86400);
      html += `<h4 class="kr-h">${UNIT_NAMES[u]}봉 · ${dayTextY(ur.from)} ~ ${dayTextY(ur.to)} (${days}일) · 신호 ${ur.trades.length}개
        <small class="dim">앞/뒤 절반 기준 ${u === "1d" ? dayTextY(ur.mid) : barTime(ur.mid, u)}</small></h4>
        <table class="reco-table bt-table"><thead>
        <tr><th rowspan="2">규칙 / 붙인 조건</th><th rowspan="2">신호</th>
          <th colspan="2">${HN[0]} 뒤 (${h1}봉)</th><th colspan="4">${HN[1]} 뒤 (${h2}봉)</th>
          <th colspan="2">${HN[1]} 평균: 앞 / 뒤 절반</th><th rowspan="2">판정</th></tr>
        <tr><th>평균</th><th>맞은 비율</th><th>평균</th><th>맞은 비율</th><th>${P.benchName} 대비</th><th>최대↑ / ↓</th><th>앞</th><th>뒤</th></tr>
        </thead><tbody>`;
      for (const kd of KINDS) {
        const rows = rowsFor(ur, kd, cfg);
        const base = rows[0];
        for (const row of rows) {
          const title = row.filter?.desc ? descOf(row.filter, cfg) : "";
          html += `<tr class="nohover ${row.filter ? "bt-f" : "bt-base"}" title="${esc(title)}">
            <td>${row.filter ? esc(row.name) : `<b>${row.name}</b>${kd.side === "sell" ? "<small>내리면 맞음</small>" : ""}`}</td>
            <td class="num">${row.b.n}${row.a.n !== row.b.n ? `<small>${HN[0]} ${row.a.n}</small>` : ""}</td>
            <td class="num">${pc(row.a.avg)}</td><td class="num">${winCell(row.a)}</td>
            <td class="num">${pc(row.b.avg)}</td><td class="num">${winCell(row.b)}</td>
            <td class="num">${pc(row.b.vsBtc)}</td><td class="num">${pc(row.b.maxUp)} / ${pc(row.b.maxDown)}</td>
            <td class="num">${pc(row.h1.avg)}<small>${row.h1.n}개</small></td><td class="num">${pc(row.h2.avg)}<small>${row.h2.n}개</small></td>
            <td>${verdict(row, base)}</td></tr>`;
        }
        // 최근 신호 (확인용): 누르면 그 차트로
        const recent = base.list.slice(-12).reverse();
        if (recent.length) {
          html += `<tr class="nohover bt-detail"><td colspan="11"><details><summary>${kd.name} 최근 신호 ${recent.length}개 보기</summary>
            <table class="reco-table"><thead><tr><th>신호 봉</th><th>${P.what}</th><th>진입가 (다음 봉 시가)</th><th>${HN[0]} 뒤</th><th>${HN[1]} 뒤</th>
              <th>${P.benchShort}</th></tr></thead><tbody>
            ${recent.map((t) => `<tr data-market="${t.market}" data-unit="${t.unit}"${t.kr ? ` data-kr-name="${esc(t.name)}" data-kr-market="${t.kr}"` : ""}>
              <td class="num">${u === "1d" ? dayText(t.t) : barTime(t.t, u)}</td><td><b>${esc(t.name)}</b><small>${t.market.slice(4)}</small></td>
              <td class="num">${fmtPrice(t.entry)}</td><td class="num">${pc(t.r.a.ret)}</td>
              <td class="num">${t.r.b ? pc(t.r.b.ret) : `<span class="dim">대기</span>`}</td>
              <td>${t.f.btc == null ? "-" : t.f.btc ? "예" : "아니오"}</td></tr>`).join("")}
            </tbody></table></details></td></tr>`;
        }
      }
      html += `</tbody></table>`;
    }
    html += `<p class="dim">평균·맞은 비율은 비용을 뺀 값 (매도 후보는 내리면 +). ${P.benchName} 대비 = 같은 구간 ${result.asset === "stock" ? "그 종목 시장 지수(코스피·코스닥)" : "BTC"} 수익률과의 차이.
      '판정'은 기간을 앞·뒤 절반으로 나눠 <b>두 구간 모두</b> 긴 쪽(24시간 또는 5일) 평균이 기본 규칙보다 나을 때만 개선으로 봅니다 (한쪽만 좋으면 우연일 수 있음).
      줄에 마우스를 올리면 조건 내용이 보입니다. 과거 결과는 앞으로를 보장하지 않습니다.</p>`;
    el.innerHTML = html;
  }

  // '검색 시작': 봉을 새로 받고 계산
  async function run(cfg, markets, onProgress, isCancelled) {
    if (asset === "mkt") return MktFlowBt.run(onProgress, isCancelled);
    const d = asset === "stock" ? await loadStocks(cfg, onProgress, isCancelled) : await load(cfg, markets, onProgress, isCancelled);
    if (!d) return null;
    data = d;
    result = evaluate(d, cfg);
    return result;
  }

  // 조건 설정을 바꿨을 때: 받은 봉으로 다시 계산 (받을 범위가 바뀌었으면 그대로 둔다)
  function recalc(cfg) {
    if (asset === "mkt" || !data) return;
    if (data.key !== keyOf(cfg)) return;
    result = evaluate(data, cfg);
  }

  $("reco-result").addEventListener("change", (e) => {
    const a = e.target.dataset?.btasset;
    if (a) { asset = a; store.set("btAsset", a); render(reco.cfg); return; }
    const u = e.target.dataset?.btunit;
    if (!u) return;
    const set = new Set(units);
    if (e.target.checked) set.add(u); else set.delete(u);
    if (!set.size) { e.target.checked = true; return; } // 하나는 남긴다
    units = ["15m", "1h", "4h", "1d"].filter((x) => set.has(x));
    store.set("btUnits", units);
  });

  return { DEFAULTS, run, render, recalc, evaluate, hold, lastClosedBefore, get data() { return data; } };
})();
