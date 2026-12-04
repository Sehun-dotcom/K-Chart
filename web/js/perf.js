// 9단계: 추천 성과 기록 (+ 매수/매도 후보 성과). 조건을 고칠 근거로 쓴다.
//  - 추천될 때마다 시각, 가격, 조건, 점수, 그때의 조건 설정값을 저장한다 (기기별 localStorage).
//  - 같은 모드에서 같은 코인이 4시간 안에 다시 추천되면 새로 저장하지 않는다 (같은 추천의 중복 방지).
//  - 4시간, 24시간이 지나면 그 사이 15분봉으로 수익률, 최대 상승, 최대 하락을 계산하고
//    같은 구간의 비트코인 수익률도 함께 저장한다. 앱이 열려 있을 때 계산한다.

const Perf = (() => {
  const KEY = "perfLog";
  const MAX_RECORDS = 3000;
  const H = 3600 * 1000;
  const WINDOWS = [["r4", 4 * H], ["r24", 24 * H]];

  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? []; } catch { return []; } };
  const save = (list) => localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX_RECORDS)));

  // 검색 결과를 기록. 새로 저장한 개수를 돌려준다.
  function add(scan, cfg) {
    const list = load();
    const t = scan.finishedAt.getTime();
    let added = 0;
    for (const c of scan.results) {
      const dup = list.some((r) => r.mode === scan.mode && r.market === c.market && t - r.t < 4 * H);
      if (dup) continue;
      list.push({
        id: `${t}-${c.market}-${scan.mode}`,
        t, mode: scan.mode, market: c.market, name: c.name,
        price: c.price, score: c.score, reasons: c.reasons, bonus: c.bonus,
        invalidPrice: c.invalidPrice, cfg: { ...cfg }, btcTrend: scan.btc.label,
        r4: null, r24: null,
      });
      added++;
    }
    save(list);
    return added;
  }

  // 매수/매도 후보(타점) 기록. 차트에서 후보를 켜면 그 차트에 나온 후보를 저장한다 (지난 봉의 후보 포함).
  //  - 시각 = 신호 봉이 마감된 때, 가격 = 그 봉 종가. 같은 코인·봉·종류·시각은 한 번만.
  //  - 15분·1시간·4시간봉만 (일봉 후보에 4시간·24시간 결과는 맞지 않는다).
  const SIG_UNITS = { "15m": 15 * 60 * 1000, "1h": H, "4h": 4 * H };
  function addSignals(market, name, unit, bars, sigs) {
    if (!SIG_UNITS[unit] || !sigs.length) return 0;
    const list = load();
    const ids = new Set(list.map((r) => r.id));
    let added = 0;
    for (const s of sigs) {
      const t = Api.barStartMs(bars[s.i]) + SIG_UNITS[unit];
      const id = `sig-${market}-${unit}-${s.kind}-${t}`;
      if (ids.has(id) || t > Date.now()) continue;
      list.push({ id, t, mode: "sig", kind: s.kind, side: s.side, unit, market, name,
        price: s.price, reasons: [s.reason], r4: null, r24: null });
      ids.add(id);
      added++;
    }
    if (added) save(list.sort((a, b) => a.t - b.t));
    return added;
  }

  // 15분봉으로 [t, t+len) 구간의 결과. bars는 오래된 것 -> 최신.
  function windowResult(bars, t, len, entry) {
    const inWin = bars.filter((b) => {
      const s = Api.barStartMs(b);
      return s > t - 15 * 60 * 1000 && s < t + len; // 추천 시각이 들어 있는 15분봉부터
    });
    if (!inWin.length) return null;
    const hi = Math.max(...inWin.map((b) => b.high));
    const lo = Math.min(...inWin.map((b) => b.low));
    return {
      ret: inWin.at(-1).close / entry - 1,
      maxUp: hi / entry - 1,
      maxDown: lo / entry - 1,
    };
  }

  let busy = false;
  // 시간이 지난 기록의 결과를 채운다. 바뀐 게 있으면 true.
  async function update() {
    if (busy) return false;
    busy = true;
    let changed = false;
    try {
      const now = Date.now();
      const list = load();
      for (const rec of list) {
        const due = WINDOWS.filter(([k, len]) => !rec[k] && now >= rec.t + len);
        if (!due.length) continue;
        // 24시간 구간까지 한 번에: 추천 시각 + 24시간(지났으면)까지 15분봉 200개 = 50시간치
        const end = Math.min(now, rec.t + 24 * H + 15 * 60 * 1000);
        try {
          const [bars, btc] = [
            await Api.getCandlesBefore(rec.market, "15m", 200, end),
            await Api.getCandlesBefore("KRW-BTC", "15m", 200, end),
          ];
          const btcEntry = btc.find((b) => Api.barStartMs(b) + 15 * 60 * 1000 > rec.t)?.open;
          for (const [k, len] of due) {
            const r = windowResult(bars, rec.t, len, rec.price);
            if (!r) continue;
            const b = btcEntry ? windowResult(btc, rec.t, len, btcEntry) : null;
            rec[k] = { ...r, btc: b ? b.ret : null };
            changed = true;
          }
        } catch {
          // 조회 실패는 다음 갱신 때 다시 시도
        }
      }
      if (changed) {
        // 계산하는 동안 새 추천이 저장됐을 수 있으므로 최신 목록에 결과만 합친다
        const fresh = load();
        const byId = new Map(list.map((r) => [r.id, r]));
        for (const r of fresh) {
          const u = byId.get(r.id);
          if (u) { r.r4 = r.r4 ?? u.r4; r.r24 = r.r24 ?? u.r24; }
        }
        save(fresh);
      }
    } finally {
      busy = false;
    }
    return changed;
  }

  // 요약 묶음: 추천 2가지 + 타점 후보 4가지. sign: 매도 후보는 '내려가면 맞음'이라 -1을 곱해 같은 기준으로 본다.
  const GROUPS = [
    { key: "rising", sign: 1, match: (r) => r.mode === "rising" },
    { key: "oversold", sign: 1, match: (r) => r.mode === "oversold" },
    { key: "sig:trend", sign: 1, match: (r) => r.mode === "sig" && r.kind === "trend" },
    { key: "sig:oversold", sign: 1, match: (r) => r.mode === "sig" && r.kind === "oversold" },
    { key: "sig:combo", sign: 1, match: (r) => r.mode === "sig" && r.kind === "combo" },
    { key: "sig:trendOut", sign: -1, match: (r) => r.mode === "sig" && r.kind === "trendOut" },
    { key: "sig:overheat", sign: -1, match: (r) => r.mode === "sig" && r.kind === "overheat" },
  ];

  // 묶음별 요약: 개수, 결과가 나온 개수, 평균 수익률, 맞은 비율, 비트코인 대비 평균 초과 수익
  //  (매도 후보는 부호를 뒤집는다: 매도 뒤 5% 내리면 +5%로 센다. 최대↑/↓는 가격 그대로)
  function summary(list) {
    const out = {};
    for (const g of GROUPS) {
      const recs = list.filter(g.match);
      out[g.key] = { count: recs.length, sign: g.sign };
      for (const [k] of WINDOWS) {
        const done = recs.filter((r) => r[k]);
        const avg = (f) => (done.length ? done.reduce((a, r) => a + f(r), 0) / done.length : null);
        const withBtc = done.filter((r) => r[k].btc != null);
        out[g.key][k] = {
          n: done.length,
          avgRet: avg((r) => g.sign * r[k].ret),
          winRate: done.length ? done.filter((r) => g.sign * r[k].ret > 0).length / done.length : null,
          avgMaxUp: avg((r) => r[k].maxUp),
          avgMaxDown: avg((r) => r[k].maxDown),
          avgVsBtc: withBtc.length ? withBtc.reduce((a, r) => a + g.sign * (r[k].ret - r[k].btc), 0) / withBtc.length : null,
        };
      }
    }
    return out;
  }

  return { load, add, addSignals, update, summary, GROUPS };
})();
