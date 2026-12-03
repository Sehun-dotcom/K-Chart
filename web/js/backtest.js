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
  };
  const UNIT_SEC = { "15m": 900, "1h": 3600, "4h": 14400 };
  const HOLD = { "15m": [16, 96], "1h": [4, 24], "4h": [1, 6] }; // [4시간, 24시간]에 해당하는 봉 수
  const MIN_N = 20; // 이보다 적으면 '표본 적음'

  const KINDS = [
    { kind: "trend", side: "buy", name: "▲ 추세 진입" },
    { kind: "oversold", side: "buy", name: "▲ 과매도 반등" },
    { kind: "trendOut", side: "sell", name: "▼ 추세 이탈" },
    { kind: "overheat", side: "sell", name: "▼ 과열 꺾임" },
  ];

  // 매수 후보에 하나씩 붙여 보는 조건 (모두 이 앱에 이미 있는 기준)
  const FILTERS = [
    { id: "btc", name: "BTC 4시간 상승 중일 때만", desc: "BTC 4시간봉 종가 > MA50, MA50 상승 (추천 탭 BTC 추세와 같은 기준)" },
    { id: "htf", name: "4시간봉도 상승 정렬일 때만", desc: "같은 코인 4시간봉 종가 > MA50, MA50 상승, 종가 > VWMA100", units: ["15m", "1h"] },
    { id: "vol", name: "거래량 늘었을 때만", desc: (c) => `신호 봉 거래량 ≥ 직전 20봉 평균 × ${c.volBoost}` },
    { id: "brk", name: "고점 돌파일 때만", desc: (c) => `신호 봉 종가 > 직전 ${c.breakoutBars}봉 최고가` },
    { id: "zone", name: "위 매물대 여유 있을 때만", desc: (c) => `바로 위 강한 매물대까지 ${c.zoneRoomPct}% 이상 (없으면 통과)` },
  ];

  let data = null;     // 마지막으로 받은 봉 { key, units, coins, btc, btc4h, at }
  let result = null;   // 마지막 계산 결과
  let units = store.get("btUnits", ["1h", "4h"]);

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
    const maxHours = Math.max(...want.map((u) => (cfg.btBars * UNIT_SEC[u]) / 3600));
    const need4h = Math.max(want.includes("4h") ? cfg.btBars : 0, Math.ceil(maxHours / 4) + 120);
    const fetchUnits = [...new Set([...want, "4h"])];
    const count = (u) => (u === "4h" ? need4h : cfg.btBars);

    const coins = [];
    const steps = top.length * fetchUnits.length;
    let step = 0;
    for (const market of top) {
      const bars = {};
      for (const u of fetchUnits) {
        if (isCancelled()) return null;
        onProgress(step++, steps, { korean_name: `${names.get(market) ?? market} ${UNIT_NAMES[u]}봉` });
        try { bars[u] = await Api.getCandles(market, u, count(u)); } catch { bars[u] = []; }
      }
      coins.push({ market, name: names.get(market) ?? market, bars });
    }
    onProgress(steps, steps, null);
    const btc = coins.find((c) => c.market === "KRW-BTC");
    return {
      key: `${cfg.btCoins}|${cfg.btBars}|${cfg.minValueEok}|${want.join(",")}`,
      units: want, at: new Date(),
      coins: coins.filter((c) => c.market !== "KRW-BTC" || btcInTop),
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
    const out = { units: {}, at: d.at, coins: d.coins.length };
    const btc4 = d.btc["4h"]?.length ? trendState(d.btc["4h"]) : null;
    for (const u of d.units) {
      const len = UNIT_SEC[u], [h1, h2] = HOLD[u];
      const btcBars = d.btc[u] ?? [];
      const btcIdx = new Map(btcBars.map((b, i) => [b.time, i]));
      const trades = [];
      let from = Infinity, to = -Infinity;
      for (const coin of d.coins) {
        const bars = coin.bars[u];
        if (!bars || bars.length < 120) continue;
        const n = bars.length, lastClosed = n - 2;
        from = Math.min(from, bars[0].time); to = Math.max(to, bars[lastClosed].time);
        const htf = u !== "4h" && coin.bars["4h"]?.length ? trendState(coin.bars["4h"]) : null;
        const vols = bars.map((b) => b.volume);
        for (const s of Ind.signals(bars)) {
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
          const jb = btc4 ? lastClosedBefore(btc4.bars, 14400, endSec) : -1;
          const jh = htf ? lastClosedBefore(htf.bars, 14400, endSec) : -1;
          const f = {
            btc: jb >= 0 ? btc4.up(jb) : null,
            htf: htf ? (jh >= 0 ? htf.aligned(jh) : null) : null,
            vol: avg > 0 ? vols[s.i] >= avg * cfg.volBoost : null,
            brk: Number.isFinite(prevHigh) ? s.price > prevHigh : null,
            zone: s.side === "buy" ? (!zone || (zone.low / s.price - 1) * 100 >= cfg.zoneRoomPct) : null,
          };
          trades.push({ market: coin.market, name: coin.name, unit: u, kind: s.kind, side: s.side,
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

  function rowsFor(unitRes, kindDef, cfg) {
    const fee = cfg.btFeePct / 100;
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
      const fs = FILTERS.filter((f) => !f.units || f.units.includes(all[0]?.unit ?? ""));
      for (const f of fs) rows.push(row(`+ ${f.name}`, all.filter((t) => t.f[f.id] === true), f));
      if (fs.length > 1) rows.push(row("+ 위 조건 모두", all.filter((t) => fs.every((f) => t.f[f.id] === true)), { id: "all" }));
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
  const barTime = (sec, u) => {
    const d = new Date(sec * 1000);
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  };

  function unitPicker() {
    return `<div class="bt-units">검증할 봉:
      ${["15m", "1h", "4h"].map((u) => `<label><input type="checkbox" data-btunit="${u}" ${units.includes(u) ? "checked" : ""}> ${UNIT_NAMES[u]}</label>`).join("")}
      <small class="dim">봉을 바꾸면 '검색 시작'으로 다시 받아야 합니다</small></div>`;
  }

  function render(cfg) {
    const el = $("reco-result");
    if (!result) {
      el.innerHTML = unitPicker() + `<p class="dim">'검색 시작'을 누르면 거래대금 상위 ${cfg.btCoins}개 코인의 과거 봉
        ${cfg.btBars}개씩을 받아 매수/매도 후보 규칙을 돌려 봅니다 (봉 2개 기준 약 30~60초).</p>`;
      return;
    }
    const fee = cfg.btFeePct;
    let html = unitPicker() + `<p class="dim">받은 시각 ${result.at.toLocaleTimeString("ko-KR")} · 코인 ${result.coins}개
      · 수수료 왕복 ${fee}% 반영 (매수 후보만) · 조건 설정을 바꾸면 받은 봉으로 바로 다시 계산합니다</p>`;
    for (const u of Object.keys(result.units)) {
      const ur = result.units[u];
      const [h1, h2] = HOLD[u];
      if (!ur.trades.length) { html += `<h4 class="kr-h">${UNIT_NAMES[u]}봉</h4><p class="dim">신호 없음</p>`; continue; }
      const days = Math.round((ur.to - ur.from) / 86400);
      html += `<h4 class="kr-h">${UNIT_NAMES[u]}봉 · ${dayText(ur.from)} ~ ${dayText(ur.to)} (${days}일) · 신호 ${ur.trades.length}개
        <small class="dim">앞/뒤 절반 기준 ${barTime(ur.mid, u)}</small></h4>
        <table class="reco-table bt-table"><thead>
        <tr><th rowspan="2">규칙 / 붙인 조건</th><th rowspan="2">신호</th>
          <th colspan="2">4시간 뒤 (${h1}봉)</th><th colspan="4">24시간 뒤 (${h2}봉)</th>
          <th colspan="2">24시간 평균: 앞 / 뒤 절반</th><th rowspan="2">판정</th></tr>
        <tr><th>평균</th><th>맞은 비율</th><th>평균</th><th>맞은 비율</th><th>BTC 대비</th><th>최대↑ / ↓</th><th>앞</th><th>뒤</th></tr>
        </thead><tbody>`;
      for (const kd of KINDS) {
        const rows = rowsFor(ur, kd, cfg);
        const base = rows[0];
        for (const row of rows) {
          const title = row.filter?.desc ? (typeof row.filter.desc === "function" ? row.filter.desc(cfg) : row.filter.desc) : "";
          html += `<tr class="nohover ${row.filter ? "bt-f" : "bt-base"}" title="${esc(title)}">
            <td>${row.filter ? esc(row.name) : `<b>${row.name}</b>${kd.side === "sell" ? "<small>내리면 맞음</small>" : ""}`}</td>
            <td class="num">${row.b.n}${row.a.n !== row.b.n ? `<small>4시간 ${row.a.n}</small>` : ""}</td>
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
            <table class="reco-table"><thead><tr><th>신호 봉</th><th>코인</th><th>진입가 (다음 봉 시가)</th><th>4시간 뒤</th><th>24시간 뒤</th>
              <th>BTC 4시간 상승</th></tr></thead><tbody>
            ${recent.map((t) => `<tr data-market="${t.market}" data-unit="${t.unit}">
              <td class="num">${barTime(t.t, u)}</td><td><b>${esc(t.name)}</b><small>${t.market.slice(4)}</small></td>
              <td class="num">${fmtPrice(t.entry)}</td><td class="num">${pc(t.r.a.ret)}</td>
              <td class="num">${t.r.b ? pc(t.r.b.ret) : `<span class="dim">대기</span>`}</td>
              <td>${t.f.btc == null ? "-" : t.f.btc ? "예" : "아니오"}</td></tr>`).join("")}
            </tbody></table></details></td></tr>`;
        }
      }
      html += `</tbody></table>`;
    }
    html += `<p class="dim">평균·맞은 비율은 수수료를 뺀 값 (매도 후보는 내리면 +). BTC 대비 = 같은 구간 BTC 수익률과의 차이.
      '판정'은 기간을 앞·뒤 절반으로 나눠 <b>두 구간 모두</b> 24시간 평균이 기본 규칙보다 나을 때만 개선으로 봅니다 (한쪽만 좋으면 우연일 수 있음).
      줄에 마우스를 올리면 조건 내용이 보입니다. 과거 결과는 앞으로를 보장하지 않습니다.</p>`;
    el.innerHTML = html;
  }

  // '검색 시작': 봉을 새로 받고 계산
  async function run(cfg, markets, onProgress, isCancelled) {
    const d = await load(cfg, markets, onProgress, isCancelled);
    if (!d) return null;
    data = d;
    result = evaluate(d, cfg);
    return result;
  }

  // 조건 설정을 바꿨을 때: 받은 봉으로 다시 계산 (받을 범위가 바뀌었으면 그대로 둔다)
  function recalc(cfg) {
    if (!data) return;
    if (data.key !== `${cfg.btCoins}|${cfg.btBars}|${cfg.minValueEok}|${data.units.join(",")}`) return;
    result = evaluate(data, cfg);
  }

  $("reco-result").addEventListener("change", (e) => {
    const u = e.target.dataset?.btunit;
    if (!u) return;
    const set = new Set(units);
    if (e.target.checked) set.add(u); else set.delete(u);
    if (!set.size) { e.target.checked = true; return; } // 하나는 남긴다
    units = ["15m", "1h", "4h"].filter((x) => set.has(x));
    store.set("btUnits", units);
  });

  return { DEFAULTS, run, render, recalc, evaluate, hold, lastClosedBefore, get data() { return data; } };
})();
