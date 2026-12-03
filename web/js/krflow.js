// 국내주식 수급 쏠림 '후보' 검색 (네이버 금융, 키·로그인 없음).
// 외국인과 기관이 함께 순매수하는 종목. 상승을 보장하지 않는다. 조건에 맞는 종목이 없으면 "후보 없음"이 정상이다.
//  - 의미 있는 매수: 수량만이 아니라 '그날 거래량 대비 순매수 비율'과 '함께 순매수한 연속 일수'로 본다.
//  - 네이버 데이터에는 연기금 구분이 없다. 기관 = 연기금 포함 기관 합계 (중복 계산 없음).
//  - 최근 날짜가 오늘이고 장중(또는 18시 전)이면 '잠정', 아니면 '확정'으로 표시한다.

const KrFlow = (() => {
  // 초기값. 추천 탭 '조건 설정'에서 바꿀 수 있다 (기기별 저장).
  const DEFAULTS = {
    krTopN: 100,     // 코스피·코스닥 각각 시가총액 상위 몇 종목을 볼지 (ETF 제외 전 기준, 최대 100)
    krMinRatio: 2,   // 외국인·기관 각각 순매수가 그날 거래량의 이 % 이상
    krMinDays: 1,    // 외국인·기관이 함께 순매수한 연속 일수가 이 값 이상
  };
  const MARKETS = ["KOSPI", "KOSDAQ"];
  const DAYS = 20; // 종목마다 받아 오는 날짜 수

  // 한국 시간 기준 오늘 (YYYYMMDD)과 시각
  function kstNow() {
    const d = new Date(Date.now() + 9 * 3600 * 1000);
    return { date: d.toISOString().slice(0, 10).replace(/-/g, ""), hour: d.getUTCHours() };
  }

  // 최근 날짜 데이터가 잠정인지 확정인지
  function finality(latestDate, marketStatus) {
    const now = kstNow();
    if (latestDate !== now.date) return "확정";
    return marketStatus === "OPEN" || now.hour < 18 ? "잠정" : "확정";
  }

  // 한 종목 판정. rows: 최신 날짜가 먼저.
  function judge(rows, cfg) {
    const r0 = rows[0];
    if (!r0 || !r0.volume) return { ok: false, excluded: "거래량 없음" };
    if (r0.foreign == null || r0.organ == null) return { ok: false, excluded: "수급 값 없음" };
    const fr = r0.foreign / r0.volume, or = r0.organ / r0.volume;
    // 함께 순매수한 연속 일수 (최근 날짜부터 거꾸로)
    let days = 0;
    for (const r of rows) {
      if (r.foreign > 0 && r.organ > 0) days++;
      else break;
    }
    const min = cfg.krMinRatio / 100;
    if (!(fr >= min && or >= min && days >= cfg.krMinDays)) return { ok: false };
    // 함께 산 기간의 합계 (그 기간 거래량 대비)
    const span = rows.slice(0, days);
    const vol = span.reduce((a, r) => a + r.volume, 0);
    const sumF = span.reduce((a, r) => a + r.foreign, 0), sumO = span.reduce((a, r) => a + r.organ, 0);
    return {
      ok: true, days, fr, or,
      spanRatio: vol > 0 ? (sumF + sumO) / vol : null,
      amount: (r0.foreign + r0.organ) * r0.close, // 최근 날짜 외국인+기관 순매수 금액 (대략, 종가 기준)
      date: r0.date,
    };
  }

  // 검색. onProgress(done, total, stock), isCancelled(): true면 중단
  async function run(cfg, onProgress, isCancelled) {
    const startedAt = new Date();
    const excluded = {};
    const addEx = (why) => { excluded[why] = (excluded[why] ?? 0) + 1; };
    let stocks = [], marketStatus = null;
    for (const m of MARKETS) {
      const r = await Api.getKrStocks(m, Math.min(100, Math.max(1, cfg.krTopN)));
      stocks = stocks.concat(r.stocks);
      marketStatus ??= r.marketStatus;
    }
    const results = [];
    for (let i = 0; i < stocks.length; i++) {
      if (isCancelled()) return null;
      const s = stocks[i];
      onProgress(i, stocks.length, s);
      try {
        const rows = await Api.getKrTrend(s.code, DAYS);
        const j = judge(rows, cfg);
        if (j.excluded) addEx(j.excluded);
        if (j.ok) results.push({ ...s, ...j, rows, state: finality(j.date, marketStatus) });
      } catch (e) {
        addEx("조회 실패");
      }
    }
    onProgress(stocks.length, stocks.length, null);
    // 연속 일수가 긴 순, 같으면 최근 날짜 비율 합이 큰 순
    results.sort((a, b) => b.days - a.days || (b.fr + b.or) - (a.fr + a.or));
    return { mode: "krflow", results, excluded, checked: stocks.length, marketStatus, startedAt, finishedAt: new Date() };
  }

  return { DEFAULTS, run, finality };
})();
