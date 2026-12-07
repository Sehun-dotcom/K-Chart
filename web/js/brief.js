// 아침 브리핑 (추천 탭 [아침 브리핑]). 어젯밤 미국장·금리·환율·원자재를 한 화면에.
// 데이터: 야후 (키 없음, 비공식). 값은 '전일 대비'와 '5일'. 24시간 거래(환율·선물·비트코인)는 마지막 값이 진행 중일 수 있다.
// '쉽게 말하면' 풀이는 아래 RULES에 정해 둔 기준으로만 쓴다 (예측이 아니라 참고 풀이).

const Brief = (() => {
  // [기호, 이름, 묶음, 단위] — 단위 "bp"는 금리 (^TNX = 10년물 수익률 %, 변화는 bp로)
  const ITEMS = [
    ["^GSPC", "S&P500", "미국 증시"], ["^IXIC", "나스닥", "미국 증시"], ["^SOX", "필라델피아 반도체", "미국 증시"],
    ["^VIX", "VIX (변동성)", "미국 증시"],
    ["NQ=F", "나스닥100 선물 (지금)", "미국 증시"],
    ["^TNX", "미국 10년물 금리", "금리·달러", "bp"], ["DX-Y.NYB", "달러지수", "금리·달러"], ["KRW=X", "달러/원", "금리·달러"],
    ["CL=F", "WTI 유가", "원자재"], ["GC=F", "금", "원자재"], ["HG=F", "구리", "원자재"],
    ["EWY", "EWY (미국 상장 한국 ETF)", "한국 관련"], ["BTC-USD", "비트코인 (달러)", "한국 관련"],
  ];

  // 풀이 규칙: 전일 대비 변화가 기준을 넘을 때만 한 줄씩. (기호, 기준, 올랐을 때, 내렸을 때)
  //  금리는 bp, 나머지는 %.
  const RULES = [
    ["^SOX", 2, "반도체 강세 → 삼성전자·SK하이닉스 등 반도체 대형주에 우호", "반도체 약세 → 삼성전자·SK하이닉스 등 반도체 대형주에 부담"],
    ["^IXIC", 1.5, "기술주 강세 → 국내 성장주·IT에 우호", "기술주 약세 → 국내 성장주·IT에 부담"],
    ["^GSPC", 1, "미국 증시 전반 강세 → 위험 선호", "미국 증시 전반 약세 → 위험 회피"],
    ["NQ=F", 1, "나스닥100 선물이 지금 강세 → 밤사이·오늘 아침 분위기 우호 (야간선물 대신 참고)", "나스닥100 선물이 지금 약세 → 밤사이·오늘 아침 분위기 부담 (야간선물 대신 참고)"],
    ["^TNX", 10, "미국 금리 급등 → 성장주·기술주 부담, 은행·보험엔 우호", "미국 금리 급락 → 성장주·기술주에 우호"],
    ["KRW=X", 0.5, "원화 약세 (달러/원 상승) → 외국인 매도 압력, 수출주엔 환율 우호", "원화 강세 (달러/원 하락) → 외국인 매수에 우호"],
    ["CL=F", 3, "유가 급등 → 정유주 우호, 항공·화학엔 원가 부담", "유가 급락 → 항공·화학 원가에 우호, 정유주 부담"],
    ["HG=F", 2, "구리 강세 → 전선·전력기기 등 경기 민감주 분위기 좋음", "구리 약세 → 경기 둔화 우려"],
    ["GC=F", 1.5, "금 강세 → 안전자산 선호 (불안 신호일 수 있음)", "금 약세 → 안전자산 선호 약해짐"],
    ["EWY", 1.5, "미국에서 거래된 한국 ETF 강세 → 오늘 코스피 출발에 우호", "미국에서 거래된 한국 ETF 약세 → 오늘 코스피 출발에 부담"],
  ];

  function stat(sym, unit, d) {
    const c = d.closes;
    if (c.length < 2) return null;
    const last = c.at(-1).close, prev = c.at(-2).close, w = c.at(-6)?.close;
    const chg = (a, b) => (unit === "bp" ? (a - b) * 100 : a / b - 1); // ^TNX 값은 % → 변화 ×100 = bp
    return { last, d1: chg(last, prev), d5: w != null ? chg(last, w) : null, date: c.at(-1).date, time: d.time,
      spark: c.slice(-22).map((x) => x.close) }; // '오늘' 화면의 작은 그래프 (약 1개월)
  }

  async function run(onProgress, isCancelled) {
    const startedAt = new Date();
    const rows = [], excluded = {};
    for (let i = 0; i < ITEMS.length; i++) {
      if (isCancelled()) return null;
      const [sym, name, group, unit] = ITEMS[i];
      onProgress(i, ITEMS.length, { korean_name: name });
      try {
        const s = stat(sym, unit, await Api.getYahooDaily(sym));
        if (s) rows.push({ sym, name, group, unit, ...s });
      } catch {
        excluded["조회 실패"] = (excluded["조회 실패"] ?? 0) + 1;
      }
    }
    onProgress(ITEMS.length, ITEMS.length, null);
    // 풀이
    const by = new Map(rows.map((r) => [r.sym, r]));
    const notes = [];
    for (const [sym, th, up, down] of RULES) {
      const r = by.get(sym);
      if (!r) continue;
      const v = r.unit === "bp" ? r.d1 : r.d1 * 100;
      if (v >= th) notes.push({ sym, text: up, v, unit: r.unit });
      else if (v <= -th) notes.push({ sym, text: down, v, unit: r.unit });
    }
    const vix = by.get("^VIX");
    if (vix && vix.last >= 20) notes.push({ sym: "^VIX", text: `VIX ${vix.last.toFixed(1)} (20 이상) → 시장 불안이 큰 편, 변동성 주의`, v: null });
    return { mode: "brief", rows, notes, excluded, checked: ITEMS.length, startedAt, finishedAt: new Date() };
  }

  const pct = (v) => (v == null ? "-" : fmtPct(v));
  const bp = (v) => (v == null ? "-" : `${v > 0 ? "+" : ""}${v.toFixed(0)}bp`);
  const cls = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
  const badge = (v, text) => `<span class="chg ${v > 0 ? "up" : v < 0 ? "down" : "flat"}">${text}</span>`;

  function render(r) {
    const groups = [...new Set(r.rows.map((x) => x.group))];
    const tables = `<div class="brief-grid">${groups.map((g) => `<div class="brief-card"><h4>${g}</h4>
      <table class="reco-table brief-table"><tbody>${r.rows.filter((x) => x.group === g).map((x) => `<tr class="nohover">
        <td><b>${x.name}</b><small>${x.sym} · ${x.date}</small></td>
        <td class="num big">${x.unit === "bp" ? `${x.last.toFixed(2)}%` : x.last.toLocaleString("ko-KR", { maximumFractionDigits: x.last < 100 ? 2 : 0 })}</td>
        <td class="num">${badge(x.d1, x.unit === "bp" ? bp(x.d1) : pct(x.d1))}<small>전일 대비</small></td>
        <td class="num"><span class="${cls(x.d5)}">${x.unit === "bp" ? bp(x.d5) : pct(x.d5)}</span><small>5일</small></td>
      </tr>`).join("")}</tbody></table></div>`).join("")}</div>`;
    const notes = r.notes.length
      ? `<ul class="brief-notes">${r.notes.map((n) => `<li>${n.text}${n.v != null ? ` <small>(${n.unit === "bp" ? bp(n.v) : `${n.v > 0 ? "+" : ""}${n.v.toFixed(1)}%`})</small>` : ""}</li>`).join("")}</ul>`
      : `<p class="dim">기준을 넘게 움직인 항목이 없습니다 (조용한 밤).</p>`;
    return `<div class="brief-box"><b>쉽게 말하면</b> <small class="dim">정해 둔 기준을 넘은 것만 · 예측이 아니라 참고 풀이</small>${notes}</div>
      ${tables}
      <p class="dim">데이터: 야후 (비공식, 지연될 수 있음). 미국 지수는 마지막으로 끝난 장 기준, 환율·선물·비트코인은 지금 진행 중인 값일 수 있습니다.
        미국 10년물 금리 변화는 bp (0.01%p) 단위.</p>`;
  }

  return { run, render, RULES };
})();
