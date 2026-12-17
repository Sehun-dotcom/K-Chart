// 오늘 (추천 탭 맨 앞 [오늘]). 한 장 요약: 지금 시장(코스피·코스닥·외국인 현선·비트코인)은 새로 받고,
// 밤사이 해외(아침 브리핑)와 오늘의 후보(각 검색의 마지막 결과)는 이미 저장된 결과를 모아 보여 준다. 새 기준은 만들지 않는다.
// 숫자만 카드로 크게, 작은 그래프는 최근 흐름(지수·비트코인 일봉 약 3개월, 해외는 약 1개월).

const Today = (() => {
  const num = (v) => (typeof v === "number" ? v : Number(String(v ?? "").replace(/[,+]/g, "")) || 0);

  // 지수 하나: 일봉(오늘 진행 중인 봉 포함) + 오늘 투자자별 순매수(억원, 잠정)
  async function index(code) {
    const bars = await Api.getKrIndex(code, 70);
    let deal = null;
    try {
      const j = await Api.getKrIndexDeal(code);
      const d = j.dealTrendInfo;
      if (d) deal = { date: d.bizdate, person: num(d.personalValue), foreign: num(d.foreignValue), inst: num(d.institutionalValue) };
    } catch { /* 수급은 없어도 카드는 그림 */ }
    const last = bars.at(-1), prev = bars.at(-2);
    return { code, close: last.close, chg: last.close / prev.close - 1, date: new Date(last.time * 1000).toISOString().slice(0, 10),
      spark: bars.slice(-60).map((b) => b.close), prevClose: prev.close, deal };
  }

  async function run(onProgress, isCancelled) {
    const startedAt = new Date(), excluded = {};
    const fail = (k) => { excluded[k] = (excluded[k] ?? 0) + 1; };
    const steps = ["코스피", "코스닥", "외국인 현선", "비트코인"];
    const out = { mode: "today", excluded, checked: steps.length, startedAt };
    for (let i = 0; i < steps.length; i++) {
      if (isCancelled()) return null;
      onProgress(i, steps.length, { korean_name: steps[i] });
      try {
        if (i === 0) out.kospi = await index("KOSPI");
        if (i === 1) out.kosdaq = await index("KOSDAQ");
        if (i === 2) {
          const f = await Api.getMarketFlow(6);
          const r = f.rows, s5 = (k) => r.slice(0, 5).reduce((a, x) => a + (x[k] ?? 0), 0);
          out.flow = { date: r[0].date, provisional: r[0].provisional, spot: r[0].spotForeign, fut: r[0].futForeign,
            spot5: s5("spotForeign"), fut5: s5("futForeign"), program: f.program };
        }
        if (i === 3) {
          const [t] = await Api.getTickers(["KRW-BTC"]);
          const d1 = await Api.getRecentCandles("KRW-BTC", "1d", 61);
          const h4 = await Api.getRecentCandles("KRW-BTC", "4h", 200);
          const ts = Ind.trendState(h4.slice(0, -1)); // 마감된 4시간봉
          out.btc = { price: t.price, chg: t.changeRate, value24h: t.value24h, spark: d1.slice(-60).map((b) => b.close),
            prevClose: d1.at(-2)?.close, up: ts.up(h4.length - 2) };
        }
      } catch {
        fail(`${steps[i]} 조회 실패`);
      }
    }
    onProgress(steps.length, steps.length, null);
    out.finishedAt = new Date();
    return out;
  }

  // ---------- 그리기 ----------
  // 작은 그래프: 선 + 옅은 면 + 기준(전일 종가) 점선. 오르면 빨강, 내리면 파랑
  function spark(vals, ref, w = 240, h = 64) {
    const v = (vals ?? []).filter((x) => Number.isFinite(x));
    if (v.length < 2) return "";
    const all = ref != null ? [...v, ref] : v;
    const lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || 1;
    const x = (i) => (i / (v.length - 1)) * w, y = (p) => 4 + (1 - (p - lo) / span) * (h - 8);
    const pts = v.map((p, i) => `${x(i).toFixed(1)},${y(p).toFixed(1)}`).join(" ");
    const up = v.at(-1) >= (ref ?? v[0]);
    const c = up ? "var(--up)" : "var(--down)";
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      <polygon points="0,${h} ${pts} ${w},${h}" fill="${c}" opacity="0.08"/>
      ${ref != null ? `<line x1="0" x2="${w}" y1="${y(ref).toFixed(1)}" y2="${y(ref).toFixed(1)}" stroke="var(--line-strong)" stroke-dasharray="3 3"/>` : ""}
      <polyline points="${pts}" fill="none" stroke="${c}" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
      <circle cx="${x(v.length - 1).toFixed(1)}" cy="${y(v.at(-1)).toFixed(1)}" r="2.5" fill="${c}"/></svg>`;
  }
  const cls = (v) => (v > 0 ? "up" : v < 0 ? "down" : "flat");
  const badge = (v, text) => `<span class="chg ${cls(v)}">${text ?? fmtPct(v)}</span>`;
  const eok = (v) => (v == null ? "-" : `${v > 0 ? "+" : ""}${Math.round(v).toLocaleString("ko-KR")}`);
  const ago = (d) => {
    if (!d) return "";
    const m = Math.round((Date.now() - new Date(d)) / 60000);
    return m < 1 ? "방금" : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.round(m / 60)}시간 전` : `${Math.round(m / 1440)}일 전`;
  };

  function indexCard(name, x) {
    if (!x) return `<div class="tcard"><div class="tc-head"><b>${name}</b></div><p class="dim">못 받음</p></div>`;
    const today = Api.kstNow().toISOString().slice(0, 10).replace(/-/g, "");
    const d = x.deal;
    const dealHtml = d ? `<div class="tc-deal"><span class="tc-lbl">순매수 <small>억원 · ${d.date === today ? "오늘 잠정" : `${d.date.slice(4, 6)}/${d.date.slice(6)}`}</small></span>
      <div class="tc-3">${[["개인", d.person], ["외국인", d.foreign], ["기관", d.inst]].map(([k, v]) =>
        `<div><small>${k}</small><b class="${cls(v)}">${eok(v)}</b></div>`).join("")}</div></div>` : "";
    return `<div class="tcard"><div class="tc-head"><b>${name}</b><small>${x.date} · 최근 3개월</small></div>
      <div class="tc-main"><div><div class="tc-big">${x.close.toLocaleString("ko-KR", { maximumFractionDigits: 2 })}</div>
        ${badge(x.chg)} <small class="dim">전일 대비</small></div>${spark(x.spark, x.prevClose)}</div>${dealHtml}</div>`;
  }

  function flowCard(f) {
    if (!f) return `<div class="tcard"><div class="tc-head"><b>외국인 현물 · 선물</b></div><p class="dim">못 받음</p></div>`;
    const c0 = MktFlow.combo(f.spot, f.fut), c5 = MktFlow.combo(f.spot5, f.fut5);
    return `<div class="tcard"><div class="tc-head"><b>외국인 현물 · 선물</b><small>코스피 · ${f.date}${f.provisional ? " 잠정" : ""}</small></div>
      <div class="tc-combo">${c0.name}</div><small class="dim">${c0.note}</small>
      <div class="tc-3 tc-gap"><div><small>현물 (억원)</small><b class="${cls(f.spot)}">${eok(f.spot)}</b></div>
        <div><small>선물 (계약)</small><b class="${cls(f.fut)}">${eok(f.fut)}</b></div>
        <div><small>5일 합</small><b>${c5.name}</b></div></div>
      ${f.program ? `<small class="dim">프로그램 (${f.program.date}) 차익 ${eok(f.program.arb)} · 비차익 ${eok(f.program.nonArb)} 억원</small>` : ""}
      <small class="dim tc-foot">10년 검증에서 조합별 차이는 작음 (0.1~0.2%p) · 분위기 참고용</small></div>`;
  }

  function btcCard(b) {
    if (!b) return `<div class="tcard"><div class="tc-head"><b>비트코인</b></div><p class="dim">못 받음</p></div>`;
    return `<div class="tcard"><div class="tc-head"><b>비트코인</b><small>업비트 · 최근 3개월</small></div>
      <div class="tc-main"><div><div class="tc-big">${fmtPrice(b.price)}</div>${badge(b.chg)} <small class="dim">전일 대비</small></div>
        ${spark(b.spark, b.prevClose)}</div>
      <div class="tc-deal"><div class="tc-3"><div><small>4시간 추세</small><b class="${b.up ? "up" : "down"}">${b.up ? "상승" : "상승 아님"}</b></div>
        <div><small>24시간 거래대금</small><b>${Math.round(b.value24h / 1e8).toLocaleString("ko-KR")}억</b></div><div></div></div>
        <small class="dim">4시간 추세 = 종가 > MA50, MA50 상승 (★ 돌파 정렬의 시장 조건)</small></div></div>`;
  }

  // 밤사이 해외: 아침 브리핑 결과에서 골라 작은 카드로
  const US = ["^GSPC", "^IXIC", "^SOX", "NQ=F", "^VIX", "^TNX", "KRW=X", "CL=F"];
  function usSection(b) {
    if (!b) return `<p class="dim">아침 브리핑을 검색하면 여기에 나옵니다.</p>`;
    const by = new Map(b.rows.map((r) => [r.sym, r]));
    const cards = US.map((s) => by.get(s)).filter(Boolean).map((r) => {
      const bp = r.unit === "bp", v = bp ? r.d1 : r.d1;
      const val = bp ? `${r.last.toFixed(2)}%` : r.last.toLocaleString("ko-KR", { maximumFractionDigits: r.last < 100 ? 2 : 0 });
      const ch = bp ? `${v > 0 ? "+" : ""}${v.toFixed(0)}bp` : fmtPct(v);
      return `<div class="tmini"><small>${r.name.replace(/ \(.*\)$/, "")}</small><b>${val}</b>${badge(v, ch)}
        ${r.spark ? spark(r.spark, r.spark.at(-2), 160, 34) : ""}</div>`;
    }).join("");
    const notes = b.notes.length ? `<ul class="brief-notes">${b.notes.slice(0, 4).map((n) => `<li>${n.text}</li>`).join("")}</ul>` : "";
    return `<div class="tminis">${cards}</div>${notes}`;
  }

  // 오늘의 후보: 각 검색의 마지막 결과 요약 카드 (누르면 그 메뉴로)
  function candCards(last) {
    const names = (list, f = (x) => x.name) => list.slice(0, 3).map((x) => esc(f(x))).join(" · ");
    const card = (mode, title, r, big, unit, sub) => `<button class="tcand" data-tmode="${mode}">
      <span class="tc-lbl">${title}</span>
      ${r ? `<span class="tc-num">${big}<small>${unit}</small></span><span class="tc-sub">${sub || "&nbsp;"}</span>
        <small class="dim">${ago(r.finishedAt)}</small>` : `<span class="tc-sub dim">아직 검색 안 함</span>`}</button>`;
    const w = last.watch, ri = last.rising, os = last.oversold, pa = last.pattern, dv = last.div, st = last.strise, kf = last.krflow, th = last.theme, mm = last.mkmap;
    const strong = th ? th.results.filter((t) => t.usState === "강함" || (!t.us && t.krState === "강함")) : [];
    const topSec = mm ? mm.sectors.slice(0, 30).slice().sort((a, b) => b.d1 - a.d1).slice(0, 3) : [];
    return `<div class="tcands">
      ${card("watch", "관심 점검", w, w?.results.filter((x) => x.status === "정렬").length ?? 0, `/ ${w?.results.length ?? 0} 정렬`,
        w && names(w.results.filter((x) => x.status === "정렬")))}
      ${card("krflow", "국내 수급", kf, kf?.results.length ?? 0, "종목", kf && names(kf.results))}
      ${card("strise", "주식 정렬", st, st?.results.length ?? 0, "종목", st && names(st.results))}
      ${card("theme", "테마 (해외 강함)", th, strong.length, "개", names(strong))}
      ${card("mkmap", "시장 지도 (오늘 강한 큰 업종)", mm, topSec.length ? fmtPct(topSec[0].d1) : "-", "", topSec.map((s) => `${esc(s.name)} ${fmtPct(s.d1)}`).join(" · "))}
      ${card("rising", "코인 상승 정렬", ri, ri?.results.length ?? 0, "개", ri && names(ri.results))}
      ${card("oversold", "코인 과매도 반등", os, os?.results.length ?? 0, "개", os && names(os.results))}
      ${card("pattern", "코인 차트 패턴", pa, pa?.results.length ?? 0, "개", pa && names(pa.results, (x) => `${x.name} ${x.pattern.name}`))}
      ${card("div", "코인 상승 다이버전스", dv, dv?.results.length ?? 0, "개", dv && names(dv.results, (x) => `${x.name} ${x.unit === "1d" ? "일봉" : "4시간"}`))}
    </div>`;
  }

  function render(r, last) {
    const live = r ? `<div class="tcards">${indexCard("코스피", r.kospi)}${indexCard("코스닥", r.kosdaq)}${flowCard(r.flow)}${btcCard(r.btc)}</div>`
      : `<p class="dim">'검색 시작'을 누르면 지금 시장을 받습니다.</p>`;
    return `<h3 class="tsec">지금 시장 ${r ? `<small>${ago(r.finishedAt)} 기준</small>` : ""}</h3>${live}
      <h3 class="tsec">밤사이 해외 ${last.brief ? `<small>아침 브리핑 · ${ago(last.brief.finishedAt)}</small>` : ""}</h3>${usSection(last.brief)}
      <h3 class="tsec">오늘의 후보 <small>각 검색의 마지막 결과 · 누르면 그 화면으로</small></h3>${candCards(last)}
      <p class="dim">모두 '후보'·참고이며 매수/매도 권유가 아닙니다. 지수 그래프 점선 = 전일 종가. 데이터: 네이버·다음·업비트·야후 (비공식, 지연될 수 있음).</p>`;
  }

  return { run, render };
})();
