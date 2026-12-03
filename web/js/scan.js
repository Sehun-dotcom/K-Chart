// 코인 추천 '후보' 검색. 상승을 보장하지 않는다. 조건에 맞는 코인이 없으면 "후보 없음"이 정상이다.
// 지표 계산은 Ind(indicators.js)를 쓰고, 여기서는 조건 판정만 한다.
// 마감된 봉만 쓴다: 업비트가 주는 가장 최근 봉은 진행 중이므로 항상 뺀다.

const Scan = (() => {
  // 초기값. 추천 탭의 '조건 설정'에서 바꿀 수 있다 (기기별 저장).
  const DEFAULTS = {
    minValueEok: 30,   // 24시간 거래대금 하한 (억 원)
    rsiMax: 70,        // 15분·1시간 RSI가 이 값 이상이면 제외 (추격 방지)
    maxGapPct: 5,      // 1시간봉 종가가 MA50보다 이 % 넘게 위면 제외 (추격 방지)
    volBoost: 1.5,     // 가점: 1시간봉 직전 거래량이 20봉 평균의 이 배 이상
    breakoutBars: 20,  // 가점: 1시간봉 종가가 앞선 이 봉 수의 최고가를 넘음
    zoneRoomPct: 3,    // 가점: 1시간봉 기준 바로 위 매물대까지 이 % 이상 여유 (없으면 여유 있음)
    osLow: 25,         // 과매도 반등: 4시간 RSI 하한
    osHigh: 30,        // 과매도 반등: 4시간 RSI 상한
    patternMaxAgo: 10, // 차트 패턴: 이 봉 수보다 오래전에 돌파한 패턴은 목록에서 뺀다
  };

  const UNITS = ["15m", "1h", "4h"];
  const NEED = 110; // VWMA100 + 기울기 확인에 필요한 마감 봉 수

  // 마감된 봉 기준으로 한 봉(unit)의 상태를 계산
  function unitState(barsWithLive) {
    const bars = barsWithLive.slice(0, -1); // 진행 중인 봉 제외
    if (bars.length < NEED) return null;
    const closes = bars.map((b) => b.close);
    const vols = bars.map((b) => b.volume);
    const ma50 = Ind.sma(closes, 50);
    const vw = Ind.vwma(closes, vols, 100);
    const close = closes.at(-1);
    return {
      bars,
      close,
      ma50: ma50.at(-1),
      ma50Slope: Ind.slope(ma50, 5),
      vwma100: vw.at(-1),
      rsi: Ind.rsi(closes, 14).at(-1),
      // volumeRatio는 마지막 봉을 진행 중으로 보고 빼므로, 진행 중 봉이 붙은 원본 배열을 넘긴다
      volRatio: Ind.volumeRatio(barsWithLive.map((b) => b.volume), 20),
    };
  }

  // 비트코인 4시간 추세: 종가와 MA50의 위치, MA50 방향
  function btcTrend(s) {
    if (!s) return { label: "알 수 없음", warn: false };
    const above = s.close > s.ma50, rising = s.ma50Slope > 0;
    if (above && rising) return { label: "상승 (종가 > MA50, MA50 상승)", warn: false };
    if (!above && !rising) return { label: "하락 (종가 < MA50, MA50 하락)", warn: true };
    return { label: `혼조 (종가 ${above ? ">" : "<"} MA50, MA50 ${rising ? "상승" : "하락"})`, warn: !rising };
  }

  // 한 봉에서 상승 정렬 기본 조건: 종가 > MA50, MA50 상승 중, 종가 > VWMA100
  const risingUnitOk = (s) => !!s && s.close > s.ma50 && s.ma50Slope > 0 && s.close > s.vwma100;

  // 상승 정렬 판정. 반환: { ok, reasons[], bonus[], excluded?, invalidPrice }
  function judgeRising(st, cfg) {
    if (!UNITS.every((u) => st[u])) return { ok: false, excluded: "봉 부족" };
    if (!UNITS.every((u) => risingUnitOk(st[u]))) return { ok: false };
    // 추격 방지
    if (st["15m"].rsi >= cfg.rsiMax || st["1h"].rsi >= cfg.rsiMax) return { ok: false, excluded: "RSI 과열" };
    const gap = (st["1h"].close / st["1h"].ma50 - 1) * 100;
    if (gap > cfg.maxGapPct) return { ok: false, excluded: "MA50 이격 과다" };

    // 가점 (1시간봉 기준)
    const h = st["1h"];
    const bonus = [];
    if (h.volRatio != null && h.volRatio >= cfg.volBoost) bonus.push(`거래량 ${h.volRatio.toFixed(1)}배`);
    const prevHigh = Math.max(...h.bars.slice(-1 - cfg.breakoutBars, -1).map((b) => b.high));
    if (h.close > prevHigh) bonus.push(`${cfg.breakoutBars}봉 고점 돌파`);
    const zone = Ind.volumeZones(h.bars, h.close).above;
    const room = zone ? (zone.low / h.close - 1) * 100 : null;
    if (room == null || room >= cfg.zoneRoomPct) bonus.push(room == null ? "위 매물대 없음" : `위 매물대까지 +${room.toFixed(1)}%`);

    return {
      ok: true,
      reasons: ["15분·1시간·4시간 모두 종가 > MA50, MA50 상승, 종가 > VWMA100",
        `RSI 15분 ${st["15m"].rsi.toFixed(0)} · 1시간 ${h.rsi.toFixed(0)}`, `1시간 MA50 이격 +${gap.toFixed(1)}%`],
      bonus,
      score: bonus.length,
      invalidPrice: h.ma50, // 1시간봉이 MA50 아래로 마감하면 무효
      invalidText: "1시간봉이 MA50 아래로 마감",
    };
  }

  // 과매도 반등 판정: 4시간 RSI가 osLow~osHigh 안
  function judgeOversold(s4, cfg) {
    if (!s4) return { ok: false, excluded: "봉 부족" };
    if (!(s4.rsi >= cfg.osLow && s4.rsi <= cfg.osHigh)) return { ok: false };
    const low20 = Math.min(...s4.bars.slice(-20).map((b) => b.low));
    return {
      ok: true,
      reasons: [`4시간 RSI ${s4.rsi.toFixed(1)}`],
      bonus: [],
      score: cfg.osHigh - s4.rsi, // RSI가 낮을수록 위
      invalidPrice: low20,
      invalidText: "최근 20개 4시간봉 최저가 이탈",
    };
  }

  // 검색 실행. markets: [{market, korean_name}], onProgress(done, total, market)
  // isCancelled(): true면 중단. 요청은 서버가 한 줄로 세워 요청 제한을 지킨다.
  async function run(mode, cfg, markets, onProgress, isCancelled) {
    const startedAt = new Date();
    const tickers = await Api.getTickers(markets.map((m) => m.market));
    const value = new Map(tickers.map((t) => [t.market, t]));
    const minValue = cfg.minValueEok * 1e8;

    const excluded = {};
    const addEx = (why) => { excluded[why] = (excluded[why] ?? 0) + 1; };
    const targets = markets.filter((m) => {
      const ok = (value.get(m.market)?.value24h ?? 0) >= minValue;
      if (!ok) addEx("거래대금 부족");
      return ok;
    });

    // 비트코인 4시간 추세 (경고용)
    const btc = btcTrend(unitState(await Api.getRecentCandles("KRW-BTC", "4h", 200)));

    if (mode === "pattern") {
      const r = await runPattern(cfg, targets, value, onProgress, isCancelled, addEx);
      return r && { mode, ...r, excluded, btc, checked: targets.length, startedAt, finishedAt: new Date() };
    }

    const units = mode === "rising" ? UNITS : ["4h"];
    const results = [];
    for (let i = 0; i < targets.length; i++) {
      if (isCancelled()) return null;
      const m = targets[i];
      onProgress(i, targets.length, m);
      try {
        const st = {};
        for (const u of units) {
          st[u] = unitState(await Api.getRecentCandles(m.market, u, 200));
          // 상승 정렬은 앞 봉에서 이미 탈락하면 나머지 봉을 조회하지 않는다 (요청 절약)
          if (mode === "rising" && !risingUnitOk(st[u])) break;
        }
        // 중간에 탈락해 조회를 멈췄으면 그 봉이 null(봉 부족)인지, 조건 미달인지 구분한다
        const stopped = mode === "rising" && units.find((u) => !risingUnitOk(st[u]));
        const r = mode === "rising"
          ? (stopped ? { ok: false, excluded: st[stopped] === null ? "봉 부족" : undefined } : judgeRising(st, cfg))
          : judgeOversold(st["4h"], cfg);
        if (r.excluded) addEx(r.excluded);
        if (r.ok) {
          results.push({ ...r, market: m.market, name: m.korean_name,
            price: value.get(m.market).price, value24h: value.get(m.market).value24h });
        }
      } catch (e) {
        addEx("조회 실패");
      }
    }
    onProgress(targets.length, targets.length, null);
    results.sort((a, b) => b.score - a.score || b.value24h - a.value24h);
    return { mode, results, excluded, btc, checked: targets.length, startedAt, finishedAt: new Date() };
  }

  // 차트 패턴 검색: 코인마다 1시간·4시간·일봉에서 가장 최근 패턴 1개씩 (Ind.chartPattern).
  // 정렬: 최근 3봉 안에 돌파 → 아직 진행 중(꼭짓점 가까운 순) → 그보다 오래전 돌파.
  const PATTERN_UNITS = ["1h", "4h", "1d"];
  async function runPattern(cfg, targets, value, onProgress, isCancelled, addEx) {
    const results = [];
    for (let i = 0; i < targets.length; i++) {
      if (isCancelled()) return null;
      const m = targets[i];
      onProgress(i, targets.length, m);
      for (const u of PATTERN_UNITS) {
        try {
          const bars = await Api.getRecentCandles(m.market, u, 200);
          const p = Ind.chartPattern(bars, cfg.swingN);
          if (!p.type) continue;
          const b = p.breakout;
          if (b && b.ago > cfg.patternMaxAgo) { addEx("오래전 돌파"); continue; }
          const rank = b ? (b.ago <= 3 ? 0 : 2) : 1;
          results.push({ market: m.market, name: m.korean_name, unit: u, pattern: p, rank,
            price: value.get(m.market).price, value24h: value.get(m.market).value24h });
        } catch (e) {
          addEx("조회 실패");
        }
      }
    }
    onProgress(targets.length, targets.length, null);
    const near = (r) => r.pattern.breakout?.ago ?? r.pattern.remain ?? 999;
    results.sort((a, b) => a.rank - b.rank || near(a) - near(b) || b.value24h - a.value24h);
    return { results };
  }

  return { DEFAULTS, run };
})();
