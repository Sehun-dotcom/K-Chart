// 테마: 해외 흐름(미국 테마 ETF 상대강도) ↔ 국내 대표 종목.
// 1층 '지금 세계에서 뭐가 뜨나'만 본다. 수출·수급 근거는 다음 단계에서 열로 붙인다.
// 모두 '후보'를 고르기 위한 참고이며 매수 신호가 아니다.
const Themes = (() => {
  // 테마 표 (직접 고쳐 가며 쓴다). us = 해외 기준 미국 ETF (없으면 null → 국내 흐름만)
  // hs = 관세청 수출 품목(HS 코드, 여러 개면 합산). null = 서비스업이라 상품 수출 통계 없음
  const THEMES = [
    { name: "반도체", hs: ["8542"], us: "SOXX", usName: "iShares 반도체",
      stocks: [["005930", "삼성전자"], ["000660", "SK하이닉스"], ["042700", "한미반도체"], ["058470", "리노공업"], ["007660", "이수페타시스"]] },
    { name: "2차전지", hs: ["8507"], us: "LIT", usName: "Global X 리튬·배터리",
      stocks: [["373220", "LG에너지솔루션"], ["006400", "삼성SDI"], ["247540", "에코프로비엠"], ["003670", "포스코퓨처엠"], ["066970", "엘앤에프"]] },
    { name: "전력기기", hs: ["8504", "8535", "8537"], us: "GRID", usName: "First Trust 스마트그리드",
      stocks: [["298040", "효성중공업"], ["267260", "HD현대일렉트릭"], ["010120", "LS ELECTRIC"], ["062040", "산일전기"], ["006260", "LS"]] },
    { name: "원전", hs: ["8401"], us: "NLR", usName: "VanEck 우라늄·원전",
      stocks: [["034020", "두산에너빌리티"], ["052690", "한전기술"], ["051600", "한전KPS"], ["083650", "비에이치아이"], ["032820", "우리기술"]] },
    { name: "방산", hs: ["9301", "8710", "9306"], us: "ITA", usName: "iShares 항공우주·방산",
      stocks: [["012450", "한화에어로스페이스"], ["064350", "현대로템"], ["079550", "LIG넥스원"], ["047810", "한국항공우주"], ["103140", "풍산"]] },
    { name: "바이오", hs: ["3002"], us: "XBI", usName: "SPDR 바이오텍",
      stocks: [["207940", "삼성바이오로직스"], ["068270", "셀트리온"], ["196170", "알테오젠"], ["000100", "유한양행"], ["141080", "리가켐바이오"]] },
    { name: "자동차", hs: ["8703", "8708"], us: "CARZ", usName: "First Trust 미래차",
      stocks: [["005380", "현대차"], ["000270", "기아"], ["012330", "현대모비스"], ["204320", "HL만도"], ["011210", "현대위아"]] },
    { name: "소프트웨어·인터넷", hs: null, us: "IGV", usName: "iShares 소프트웨어",
      stocks: [["035420", "NAVER"], ["035720", "카카오"], ["018260", "삼성에스디에스"]] },
    { name: "로봇", hs: ["847950"], us: "BOTZ", usName: "Global X 로봇·AI",
      stocks: [["277810", "레인보우로보틱스"], ["454910", "두산로보틱스"], ["108490", "로보티즈"], ["058610", "에스피지"], ["388720", "유일로보틱스"]] },
    { name: "게임", hs: null, us: "ESPO", usName: "VanEck 게임·e스포츠",
      stocks: [["259960", "크래프톤"], ["251270", "넷마블"], ["036570", "엔씨소프트"], ["263750", "펄어비스"]] },
    { name: "은행·금융", hs: null, us: "KBE", usName: "SPDR 은행",
      stocks: [["105560", "KB금융"], ["055550", "신한지주"], ["086790", "하나금융지주"], ["316140", "우리금융지주"]] },
    { name: "조선", hs: ["8901"], us: null,
      stocks: [["009540", "HD한국조선해양"], ["010140", "삼성중공업"], ["042660", "한화오션"], ["329180", "HD현대중공업"], ["082740", "한화엔진"]] },
    { name: "화장품", hs: ["3304"], us: null,
      stocks: [["090430", "아모레퍼시픽"], ["192820", "코스맥스"], ["161890", "한국콜마"], ["278470", "에이피알"], ["257720", "실리콘투"]] },
    { name: "음식료 (K푸드)", hs: ["190230"], us: null,
      stocks: [["003230", "삼양식품"], ["004370", "농심"], ["097950", "CJ제일제당"], ["271560", "오리온"], ["005180", "빙그레"]] },
    { name: "엔터", hs: null, us: null,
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

  // ---------- 수출 (관세청 품목별, 월별) ----------
  // 월 단위 자료(매월 15일경 전월까지)라 기기에 저장해 두고 2일이 지나면 새로 받는다.
  const EXPORT_TTL = 2 * 86400 * 1000;
  const ymAdd = (ym, k) => { // "2026.10" + k개월
    let y = +ym.slice(0, 4), m = +ym.slice(5, 7) + k;
    while (m < 1) { m += 12; y--; }
    while (m > 12) { m -= 12; y++; }
    return `${y}.${String(m).padStart(2, "0")}`;
  };
  async function exportRows(hs) {
    const cache = store.get("krExport", {});
    if (cache[hs] && Date.now() - cache[hs].at < EXPORT_TTL) return cache[hs].rows;
    const now = Api.kstNow();
    const end = `${now.getUTCFullYear()}.${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    const ym6 = (ym) => ym.replace(".", "");
    // 조회 기간이 1년 이내라 두 번: 최근 12개월 + 그 전 12개월 (전년 대비, 가속 여부에 필요)
    const a = await Api.getKrExport(hs, ym6(ymAdd(end, -11)), ym6(end));
    const b = await Api.getKrExport(hs, ym6(ymAdd(end, -23)), ym6(ymAdd(end, -12)));
    const rows = [...b, ...a];
    cache[hs] = { at: Date.now(), rows };
    store.set("krExport", cache);
    return rows;
  }
  // 테마의 품목들을 달별로 더한 뒤: 최근 3개월 합 전년 대비, 그 전 3개월 전년 대비(가속/둔화), 최근 6개월
  // latest = 전체 품목 중 가장 최근 달 (수출이 없는 달은 응답에 줄이 없으므로 0으로 센다)
  function exportStat(rowsList, latest) {
    const m = new Map();
    for (const rows of rowsList) for (const r of rows) m.set(r.ym, (m.get(r.ym) ?? 0) + r.exp);
    if (!latest || !m.size) return null;
    const first = [...m.keys()].sort()[0]; // 받은 기간보다 앞은 '모름'
    const val = (ym) => (ym < first ? null : m.get(ym) ?? 0);
    const sum3 = (ym) => { let t = 0; for (let k = 0; k < 3; k++) { const v = val(ymAdd(ym, -k)); if (v == null) return null; t += v; } return t; };
    const yoy = (cur, prev) => (cur && prev ? cur / prev - 1 : null);
    const yoy3 = yoy(sum3(latest), sum3(ymAdd(latest, -12)));
    const prior3 = yoy(sum3(ymAdd(latest, -3)), sum3(ymAdd(latest, -15)));
    const months = [];
    for (let k = 5; k >= 0; k--) {
      const ym = ymAdd(latest, -k);
      months.push({ ym, exp: val(ym), yoy: yoy(val(ym), val(ymAdd(ym, -12))) });
    }
    return { latest, yoy3, prior3, accel: yoy3 != null && prior3 != null ? yoy3 > prior3 : null, sum3: sum3(latest), months };
  }

  // ---------- 나라별 수출 (테마를 펼칠 때만 받는다) ----------
  // 최근 3개월 / 전년 같은 3개월을 나라 구분 없이 한 번에 받아 나라별로 더한다. 기간이 열쇠라 7일 저장
  const cty = {}; // 테마 이름 → { state: "loading" | "done" | "error", rows, error, latest }
  async function countryTotals(hs, start, end) {
    const key = `${hs}|${start}|${end}`;
    const cache = store.get("krExportCty", {});
    if (cache[key] && Date.now() - cache[key].at < 7 * 86400 * 1000) return cache[key].data;
    const data = await Api.getKrExportByCountry(hs, start, end);
    // 오래된 기간은 지워 저장 공간을 아낀다
    for (const k of Object.keys(cache)) if (Date.now() - cache[k].at > 7 * 86400 * 1000) delete cache[k];
    cache[key] = { at: Date.now(), data };
    try { store.set("krExportCty", cache); } catch { /* 저장 공간 부족이면 이번만 */ }
    return data;
  }
  async function loadCountries(t, latest, rerender) {
    cty[t.name] = { state: "loading", latest };
    const ym6 = (ym) => ym.replace(".", "");
    const cur = {}, prev = {};
    try {
      for (const hs of t.hs) {
        const a = await countryTotals(hs, ym6(ymAdd(latest, -2)), ym6(latest));
        const b = await countryTotals(hs, ym6(ymAdd(latest, -14)), ym6(ymAdd(latest, -12)));
        for (const [c, v] of Object.entries(a)) cur[c] = (cur[c] ?? 0) + v;
        for (const [c, v] of Object.entries(b)) prev[c] = (prev[c] ?? 0) + v;
      }
      const total = Object.values(cur).reduce((x, v) => x + v, 0);
      const rows = Object.keys(cur).map((c) => ({ c, exp: cur[c], share: total ? cur[c] / total : 0,
        yoy: prev[c] ? cur[c] / prev[c] - 1 : null })).sort((x, y) => y.exp - x.exp);
      cty[t.name] = { state: "done", latest, rows, total };
    } catch (e) {
      cty[t.name] = { state: "error", latest, error: e.message };
    }
    rerender?.();
  }
  function countryHtml(t, latest, rerender) {
    if (!t.hs || !latest) return "";
    const c = cty[t.name];
    if (!c || c.latest !== latest) { loadCountries(t, latest, rerender); return `<p class="dim">나라별 수출 불러오는 중…</p>`; }
    if (c.state === "loading") return `<p class="dim">나라별 수출 불러오는 중…</p>`;
    if (c.state === "error") return `<p class="dim">나라별 수출 못 받음: ${c.error}</p>`;
    const top = c.rows.slice(0, 6), rest = c.rows.slice(6).reduce((x, r) => x + r.exp, 0);
    return `<p class="dim">나라별 수출 (${ymText(ymAdd(latest, -2))}~${ymText(latest)} 3개월, 전년 같은 기간 대비)</p>
      <table class="reco-table"><thead><tr><th>나라</th><th>3개월 수출</th><th>비중</th><th>전년 대비</th></tr></thead><tbody>
      ${top.map((r) => `<tr class="nohover"><td>${r.c}</td><td class="num">${usdText(r.exp)}</td>
        <td class="num">${(r.share * 100).toFixed(0)}%</td><td class="num">${pctX(r.yoy)}</td></tr>`).join("")}
      ${rest > 0 ? `<tr class="nohover"><td class="dim">그 외 ${c.rows.length - 6}개 나라</td><td class="num">${usdText(rest)}</td>
        <td class="num">${((rest / c.total) * 100).toFixed(0)}%</td><td></td></tr>` : ""}
      </tbody></table>`;
  }

  async function run(cfg, onProgress, isCancelled) {
    const startedAt = new Date();
    const usSyms = [BENCH, ...new Set(THEMES.map((t) => t.us).filter(Boolean))];
    const krCodes = [...new Set(THEMES.flatMap((t) => t.stocks.map((s) => s[0])))];
    const hsCodes = [...new Set(THEMES.flatMap((t) => t.hs ?? []))];
    const total = usSyms.length + krCodes.length + 1 + hsCodes.length;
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
    const exp = {};
    let exportError = null;
    for (const hs of hsCodes) {
      if (isCancelled()) return null;
      onProgress(step++, total, { name: `수출 HS ${hs}` });
      try { exp[hs] = await exportRows(hs); }
      catch (e) { exportError = e.message; if (/키 없음/.test(e.message)) break; }
    }
    onProgress(total, total, null);

    const spy = us[BENCH] ? rets(us[BENCH]) : [null, null, null];
    const kospiR = rets(kospi);
    const expLatest = Object.values(exp).flat().map((r) => r.ym).sort().at(-1) ?? null;
    const results = THEMES.map((t) => {
      const u = t.us && us[t.us] ? rets(us[t.us]) : null;
      const usEx = u ? minus(u, spy) : null;
      const stocks = t.stocks.filter(([c]) => kr[c]?.length).map(([code, name]) => {
        const r = rets(kr[code]);
        return { code, name, kr: KOSDAQ.has(code) ? "KOSDAQ" : "KOSPI", r, ex: minus(r, kospiR), close: kr[code].at(-1).close };
      });
      const krR = WINDOWS.map((_, i) => mean(stocks.map((s) => s.r[i])));
      const krEx = minus(krR, kospiR);
      const ex = t.hs && t.hs.every((h) => exp[h]) ? exportStat(t.hs.map((h) => exp[h]), expLatest) : null;
      return { name: t.name, hs: t.hs, ex, us: t.us, usName: t.usName, usR: u, usEx, usState: usEx ? strength(usEx) : null,
        krR, krEx, krState: strength(krEx), stocks };
    });
    // 해외 4주 초과 수익 큰 순 → 해외 기준이 없는 테마는 아래에 국내 4주 초과 수익 순
    results.sort((a, b) => (a.usEx ? 0 : 1) - (b.usEx ? 0 : 1)
      || (a.usEx ? (b.usEx[1] ?? -9) - (a.usEx[1] ?? -9) : (b.krEx[1] ?? -9) - (a.krEx[1] ?? -9)));
    return {
      mode: "theme", results, excluded, checked: usSyms.length + krCodes.length, startedAt, finishedAt: new Date(),
      usDate: us[BENCH]?.at(-1)?.date ?? "-", krDate: kospi.at(-1) ? new Date(kospi.at(-1).time * 1000).toISOString().slice(0, 10) : "-",
      spy, kospiR, exportError,
      exportLatest: expLatest,
    };
  }

  // ---------- 화면 ----------
  const pct = (v) => (v == null ? "-" : `<span class="${v > 0 ? "up" : v < 0 ? "down" : ""}">${v > 0 ? "+" : ""}${(v * 100).toFixed(1)}%</span>`);
  const stateCell = (s) => (s == null ? `<span class="dim">-</span>`
    : `<b class="${s === "강함" ? "up" : s === "약함" ? "down" : "dim"}">${s}</b>`);

  const usdText = (v) => { // 달러 → '억 달러' 글
    if (v == null) return "-";
    const e = v / 1e8;
    return e >= 100 ? `${Math.round(e).toLocaleString("ko-KR")}억 달러` : `${e.toFixed(e >= 10 ? 0 : 1)}억 달러`;
  };
  const ymText = (ym) => `${+ym.slice(5, 7)}월`;
  // 수출 증가율: 기준이 아주 작으면(원전처럼 건별로 튀는 품목) 수천 %가 나오므로 5배 이상이면 '몇 배'로
  const pctX = (v) => (v != null && v >= 4 ? `<span class="up">${Math.round(1 + v).toLocaleString("ko-KR")}배</span>` : pct(v));
  function exportCell(t) {
    if (!t.hs) return `<span class="dim">해당 없음</span>`;
    if (!t.ex) return `<span class="dim">-</span>`;
    const acc = t.ex.accel == null ? "" : t.ex.accel ? "가속" : "둔화";
    return `${pctX(t.ex.yoy3)}<small>${ymText(t.ex.latest)}까지${acc ? ` · ${acc}` : ""}</small>`;
  }
  function exportDetail(t) {
    if (!t.hs) return `<p class="dim">수출: 서비스업이라 상품 수출 통계 없음</p>`;
    if (!t.ex) return `<p class="dim">수출: 자료 없음 (HS ${t.hs.join(", ")})</p>`;
    return `<p class="dim">수출 (관세청, HS ${t.hs.join(" + ")}) · 최근 3개월 ${usdText(t.ex.sum3)}, 전년 대비 ${pctX(t.ex.yoy3)}
      (그 전 3개월은 ${pctX(t.ex.prior3)})<br>달별: ${t.ex.months.map((x) => `${ymText(x.ym)} ${usdText(x.exp)} ${pctX(x.yoy)}`).join(" · ")}</p>`;
  }

  function render(r, openName, rerender) {
    const e = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const expNote = r.exportError ? ` · <span class="down">수출 못 받음: ${e(r.exportError)}</span>`
      : r.exportLatest ? ` · 수출 기준 ${r.exportLatest.replace(".", "년 ")}월까지` : "";
    // 폰: 공공데이터포털 키를 이 기기에 한 번 입력 (PC는 server/keys.local.json)
    const keyBox = Api.isNative && r.exportError && /키 없음/.test(r.exportError)
      ? `<p>공공데이터포털 일반 인증키: <input id="dgk-input" type="password" autocomplete="off" style="width:220px">
          <button id="dgk-save">이 기기에 저장</button> <small class="dim">저장 뒤 '검색 시작'을 다시 누르세요</small></p>` : "";
    let html = keyBox + `<p class="dim">미국 기준일 ${r.usDate} (S&P500 ${WIN_NAMES.map((w, i) => `${w} ${pct(r.spy[i]).replace(/<[^>]+>/g, "")}`).join(" · ")})
      · 국내 기준일 ${r.krDate} (코스피 ${WIN_NAMES.map((w, i) => `${w} ${pct(r.kospiR[i]).replace(/<[^>]+>/g, "")}`).join(" · ")})${expNote}</p>
      <table class="reco-table theme-table"><thead>
      <tr><th rowspan="2">테마</th><th rowspan="2">해외 기준 (미국 ETF)</th><th colspan="3">해외: S&P500 대비</th><th rowspan="2">해외</th>
        <th colspan="3">국내 대표 종목 평균: 코스피 대비</th><th rowspan="2">국내</th>
        <th rowspan="2">수출<small>최근 3개월<br>전년 대비</small></th></tr>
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
        <td>${stateCell(t.krState)}</td>
        <td class="num">${exportCell(t)}</td></tr>`;
      if (open) {
        html += `<tr class="nohover theme-detail"><td colspan="11">
          ${exportDetail(t)}${countryHtml(t, r.exportLatest, rerender)}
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
      수출 = 관련 품목(HS) 최근 3개월 수출 합 ÷ 전년 같은 3개월 − 1 (관세청 월별, 매월 15일경 전월까지 나옴). '가속' = 그 전 3개월보다 증가율이 높음.
      선박·방산처럼 계약·인도 시점에 몰리는 품목은 크게 튑니다.
      데이터: 야후(미국 ETF, 비공식) · 네이버(국내) · 관세청(수출, 공공데이터포털 키). 테마 표는 고쳐 쓸 수 있습니다.</p>`;
    return html;
  }

  document.addEventListener("click", (ev) => {
    if (ev.target.id !== "dgk-save") return;
    const v = document.getElementById("dgk-input")?.value.trim();
    if (!v) return;
    localStorage.setItem("dataGoKrKey", JSON.stringify(v));
    ev.target.textContent = "저장됨";
  });

  return { THEMES, run, render };
})();
