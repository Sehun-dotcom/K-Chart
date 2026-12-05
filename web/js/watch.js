// 관심 종목 점검 (추천 탭 [관심 점검]). 즐겨찾기(★)한 코인·주식을 이 앱의 기존 기준으로 한 번에 점검한다.
// 새 기준을 만들지 않는다:
//  - 추세 정렬: 코인 1시간·4시간봉 = 상승 정렬 조건 (종가 > MA50, MA50 상승, 종가 > VWMA100)
//              주식 일봉·주봉 = 주식 정렬 조건 (종가 > MA20, MA20 상승, 종가 > VWMA100)
//  - RSI(14), 최근 매수/매도 후보 (Ind.signals), 20봉 돌파와 강도 (Ind.breakout)
// 마감된 봉만 본다. 모두 '후보'·참고이며 매수/매도 권유가 아니다.

const Watch = (() => {
  // 한 시간대의 정렬 상태. bars = 마감된 봉만.
  function unitState(bars, maLen) {
    if (bars.length < Math.max(maLen, 100) + 6) return null;
    const closes = bars.map((b) => b.close), vols = bars.map((b) => b.volume);
    const ma = Ind.sma(closes, maLen), vw = Ind.vwma(closes, vols, 100);
    const close = closes.at(-1), m = ma.at(-1), v = vw.at(-1), slope = Ind.slope(ma, 5);
    const above = close > m, up = slope > 0, overVw = close > v;
    return { close, ma: m, above, up, overVw, ok: above && up && overVw, gap: close / m - 1 };
  }

  // 한 종목 점검
  async function check(market) {
    const stock = Api.isStock(market);
    let units, sigBars, brkBars, rsiBars;
    if (stock) {
      // 마지막 봉은 오늘(진행 중일 수 있음). 700개 = 주봉 VWMA100(100주)에 충분한 양 (주식 정렬과 같음)
      const raw = await Api.getCandles(market, "1d", 700);
      const daily = Api.krClosedOnly(raw);
      const weekly = Api.krWeekly(daily);
      // 이번 주가 아직 안 끝났으면 (금요일 장 마감 전) 마지막 주는 진행 중 → 뺀다 (주식 정렬과 같은 처리)
      const now = Api.kstNow(), wd = now.getUTCDay(), mins = now.getUTCHours() * 60 + now.getUTCMinutes();
      const thisMon = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 9) / 1000 - ((wd + 6) % 7) * 86400;
      const weekDone = wd === 6 || wd === 0 || (wd === 5 && mins >= 15 * 60 + 40);
      if (!weekDone && weekly.at(-1)?.time === thisMon) weekly.pop();
      units = [["일봉", unitState(daily, 20)], ["주봉", unitState(weekly, 20)]];
      sigBars = raw; brkBars = raw; rsiBars = daily;
    } else {
      const h1 = await Api.getRecentCandles(market, "1h", 200);
      const h4 = await Api.getRecentCandles(market, "4h", 200);
      units = [["1시간", unitState(h1.slice(0, -1), 50)], ["4시간", unitState(h4.slice(0, -1), 50)]];
      sigBars = h1; brkBars = h1; rsiBars = h1.slice(0, -1);
    }
    const rsi = Ind.rsi(rsiBars.map((b) => b.close), 14).at(-1);
    const sigs = Ind.signals(sigBars);
    const sig = sigs.at(-1);
    const brk = Ind.breakout(brkBars);
    const okCount = units.filter(([, u]) => u?.ok).length;
    const price = sigBars.at(-1)?.close;
    return {
      market, stock, units, rsi, price, okCount,
      sig: sig ? { ...sig, ago: sigBars.length - 1 - sig.i } : null,
      brk,
      unit: stock ? "1d" : "1h",
      status: okCount === 2 ? "정렬" : okCount === 1 ? "부분" : "이탈",
    };
  }

  // 점검 실행. names(market) → 이름. onProgress(done, total, {korean_name})
  async function run(favs, names, onProgress, isCancelled) {
    const startedAt = new Date();
    const excluded = {};
    const results = [];
    for (let i = 0; i < favs.length; i++) {
      if (isCancelled()) return null;
      const m = favs[i];
      onProgress(i, favs.length, { korean_name: names(m) });
      try {
        results.push({ ...(await check(m)), name: names(m) });
      } catch (e) {
        excluded["조회 실패"] = (excluded["조회 실패"] ?? 0) + 1;
      }
    }
    onProgress(favs.length, favs.length, null);
    const rank = { 정렬: 0, 부분: 1, 이탈: 2 };
    results.sort((a, b) => rank[a.status] - rank[b.status] || (a.stock - b.stock) || a.name.localeCompare(b.name, "ko"));
    return { mode: "watch", results, excluded, checked: favs.length, startedAt, finishedAt: new Date() };
  }

  return { run };
})();
