// 시장 수급 (코스피): 외국인 현물·선물 조합, 베이시스, 미결제약정, 오늘 프로그램 매매. 글로만 보여 준다.
// 모두 '후보' 해석이다. 조합별로 실제로 맞는지는 아직 검증하지 않았다.
const MktFlow = (() => {
  const STALE_MS = 60000; // 1분 지나면 다시 받는다
  let cache = null, at = 0, loading = false, err = "", open = false;

  const sgn = (v) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(Math.round(v)).toLocaleString("ko-KR");
  const cls = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
  const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
  // 계약 → 억원 대략 (코스피200 선물 1계약 = 가격 × 25만 원)
  const toEok = (contracts, price) => (contracts != null && price ? contracts * price * 250000 / 1e8 : null);

  // 외국인 현물(억원) · 선물(계약) 방향 조합
  function combo(spot, fut) {
    if (spot == null || fut == null || !spot || !fut) return { name: "뚜렷하지 않음", note: "" };
    if (spot > 0 && fut > 0) return { name: "현선 동반 매수", note: "방향성 매수 후보 (가장 센 조합)" };
    if (spot < 0 && fut < 0) return { name: "현선 동반 매도", note: "방향성 매도 후보" };
    if (spot > 0) return { name: "현물 매수 · 선물 매도", note: "헤지(종목은 사고 시장 하락은 막음) 또는 차익거래 후보" };
    return { name: "현물 매도 · 선물 매수", note: "현물 정리 + 선물로 방향 유지, 또는 차익거래 청산 후보" };
  }

  // 다음 코스피200 선물 만기: 3·6·9·12월 둘째 목요일 (휴장일 미반영)
  function nextExpiry(today) {
    const [y0, m0] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
    for (let k = 0; k < 6; k++) {
      const m = m0 + k, y = y0 + Math.floor((m - 1) / 12), mm = ((m - 1) % 12) + 1;
      if (mm % 3) continue;
      const first = new Date(Date.UTC(y, mm - 1, 1)).getUTCDay();
      const day = 1 + ((4 - first + 7) % 7) + 7;
      const d = `${y}-${String(mm).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      if (d >= today) return d;
    }
    return null;
  }

  // 현물 매수·선물 매도일 때: 오늘 프로그램과 베이시스로 헤지/차익 쪽을 가늠
  function hint(row, program) {
    if (!(row.spotForeign > 0 && row.futForeign < 0)) return "";
    const parts = [];
    if (program && program.date === row.date) {
      if (program.arb > 0 && program.arb >= Math.max(0, program.nonArb))
        parts.push(`프로그램 차익 매수(${sgn(program.arb)}억)가 비차익보다 큼 → <b>차익거래 쪽</b> (만기·베이시스 축소 때 현물 매도로 풀릴 수 있음)`);
      else if (program.nonArb > 0)
        parts.push(`비차익 매수(${sgn(program.nonArb)}억)가 큼 → <b>종목 매수 + 선물 헤지 쪽</b> (시장보다 종목 선호)`);
      else parts.push(`프로그램 차익 ${sgn(program.arb)}억 · 비차익 ${sgn(program.nonArb)}억 (둘 다 매수 아님 → 판단 보류)`);
    } else parts.push("그날 프로그램 값 없음 (프로그램은 오늘 값만 받을 수 있음)");
    if (row.basis != null) parts.push(`베이시스 ${row.basis >= 0 ? "+" : ""}${row.basis.toFixed(2)} ${row.basis > 0 ? "(선물이 비쌈 → 차익 매수가 생기기 쉬움)" : "(선물이 쌈 → 차익 매수 유인 적음)"}`);
    return parts.join("<br>");
  }

  // 쉬운 말 풀이 (규칙으로 만든 문장, 판단은 '후보')
  const SAY = {
    "현선 동반 매수": "주식(현물)과 선물을 함께 사요 → 오르는 쪽에 거는 모습",
    "현선 동반 매도": "주식과 선물을 함께 팔아요 → 내리는 쪽에 거는 모습",
    "현물 매수 · 선물 매도": "주식은 사면서 선물은 팔아요 → 주식은 들고 시장 하락은 막는(헤지) 모습, 또는 차익거래",
    "현물 매도 · 선물 매수": "주식은 팔고 선물은 사요 → 주식은 줄이되 시장은 오를 거라 보는 모습, 또는 차익 정리",
  };
  function plain(d, c0, c5, oi5, dLeft) {
    const r0 = d.rows[0], p = d.program, out = [];
    if (SAY[c0.name]) out.push(`오늘 외국인은 ${SAY[c0.name]}.`);
    else out.push(`오늘 외국인은 ${c0.name.replace(" · ", ", ")} — 아직 한쪽으로 뚜렷하게 움직이지 않아요 (장중에는 값이 계속 바뀌어요).`);
    if (SAY[c5.name]) out.push(c5.name === c0.name ? "최근 5일도 같은 흐름이라 방향이 꾸준해요."
      : `다만 최근 5일로 보면 ${SAY[c5.name]}.`);
    if (p && p.date === r0.date) {
      if (p.nonArb < 0 && Math.abs(p.nonArb) > Math.abs(p.arb)) out.push("프로그램 비차익(여러 종목을 묶어 사고파는 돈)은 팔고 있어서, 지수 전체를 끌어올리는 힘은 약해요.");
      else if (p.nonArb > 0) out.push("프로그램 비차익(여러 종목을 묶어 사는 돈)이 들어와 지수 전체를 받치고 있어요.");
      if (p.arb > 0 && dLeft != null && dLeft <= 7) out.push(`차익거래로 산 주식은 만기(D-${dLeft}) 무렵 한꺼번에 팔릴 수 있어 그때 흔들릴 수 있어요.`);
    }
    if (oi5 != null) out.push(oi5 < 0 ? "미결제약정이 줄고 있어 새로 거는 돈보다 정리하는 돈이 많아요 (만기 앞이면 흔한 일)."
      : "미결제약정이 늘고 있어 선물에 새로 거는 돈이 들어오고 있어요.");
    return out.length ? `<div class="mkt-plain"><b>쉽게 말하면</b> ${out.join(" ")}
      <span class="dim">조합별 과거 결과는 [검증] → 시장 수급에서 볼 수 있어요.</span></div>` : "";
  }

  function html(d) {
    const rows = d.rows;
    if (!rows.length) return `<div class="btc">시장 수급: 자료 없음</div>`;
    const r0 = rows[0];
    // 화면의 그날 조합: 현물 1,000억·선물 1,000계약보다 작으면 '보합'으로 본다 (장중에 0 근처에서 부호가 자주 바뀜)
    const SMALL_SPOT = 1000, SMALL_FUT = 1000;
    const smallS = Math.abs(r0.spotForeign) < SMALL_SPOT, smallF = r0.futForeign == null || Math.abs(r0.futForeign) < SMALL_FUT;
    const c0 = smallS || smallF ? { name: smallS && smallF ? "현물·선물 모두 보합" : smallS ? `현물 보합 · 선물 ${r0.futForeign > 0 ? "매수" : "매도"}`
        : `현물 ${r0.spotForeign > 0 ? "매수" : "매도"} · 선물 보합`,
        note: `방향 약함 (현물 ±${SMALL_SPOT.toLocaleString("ko-KR")}억, 선물 ±${SMALL_FUT.toLocaleString("ko-KR")}계약 안은 보합으로 봄)` }
      : combo(r0.spotForeign, r0.futForeign);
    const last5 = rows.slice(0, 5);
    const sum = (k) => last5.reduce((a, r) => a + (r[k] ?? 0), 0);
    const s5 = sum("spotForeign"), f5 = sum("futForeign"), c5 = combo(s5, f5);
    const oi5 = rows[5]?.oi != null && r0.oi != null ? r0.oi - rows[5].oi : null;
    const oi1 = rows[1]?.oi != null && r0.oi != null ? r0.oi - rows[1].oi : null;
    const exp = nextExpiry(r0.date);
    const dLeft = exp ? Math.round((Date.parse(exp) - Date.parse(r0.date)) / 86400000) : null;
    const p = d.program;
    const futEok = toEok(r0.futForeign, r0.futClose ?? r0.k200);
    const prog = loadProgram(), progDays = Object.values(prog).filter((v) => v.final).length;
    const table = `<table class="mkt-table"><tr><th>날짜</th><th>코스피</th><th>외국인 현물<br>억원</th><th>외국인 선물<br>계약</th>
      <th>기관 선물<br>계약</th><th>베이시스</th><th>미결제약정</th><th>프로그램<br>차익 / 비차익</th></tr>${rows.slice(0, 7).map((r) => `<tr>
      <td>${md(r.date)}${r.provisional ? " <small>잠정</small>" : ""}</td>
      <td class="${cls(r.kospiPct)}">${r.kospiPct >= 0 ? "+" : ""}${r.kospiPct.toFixed(2)}%</td>
      <td class="${cls(r.spotForeign)}">${sgn(r.spotForeign)}</td>
      <td class="${cls(r.futForeign)}">${r.futForeign == null ? "-" : sgn(r.futForeign)}</td>
      <td class="${cls(r.futInst)}">${r.futInst == null ? "-" : sgn(r.futInst)}</td>
      <td>${r.basis == null ? "-" : (r.basis >= 0 ? "+" : "") + r.basis.toFixed(2)}</td>
      <td>${r.oi == null ? "-" : r.oi.toLocaleString("ko-KR")}</td>
      <td>${prog[r.date] ? `<span class="${cls(prog[r.date].arb)}">${sgn(prog[r.date].arb)}</span> / <span class="${cls(prog[r.date].nonArb)}">${sgn(prog[r.date].nonArb)}</span>${prog[r.date].final ? "" : " <small>잠정</small>"}` : "-"}</td></tr>`).join("")}</table>
      <p class="dim">현물 = 코스피 (다음), 선물 = 코스피200 선물 전체 월물 합 (다음, 계약). 1계약 ≈ 선물 가격 × 25만 원.
      베이시스 = 선물 종가 − 코스피200 종가 (네이버, 끝난 날만). 미결제약정 = ${d.months.join(" + ")} 합.
      오늘 18시 전 투자자별 값은 잠정. 프로그램은 과거 자료가 없어 이 기기에서 연 날만 쌓임 (확정 ${progDays}일, 억원).</p>`;
    return `<div class="btc mkt">
      <div>시장 수급 (외국인) ${md(r0.date)}${r0.provisional ? " 잠정" : ""}: <b>${c0.name}</b>
        — 현물 <span class="${cls(r0.spotForeign)}">${sgn(r0.spotForeign)}억</span>,
        선물 <span class="${cls(r0.futForeign)}">${r0.futForeign == null ? "-" : sgn(r0.futForeign) + "계약"}</span>${futEok != null ? ` (≈ ${sgn(futEok)}억)` : ""}
        ${c0.note ? `<span class="dim">· ${c0.note}</span>` : ""}</div>
      ${plain(d, c0, c5, oi5, dLeft)}
      ${hint(r0, p) ? `<div class="mkt-hint">${hint(r0, p)}</div>` : ""}
      <div>최근 5일 합: 현물 <span class="${cls(s5)}">${sgn(s5)}억</span>, 선물 <span class="${cls(f5)}">${sgn(f5)}계약</span> → ${c5.name}
        · 미결제약정 전일 대비 ${oi1 == null ? "-" : sgn(oi1)}, 5일 ${oi5 == null ? "-" : sgn(oi5)}</div>
      <div>프로그램 (${p ? md(p.date) : "-"}, 오늘 값만): ${p ? `차익 <span class="${cls(p.arb)}">${sgn(p.arb)}억</span> · 비차익 <span class="${cls(p.nonArb)}">${sgn(p.nonArb)}억</span> · 전체 ${sgn(p.total)}억` : "없음"}
        ${exp ? `· 선물 만기 ${md(exp)} (${dLeft === 0 ? "오늘" : `D-${dLeft}`})${dLeft != null && dLeft <= 7 ? " — 만기 전후로 차익 물량이 풀릴 수 있음" : ""}` : ""}</div>
      <details ${open ? "open" : ""} ontoggle="MktFlow.setOpen(this.open)"><summary>최근 7일 표</summary>${table}</details>
      <div class="dim">모두 '후보' 해석입니다. 조합별로 실제로 맞는지는 아직 검증 전입니다.</div>
    </div>`;
  }

  // 화면용: 캐시가 있으면 바로 그리고, 오래됐으면 새로 받아 rerender를 부른다
  // 프로그램 매매 기록: 과거 값을 주는 곳이 없어 받을 때마다 날짜별로 기기에 쌓는다 (krProgram).
  // 장 마감(15:40) 전 오늘 값은 잠정(final=false), 그 뒤·지난 날 값은 확정. 확정 값은 잠정 값으로 덮지 않는다
  function loadProgram() { try { return JSON.parse(localStorage.getItem("krProgram") ?? "{}"); } catch { return {}; } }
  function recordProgram(p) {
    if (!p) return;
    const now = Api.kstNow(), today = now.toISOString().slice(0, 10);
    const final = p.date < today || now.getUTCHours() * 60 + now.getUTCMinutes() >= 15 * 60 + 40;
    const store = loadProgram();
    if (store[p.date]?.final && !final) return;
    store[p.date] = { arb: p.arb, nonArb: p.nonArb, total: p.total, final };
    try { localStorage.setItem("krProgram", JSON.stringify(store)); } catch { /* 저장 공간 부족 */ }
  }

  function box(rerender) {
    if (!loading && Date.now() - at > STALE_MS) {
      loading = true;
      Api.getMarketFlow(10)
        .then((d) => { cache = d; err = ""; recordProgram(d.program); })
        .catch((e) => { err = e.message; })
        .finally(() => { loading = false; at = Date.now(); rerender?.(); });
    }
    if (cache) return html(cache) + (err ? `<p class="dim">시장 수급 새로 받기 실패: ${err}</p>` : "");
    if (err) return `<div class="btc">시장 수급을 못 받음: ${err} (1분 뒤 다시 시도)</div>`;
    return `<div class="btc">시장 수급 불러오는 중…</div>`;
  }

  return { box, html, combo, nextExpiry, loadProgram, setOpen: (v) => { open = v; }, getCache: () => cache };
})();
