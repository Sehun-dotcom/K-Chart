// 테마: 해외 흐름(미국 테마 ETF 상대강도) ↔ 국내 대표 종목.
// 1층 '지금 세계에서 뭐가 뜨나'만 본다. 수출·수급 근거는 다음 단계에서 열로 붙인다.
// 모두 '후보'를 고르기 위한 참고이며 매수 신호가 아니다.
const Themes = (() => {
  // 테마 표 (직접 고쳐 가며 쓴다). us = 해외 기준 미국 ETF (없으면 null → 국내 흐름만)
  const THEMES = [
    { name: "반도체", us: "SOXX", usName: "iShares 반도체",
      stocks: [["005930", "삼성전자"], ["000660", "SK하이닉스"], ["042700", "한미반도체"], ["058470", "리노공업"], ["007660", "이수페타시스"]] },
    { name: "2차전지", us: "LIT", usName: "Global X 리튬·배터리",
      stocks: [["373220", "LG에너지솔루션"], ["006400", "삼성SDI"], ["247540", "에코프로비엠"], ["003670", "포스코퓨처엠"], ["066970", "엘앤에프"]] },
    { name: "전력기기", us: "GRID", usName: "First Trust 스마트그리드",
      stocks: [["298040", "효성중공업"], ["267260", "HD현대일렉트릭"], ["010120", "LS ELECTRIC"], ["062040", "산일전기"], ["006260", "LS"]] },
    { name: "원전", us: "NLR", usName: "VanEck 우라늄·원전",
      stocks: [["034020", "두산에너빌리티"], ["052690", "한전기술"], ["051600", "한전KPS"], ["083650", "비에이치아이"], ["032820", "우리기술"]] },
    { name: "방산", us: "ITA", usName: "iShares 항공우주·방산",
      stocks: [["012450", "한화에어로스페이스"], ["064350", "현대로템"], ["079550", "LIG넥스원"], ["047810", "한국항공우주"], ["103140", "풍산"]] },
    { name: "바이오", us: "XBI", usName: "SPDR 바이오텍",
      stocks: [["207940", "삼성바이오로직스"], ["068270", "셀트리온"], ["196170", "알테오젠"], ["000100", "유한양행"], ["141080", "리가켐바이오"]] },
    { name: "자동차", us: "CARZ", usName: "First Trust 미래차",
      stocks: [["005380", "현대차"], ["000270", "기아"], ["012330", "현대모비스"], ["204320", "HL만도"], ["011210", "현대위아"]] },
    { name: "소프트웨어·인터넷", us: "IGV", usName: "iShares 소프트웨어",
      stocks: [["035420", "NAVER"], ["035720", "카카오"], ["018260", "삼성에스디에스"]] },
    { name: "로봇", us: "BOTZ", usName: "Global X 로봇·AI",
      stocks: [["277810", "레인보우로보틱스"], ["454910", "두산로보틱스"], ["108490", "로보티즈"], ["058610", "에스피지"], ["388720", "유일로보틱스"]] },
    { name: "게임", us: "ESPO", usName: "VanEck 게임·e스포츠",
      stocks: [["259960", "크래프톤"], ["251270", "넷마블"], ["036570", "엔씨소프트"], ["263750", "펄어비스"]] },
    { name: "은행·금융", us: "KBE", usName: "SPDR 은행",
      stocks: [["105560", "KB금융"], ["055550", "신한지주"], ["086790", "하나금융지주"], ["316140", "우리금융지주"]] },
    { name: "조선", us: null,
      stocks: [["009540", "HD한국조선해양"], ["010140", "삼성중공업"], ["042660", "한화오션"], ["329180", "HD현대중공업"], ["082740", "한화엔진"]] },
    { name: "화장품", us: null,
      stocks: [["090430", "아모레퍼시픽"], ["192820", "코스맥스"], ["161890", "한국콜마"], ["278470", "에이피알"], ["257720", "실리콘투"]] },
    { name: "음식료 (K푸드)", us: null,
      stocks: [["003230", "삼양식품"], ["004370", "농심"], ["097950", "CJ제일제당"], ["271560", "오리온"], ["005180", "빙그레"]] },
    { name: "엔터", us: null,
      stocks: [["352820", "하이브"], ["035900", "JYP Ent."], ["041510", "에스엠"], ["122870", "와이지엔터테인먼트"]] },
  ];
  // 코스닥 종목 (나머지는 코스피). 차트로 갈 때 시장 표시용
  const KOSDAQ = new Set(["058470", "247540", "083650", "032820", "257720", "196170", "141080", "277810", "108490",
    "058610", "388720", "035900", "041510", "122870", "263750"]);
  const BENCH = "SPY";                 // 미국 기준: S&P500
  const WINDOWS = [5, 20, 60];         // 거래일: 1주, 4주, 12주
  const WIN_NAMES = ["1주", "4주", "12주"];

  const ret = (bars, k) => (bars.length > k ? bars.at(-1).close / bars.at(-1 - k).close - 1 : null);
  const rets = (bars) => WINDOWS.map((k) => ret(bars, k));
  const minus = (a, b) => a.map((v, i) => (v == null || b[i] == null ? null : v - b[i]));
  const mean = (arr) => { const v = arr.filter((x) => x != null); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
  // 세 기간 초과 수익이 모두 + → 강함, 모두 - → 약함, 섞이면 엇갈림
  function strength(ex) {
    const v = ex.filter((x) => x != null);
    if (!v.length) return null;
    const up = v.filter((x) => x > 0).length;
    return up === v.length ? "강함" : up === 0 ? "약함" : "엇갈림";
  }

  async function run(cfg, onProgress, isCancelled) {
    const startedAt = new Date();
    const usSyms = [BENCH, ...new Set(THEMES.map((t) => t.us).filter(Boolean))];
    const krCodes = [...new Set(THEMES.flatMap((t) => t.stocks.map((s) => s[0])))];
    const total = usSyms.length + krCodes.length + 1;
    let step = 0;
    const excluded = {};
    const us = {};
    for (const sym of usSyms) {
      if (isCancelled()) return null;
      onProgress(step++, total, { name: `미국 ${sym}` });
      try { us[sym] = await Api.getUsDaily(sym, "6mo"); } catch { excluded["해외 조회 실패"] = (excluded["해외 조회 실패"] ?? 0) + 1; }
    }
    onProgress(step++, total, { name: "코스피 지수" });
    const kospi = Api.krClosedOnly(await Api.getKrIndex("KOSPI", 80), "1d");
    const kr = {};
    for (const code of krCodes) {
      if (isCancelled()) return null;
      onProgress(step++, total, { name: THEMES.flatMap((t) => t.stocks).find((s) => s[0] === code)[1] });
      try { kr[code] = Api.krClosedOnly(await Api.getCandles(`KRX-${code}`, "1d", 80), "1d"); }
      catch { excluded["종목 조회 실패"] = (excluded["종목 조회 실패"] ?? 0) + 1; }
    }
    onProgress(total, total, null);

    const spy = us[BENCH] ? rets(us[BENCH]) : [null, null, null];
    const kospiR = rets(kospi);
    const results = THEMES.map((t) => {
      const u = t.us && us[t.us] ? rets(us[t.us]) : null;
      const usEx = u ? minus(u, spy) : null;
      const stocks = t.stocks.filter(([c]) => kr[c]?.length).map(([code, name]) => {
        const r = rets(kr[code]);
        return { code, name, kr: KOSDAQ.has(code) ? "KOSDAQ" : "KOSPI", r, ex: minus(r, kospiR), close: kr[code].at(-1).close };
      });
      const krR = WINDOWS.map((_, i) => mean(stocks.map((s) => s.r[i])));
      const krEx = minus(krR, kospiR);
      return { name: t.name, us: t.us, usName: t.usName, usR: u, usEx, usState: usEx ? strength(usEx) : null,
        krR, krEx, krState: strength(krEx), stocks };
    });
    // 해외 4주 초과 수익 큰 순 → 해외 기준이 없는 테마는 아래에 국내 4주 초과 수익 순
    results.sort((a, b) => (a.usEx ? 0 : 1) - (b.usEx ? 0 : 1)
      || (a.usEx ? (b.usEx[1] ?? -9) - (a.usEx[1] ?? -9) : (b.krEx[1] ?? -9) - (a.krEx[1] ?? -9)));
    return {
      mode: "theme", results, excluded, checked: usSyms.length + krCodes.length, startedAt, finishedAt: new Date(),
      usDate: us[BENCH]?.at(-1)?.date ?? "-", krDate: kospi.at(-1) ? new Date(kospi.at(-1).time * 1000).toISOString().slice(0, 10) : "-",
      spy, kospiR,
    };
  }

  // ---------- 화면 ----------
  const pct = (v) => (v == null ? "-" : `<span class="${v > 0 ? "up" : v < 0 ? "down" : ""}">${v > 0 ? "+" : ""}${(v * 100).toFixed(1)}%</span>`);
  const stateCell = (s) => (s == null ? `<span class="dim">-</span>`
    : `<b class="${s === "강함" ? "up" : s === "약함" ? "down" : "dim"}">${s}</b>`);

  function render(r, openName) {
    const e = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    let html = `<p class="dim">미국 기준일 ${r.usDate} (S&P500 ${WIN_NAMES.map((w, i) => `${w} ${pct(r.spy[i]).replace(/<[^>]+>/g, "")}`).join(" · ")})
      · 국내 기준일 ${r.krDate} (코스피 ${WIN_NAMES.map((w, i) => `${w} ${pct(r.kospiR[i]).replace(/<[^>]+>/g, "")}`).join(" · ")})</p>
      <table class="reco-table theme-table"><thead>
      <tr><th rowspan="2">테마</th><th rowspan="2">해외 기준 (미국 ETF)</th><th colspan="3">해외: S&P500 대비</th><th rowspan="2">해외</th>
        <th colspan="3">국내 대표 종목 평균: 코스피 대비</th><th rowspan="2">국내</th></tr>
      <tr>${WIN_NAMES.map((w) => `<th>${w}</th>`).join("")}${WIN_NAMES.map((w) => `<th>${w}</th>`).join("")}</tr>
      </thead><tbody>`;
    for (const t of r.results) {
      const open = openName === t.name;
      html += `<tr data-theme="${e(t.name)}" class="${open ? "open" : ""}">
        <td><b>${open ? "▾" : "▸"} ${e(t.name)}</b></td>
        <td>${t.us ? `${t.us}<small>${e(t.usName)}</small>` : `<span class="dim">없음 (국내 흐름만)</span>`}</td>
        ${(t.usEx ?? [null, null, null]).map((v) => `<td class="num">${pct(v)}</td>`).join("")}
        <td>${stateCell(t.usState)}</td>
        ${t.krEx.map((v) => `<td class="num">${pct(v)}</td>`).join("")}
        <td>${stateCell(t.krState)}</td></tr>`;
      if (open) {
        html += `<tr class="nohover theme-detail"><td colspan="10">
          ${t.us ? `<p class="dim">${t.us} 자체 수익률: ${WIN_NAMES.map((w, i) => `${w} ${pct(t.usR[i])}`).join(" · ")}</p>` : ""}
          <table class="reco-table"><thead><tr><th>종목</th><th>종가</th>
            ${WIN_NAMES.map((w) => `<th>${w}</th>`).join("")}${WIN_NAMES.map((w) => `<th>${w} 코스피 대비</th>`).join("")}</tr></thead><tbody>
          ${t.stocks.map((s) => `<tr data-market="KRX-${s.code}" data-unit="1d" data-kr-name="${e(s.name)}" data-kr-market="${s.kr}">
            <td><b>${e(s.name)}</b><small>${s.code}</small></td><td class="num">${s.close.toLocaleString("ko-KR")}</td>
            ${s.r.map((v) => `<td class="num">${pct(v)}</td>`).join("")}${s.ex.map((v) => `<td class="num">${pct(v)}</td>`).join("")}</tr>`).join("")}
          </tbody></table><p class="dim">종목 줄을 누르면 그 종목 일봉 차트로 이동합니다.</p></td></tr>`;
      }
    }
    html += `</tbody></table>
      <p class="dim">해외 = 미국 테마 ETF 수익률 − S&P500 수익률 (마감된 날 종가, 1주·4주·12주 = 5·20·60거래일).
      국내 = 대표 종목 단순 평균 수익률 − 코스피 수익률 (마감된 일봉). 세 기간 모두 + 이면 '강함', 모두 − 이면 '약함', 섞이면 '엇갈림'.
      해외는 강한데 국내가 아직 약하면 '따라갈지' 볼 후보, 둘 다 강하면 이미 반영 중일 수 있습니다. 매수 신호가 아닙니다.
      데이터: 야후(미국 ETF, 비공식) · 네이버(국내). 테마 표는 고쳐 쓸 수 있습니다.</p>`;
    return html;
  }

  return { THEMES, run, render };
})();
