// 국내주식 수급 쏠림 '후보' 검색과 주도 섹터 (네이버 금융, 키·로그인 없음).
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

  // ---------- 업종(섹터) ----------
  // 종목 → 업종 소속은 자주 바뀌지 않으므로 기기에 7일 저장해 다시 쓴다. 업종 등락률은 매번 새로 받는다.
  const SECTOR_KEY = "krSectorMap";
  const SECTOR_DAYS = 7;

  async function loadSectors(onNote) {
    const industries = await Api.getKrIndustries();
    const saved = store.get(SECTOR_KEY, null);
    let map = saved?.map;
    if (!map || Date.now() - saved.at > SECTOR_DAYS * 86400000) {
      map = {};
      for (let k = 0; k < industries.length; k++) {
        onNote?.(`업종 소속 받는 중 ${k + 1} / ${industries.length}`);
        for (const code of await Api.getKrIndustryCodes(industries[k].no)) map[code] = industries[k].no;
      }
      store.set(SECTOR_KEY, { at: Date.now(), map });
    }
    return { map, byNo: new Map(industries.map((g) => [g.no, g])) };
  }

  // 업종별 합산 (조회한 종목만). 5일 외국인+기관 순매수 금액이 큰 순.
  //  - 금액 = 순매수 수량 × 그날 종가 (대략)
  //  - 함께 산 종목 = 최근 날짜에 외국인·기관이 모두 순매수한 종목
  function sectorSummary(stats, sectors) {
    const agg = new Map();
    for (const s of stats) {
      const no = sectors.map[s.code] ?? 0;
      const a = agg.get(no) ?? { no, n: 0, both: 0, amt1: 0, amt5: 0, members: [] };
      a.n++;
      if (s.both) a.both++;
      a.amt1 += s.amt1;
      a.amt5 += s.amt5;
      a.members.push(s);
      agg.set(no, a);
    }
    return [...agg.values()].map((a) => {
      const g = sectors.byNo.get(a.no);
      return { ...a, name: g?.name ?? "미분류", changeRate: g?.changeRate ?? null,
        riseRatio: g && g.total ? g.rise / g.total : null, total: g?.total ?? null,
        top: a.members.sort((x, y) => y.amt5 - x.amt5).slice(0, 3).map((m) => m.name) };
    }).sort((x, y) => y.amt5 - x.amt5);
  }

  // 한 종목의 업종 합산용 값 (조건 통과 여부와 상관없이)
  function stockStat(s, rows) {
    const amt = (r) => ((r.foreign ?? 0) + (r.organ ?? 0)) * (r.close ?? 0);
    const r0 = rows[0];
    const c0 = rows[0]?.close, c5 = rows[5]?.close; // 최근 날짜 종가, 5거래일 전 종가
    return { code: s.code, name: s.name, amt1: r0 ? amt(r0) : 0,
      amt5: rows.slice(0, 5).reduce((a, r) => a + amt(r), 0),
      chg5: c0 && c5 ? c0 / c5 - 1 : null,
      both: !!r0 && r0.foreign > 0 && r0.organ > 0 };
  }

  // 검색. onProgress(done, total, stock), isCancelled(): true면 중단
  async function run(cfg, onProgress, isCancelled, onNote) {
    const startedAt = new Date();
    const excluded = {};
    const addEx = (why) => { excluded[why] = (excluded[why] ?? 0) + 1; };
    let sectors = { map: {}, byNo: new Map() }, sectorError = null;
    try { sectors = await loadSectors(onNote); } catch (e) { sectorError = e.message; }
    let stocks = [], marketStatus = null;
    for (const m of MARKETS) {
      const r = await Api.getKrStocks(m, Math.min(100, Math.max(1, cfg.krTopN)));
      stocks = stocks.concat(r.stocks);
      marketStatus ??= r.marketStatus;
    }
    const results = [], stats = [];
    for (let i = 0; i < stocks.length; i++) {
      if (isCancelled()) return null;
      const s = stocks[i];
      onProgress(i, stocks.length, s);
      try {
        const rows = await Api.getKrTrend(s.code, DAYS);
        stats.push(stockStat(s, rows));
        const j = judge(rows, cfg);
        if (j.excluded) addEx(j.excluded);
        const sector = sectors.byNo.get(sectors.map[s.code])?.name ?? "미분류";
        if (j.ok) results.push({ ...s, ...j, rows, sector, state: finality(j.date, marketStatus) });
      } catch (e) {
        addEx("조회 실패");
      }
    }
    onProgress(stocks.length, stocks.length, null);
    // 연속 일수가 긴 순, 같으면 최근 날짜 비율 합이 큰 순
    results.sort((a, b) => b.days - a.days || (b.fr + b.or) - (a.fr + a.or));
    return { mode: "krflow", results, excluded, checked: stocks.length, marketStatus, startedAt, finishedAt: new Date(),
      sectors: sectorSummary(stats, sectors), sectorError,
      // 시장 지도의 '5일 등락'·'외국인+기관 5일' 색에 쓰는 종목별 값 (조회한 시가총액 상위 종목만)
      stockStats: Object.fromEntries(stats.map((s) => [s.code, { chg5: s.chg5, amt5: s.amt5 }])) };
  }

  return { DEFAULTS, run, finality };
})();
