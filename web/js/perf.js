// 9단계: 추천 성과 기록. 조건을 고칠 근거로 쓴다.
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

  // 모드별 요약: 개수, 결과가 나온 개수, 평균 수익률, 플러스 비율, 비트코인 대비 평균 초과 수익
  function summary(list) {
    const out = {};
    for (const mode of ["rising", "oversold"]) {
      const recs = list.filter((r) => r.mode === mode);
      out[mode] = { count: recs.length };
      for (const [k] of WINDOWS) {
        const done = recs.filter((r) => r[k]);
        const avg = (f) => (done.length ? done.reduce((a, r) => a + f(r), 0) / done.length : null);
        const withBtc = done.filter((r) => r[k].btc != null);
        out[mode][k] = {
          n: done.length,
          avgRet: avg((r) => r[k].ret),
          winRate: done.length ? done.filter((r) => r[k].ret > 0).length / done.length : null,
          avgMaxUp: avg((r) => r[k].maxUp),
          avgMaxDown: avg((r) => r[k].maxDown),
          avgVsBtc: withBtc.length ? withBtc.reduce((a, r) => a + (r[k].ret - r[k].btc), 0) / withBtc.length : null,
        };
      }
    }
    return out;
  }

  return { load, add, update, summary };
})();
