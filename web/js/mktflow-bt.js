// 검증 > 시장 수급: 외국인 현물·선물 조합이 나온 날 뒤 코스피가 어땠는지 (과거 자료로).
// 신호 = 그날 장 마감 뒤 값 (오늘 잠정 값은 빼고). 진입 = 다음 날 코스피 시가, 1일 = 다음 날 종가, 5일 = 5거래일째 종가.
// 비교 = 같은 기간 모든 날 평균. 앞·뒤 절반 두 구간에서 모두 전체 평균보다 높거나(낮거나) 해야 의미 있다고 본다.
const MktFlowBt = (() => {
  const MIN_HALF = 10; // 한 구간 신호가 이보다 적으면 '표본 적음'
  let data = null, result = null;
  let long = store.get("mktBtLong", false); // 기간: false = 약 2.5년 (다음, 계약) / true = 2015년부터 (네이버, 억원)

  const NAMES = ["현선 동반 매수", "현물 매수 · 선물 매도", "현물 매도 · 선물 매수", "현선 동반 매도"];

  function evaluate(rows) {
    const ok = (r) => r.spotForeign != null && r.futForeign != null && !r.today;
    const sig = [];
    for (let i = 0; i < rows.length - 1; i++) {
      const r = rows[i];
      if (!ok(r)) continue;
      const entry = rows[i + 1].open;
      if (!entry) continue;
      const r1 = rows[i + 1].close / entry - 1;
      const r5 = rows[i + 5] ? rows[i + 5].close / entry - 1 : null;
      const back = rows.slice(Math.max(0, i - 4), i + 1).filter(ok);
      const s5 = back.length === 5 ? back.reduce((a, x) => a + x.spotForeign, 0) : null;
      const f5 = back.length === 5 ? back.reduce((a, x) => a + x.futForeign, 0) : null;
      sig.push({ ...r, entry, r1, r5, c1: MktFlow.combo(r.spotForeign, r.futForeign).name,
        c5: s5 == null ? null : MktFlow.combo(s5, f5).name, s5, f5 });
    }
    const mid = sig[Math.floor(sig.length / 2)]?.date;
    const st = (list) => {
      const a = list.map((x) => x.r1), b = list.filter((x) => x.r5 != null).map((x) => x.r5);
      const avg = (v) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : null);
      const win = (v) => (v.length ? v.filter((x) => x > 0).length / v.length : null);
      const h = (pred) => { const v = list.filter((x) => x.r5 != null && pred(x.date)).map((x) => x.r5); return { n: v.length, avg: avg(v) }; };
      return { n: list.length, a1: avg(a), w1: win(a), a5: avg(b), w5: win(b), n5: b.length,
        h1: h((d) => d < mid), h2: h((d) => d >= mid) };
    };
    const base = st(sig);
    const group = (key, extra = []) => [...NAMES.map((n) => ({ name: n, ...st(sig.filter((x) => x[key] === n)) })), ...extra];
    const hedge = sig.filter((x) => x.c1 === NAMES[1]);
    const all = MktFlow.loadProgram(), prog = Object.fromEntries(Object.entries(all).filter(([, v]) => v.final));
    const daily = group("c1", [
      { name: "　└ 베이시스 + (선물이 비쌈)", sub: true, ...st(hedge.filter((x) => x.basis != null && x.basis > 0)) },
      { name: "　└ 베이시스 0 이하", sub: true, ...st(hedge.filter((x) => x.basis != null && x.basis <= 0)) },
      // 프로그램 기록이 쌓인 날만 (이 기기에서 연 날). 표본이 쌓이기 전에는 '표본 적음'
      { name: "　└ 프로그램 차익 매수 ≥ 비차익 (기록된 날)", sub: true,
        ...st(hedge.filter((x) => prog[x.date] && prog[x.date].arb > 0 && prog[x.date].arb >= Math.max(0, prog[x.date].nonArb))) },
      { name: "　└ 프로그램 비차익 매수 쪽 (기록된 날)", sub: true,
        ...st(hedge.filter((x) => prog[x.date] && prog[x.date].nonArb > 0 && prog[x.date].nonArb > prog[x.date].arb)) },
    ]);
    return { long, at: new Date(), from: sig[0]?.date, to: sig.at(-1)?.date, mid, base, daily, five: group("c5"), recent: sig.slice(-12).reverse() };
  }

  function verdict(row, base) {
    if (row.h1.n < MIN_HALF || row.h2.n < MIN_HALF) return `<span class="dim">표본 적음</span>`;
    const hi1 = row.h1.avg > base.h1.avg, hi2 = row.h2.avg > base.h2.avg;
    if (hi1 && hi2) return `<b class="good">▲ 앞·뒤 모두 평균보다 높음</b>`;
    if (!hi1 && !hi2) return `<span class="down">▼ 앞·뒤 모두 평균보다 낮음</span>`;
    return `<span class="dim">엇갈림</span>`;
  }

  const pc = (v) => pctCell(v);
  const wc = (v) => (v == null ? "-" : `${(v * 100).toFixed(0)}%`);
  const md = (d) => `${d.slice(2, 4)}/${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
  const sgn = (v) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(Math.round(v)).toLocaleString("ko-KR");

  function table(title, rows, base) {
    const tr = (r, isBase) => `<tr class="nohover ${isBase ? "bt-base" : r.sub ? "bt-f" : ""}">
      <td>${isBase ? `<b>${r.name}</b>` : r.sub ? r.name : `<b>${r.name}</b>`}</td><td class="num">${r.n}</td>
      <td class="num">${pc(r.a1)}</td><td class="num">${wc(r.w1)}</td>
      <td class="num">${pc(r.a5)}</td><td class="num">${wc(r.w5)}</td>
      <td class="num">${isBase || r.a5 == null ? "-" : pc(r.a5 - base.a5)}</td>
      <td class="num">${pc(r.h1.avg)}<small>${r.h1.n}개</small></td><td class="num">${pc(r.h2.avg)}<small>${r.h2.n}개</small></td>
      <td>${isBase ? "" : verdict(r, base)}</td></tr>`;
    return `<h4 class="kr-h">${title}</h4><table class="reco-table bt-table"><thead>
      <tr><th rowspan="2">조합</th><th rowspan="2">날 수</th><th colspan="2">1일 뒤</th><th colspan="3">5일 뒤</th>
        <th colspan="2">5일 평균: 앞 / 뒤 절반</th><th rowspan="2">판정</th></tr>
      <tr><th>평균</th><th>오른 비율</th><th>평균</th><th>오른 비율</th><th>전체 대비</th><th>앞</th><th>뒤</th></tr></thead><tbody>
      ${tr({ name: "전체 (모든 날)", ...base }, true)}${rows.map((r) => tr(r, false)).join("")}</tbody></table>`;
  }

  function picker() {
    const saved = Object.keys(JSON.parse(localStorage.getItem("krFutFlow") ?? "{}")).length;
    return `<div class="bt-units">기간: <label><input type="radio" name="mkt-long" data-mktlong="0" ${long ? "" : "checked"}> 약 2.5년
      <small class="dim">(다음, 선물 계약, 약 5초)</small></label>
      <label><input type="radio" name="mkt-long" data-mktlong="1" ${long ? "checked" : ""}> 2016년 5월부터
      <small class="dim">(네이버, 선물 억원. 하루씩 받아 처음엔 몇 분, 이후 기기에 저장${saved ? ` · 저장된 날 ${saved}일` : ""})</small></label></div>`;
  }

  function render() {
    if (!result || result.long !== long) return picker() + `<p class="dim">'검색 시작'을 누르면 코스피200 선물 투자자별 순매수와 코스피 현물 외국인 순매수·
      지수 시가/종가·베이시스를 받아, 외국인 현물·선물 조합이 나온 날 뒤 코스피를 계산합니다.
      ${long ? "2016년 5월부터는 선물 수급을 하루씩 받아 처음 한 번은 몇 분 걸립니다 (중간에 멈춰도 받은 날은 저장)." : ""}</p>`;
    const r = result, fu = r.long ? "억원" : "계약";
    return picker() + `<p class="dim">받은 시각 ${r.at.toLocaleTimeString("ko-KR")} · ${md(r.from)} ~ ${md(r.to)} · 신호 날 ${r.base.n}일
        · 앞/뒤 절반 기준 ${md(r.mid)}</p>
      ${table("그날 외국인 현물·선물 조합", r.daily, r.base)}
      ${table("최근 5일 합 조합", r.five, r.base)}
      <details><summary>최근 12일 보기</summary><table class="reco-table"><thead><tr><th>날</th><th>현물 억원</th><th>선물 ${fu}</th>
        <th>그날 조합</th><th>베이시스</th><th>진입 (다음 날 시가)</th><th>1일 뒤</th><th>5일 뒤</th></tr></thead><tbody>
        ${r.recent.map((x) => `<tr class="nohover"><td class="num">${md(x.date)}</td><td class="num">${sgn(x.spotForeign)}</td>
          <td class="num">${sgn(x.futForeign)}</td><td>${x.c1}</td><td class="num">${x.basis == null ? "-" : x.basis.toFixed(2)}</td>
          <td class="num">${x.entry.toFixed(2)}</td><td class="num">${pc(x.r1)}</td>
          <td class="num">${x.r5 == null ? `<span class="dim">대기</span>` : pc(x.r5)}</td></tr>`).join("")}
      </tbody></table></details>
      <p class="dim">신호는 그날 장 마감 뒤 값이라 진입은 다음 날 시가로 셉니다 (비용 없음, 지수 기준). 5일 뒤 결과는 날마다 겹쳐서
        실제 독립 표본은 날 수보다 적습니다. 판정은 앞·뒤 절반 <b>두 구간 모두</b> 5일 평균이 전체 평균보다 높거나 낮을 때만 표시합니다.
        '현물 매수 · 선물 매도'는 베이시스 부호로, 그리고 프로그램 차익/비차익으로 나눴습니다. 프로그램은 과거 자료가 없어 이 기기에서 시장 수급을 연 날만 쌓이므로 처음에는 '표본 적음'입니다.
        과거 결과는 앞으로를 보장하지 않습니다.</p>`;
  }

  // onProgress(한 것, 전체, { name }) — 추천 탭 진행 표시와 같은 모양
  async function run(onProgress, isCancelled) {
    let step = 0;
    const rows = await Api.getMarketFlowHistory((note, done, total) => {
      step++;
      onProgress?.(done != null ? done - 1 : step - 1, total ?? (long ? "?" : "약 40"), { name: note });
    }, { long, isCancelled });
    if (!rows || isCancelled?.()) return null;
    data = rows;
    result = evaluate(rows);
    return result;
  }

  $("reco-result").addEventListener("change", (e) => {
    const v = e.target.dataset?.mktlong;
    if (v == null) return;
    long = v === "1";
    store.set("mktBtLong", long);
    Backtest.render(reco.cfg);
  });

  return { run, render, evaluate, get result() { return result; }, get data() { return data; } };
})();
