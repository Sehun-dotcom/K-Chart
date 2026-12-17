// 8단계: 추천 탭 화면. 검색 판정은 scan.js, 지표 계산은 indicators.js.
// 앱이 열려 있을 때만, '검색 시작'을 눌렀을 때만 조회한다.

const RECO_FIELDS = [
  // [키, 이름, 단위, 적용 모드]
  ["minValueEok", "24시간 거래대금 하한", "억 원", "both"],
  ["rsiMax", "15분·1시간 RSI 이 값 이상 제외", "", "rising"],
  ["maxGapPct", "1시간 MA50 이격 이 % 초과 제외", "%", "rising"],
  ["volBoost", "가점: 거래량이 20봉 평균의 (코인 1시간봉 / 주식 일봉)", "배 이상", "rising,bt,strise"],
  ["breakoutBars", "가점: 종가가 앞선 N봉 최고가 돌파", "봉", "rising,bt,strise"],
  ["zoneRoomPct", "가점: 위 매물대까지 여유", "% 이상", "rising,bt,strise"],
  ["osLow", "4시간 RSI 하한", "", "oversold"],
  ["osHigh", "4시간 RSI 상한", "", "oversold"],
  ["patternMaxAgo", "이 봉 수보다 오래전에 돌파한 패턴은 제외", "봉", "pattern"],
  ["divMaxAgo", "뒤 저점이 최근", "봉 안", "div"],
  ["divRsiMax", "상승 다이버전스: 앞 저점의 RSI", "이하", "div,bt"],
  ["divMaxGap", "상승 다이버전스: 두 저점 사이 간격", "봉 이하", "div,bt"],
  ["krTopN", "코스피·코스닥 각각 시가총액 상위 (최대 100)", "종목", "krflow,strise"],
  ["krMinRatio", "외국인·기관 각각 순매수가 그날 거래량의", "% 이상", "krflow,strise"],
  ["stMinValueEok", "주식: 최근 20일 평균 거래대금 하한", "억 원", "strise"],
  ["stRsiMax", "주식: 일봉 RSI 이 값 이상 제외", "", "strise"],
  ["stMaxGapPct", "주식: 일봉 MA20 이격 이 % 초과 제외", "%", "strise"],
  ["krMinDays", "외국인·기관이 함께 순매수한 연속 일수", "일 이상", "krflow"],
  ["btCoins", "검증: 거래대금 상위 코인 수", "개", "bt"],
  ["btBars", "검증: 봉마다 받을 과거 봉 수", "개", "bt"],
  ["btFeePct", "검증: 왕복 수수료", "%", "bt"],
  ["btStocks", "검증(주식): 코스피·코스닥 각각 시가총액 상위", "종목", "bt"],
  ["btFeeStockPct", "검증(주식): 왕복 비용 (수수료+거래세)", "%", "bt"],
];
const RECO_DEFAULTS = { ...Scan.DEFAULTS, ...KrFlow.DEFAULTS, ...Backtest.DEFAULTS };

const MODE_DESC = {
  company: "종목 분석: 한 종목의 연간·분기 실적(증권사 추정 E 포함), EPS, PER·PBR, 주가 추이, 증권사 목표주가를 그래프로 봅니다. "
    + "위에서 관심 종목을 누르거나 검색하세요. 숫자를 그림으로 보여 줄 뿐 판단은 하지 않습니다.",
  today: "오늘: 한 장 요약. 지금 시장(코스피·코스닥 지수와 오늘 순매수, 외국인 현물·선물, 비트코인)은 '검색 시작'으로 새로 받고, "
    + "밤사이 해외와 오늘의 후보는 각 검색의 마지막 결과를 모아 보여 줍니다. '한 번에 검색'을 하면 전부 새로 채워집니다.",
  forflow: "외국인 수급: 2022년부터 지금까지 코스피·코스닥 외국인 순매수를 그래프 하나로. 막대 = 하루·한 주·한 달 순매수, 굵은 선 = 누적, 회색 = 지수. "
    + "연도별 합계와 최근 흐름(5일·20일 합, 연속 일수)을 함께 봅니다. 다음 일별 확정치(오늘은 잠정), 약 5초.",
  intraday: "장중 수급: 외국인이 장 초반·장중·장 마감 중 언제 사고 팔았는지. PC 서버가 장중 5분마다 기록한 누적 값으로 흐름 그래프, 구간별 순매수, "
    + "매수↔매도 전환 시점과 그때 함께 움직인 것(선물·프로그램·달러/원·코스피)을 보여줍니다. '검색 시작' = 최신 기록 불러오기.",
  mkmap: "시장 지도: 국내 업종(네이버 79개) 상자 안에 종목 상자. 크기는 시가총액, 색은 오늘 등락 · 5일 등락 · 외국인+기관 5일 순매수(시가총액 대비) 중 고른 값. "
    + "어느 업종으로 돈이 쏠리는지 한눈에 봅니다. 업종 이름을 누르면 그 업종만, 종목을 누르면 차트로.",
  brief: "아침 브리핑: 어젯밤 미국 증시(S&P500·나스닥·필라델피아 반도체·VIX), 금리·달러(미국 10년물·달러지수·달러/원), "
    + "원자재(유가·금·구리), 한국 관련(EWY·비트코인)의 전일 대비·5일 변화. 맨 위 풀이는 정해 둔 기준을 넘은 것만 씁니다.",
  watch: "관심 점검: 즐겨찾기(★)한 코인·주식을 이 앱의 기준으로 한 번에 봅니다. "
    + "추세 정렬 = 코인 1시간·4시간봉 종가 > MA50·MA50 상승·종가 > VWMA100 (주식은 일봉·주봉 MA20 기준), "
    + "RSI(14), 최근 매수/매도 후보, 20봉 돌파와 강도. 두 시간대 모두 정렬 → 하나만 → 이탈 순서. 마감된 봉 기준.",
  rising: "마감된 15분·1시간·4시간봉이 모두 종가 > MA50, MA50 상승 중, 종가 > VWMA100인 코인. "
    + "거래대금이 적거나, RSI 과열이거나, MA50에서 너무 벌어진 코인은 뺍니다. 점수 = 가점 개수.",
  oversold: "마감된 4시간봉 RSI가 정해진 구간(기본 25~30) 안에 있는 코인. RSI가 낮은 순서.",
  pattern: "1시간·4시간·일봉에서 가장 최근 패턴(삼각형·웨지·플래그·박스)이 잡힌 코인. "
    + "최근 3봉 안 돌파 → 진행 중(꼭짓점 가까운 순) → 그보다 앞서 돌파 순서. 스윙 판정 봉 수는 차트의 분석 도구 설정을 따릅니다.",
  div: "4시간·일봉에서 가격 저점은 더 낮아졌는데 RSI 저점은 높아진 코인 (내리는 힘이 약해졌다는 뜻의 후보). "
    + "마감된 봉만 보고, 뒤 저점 아래로 마감했으면 뺍니다. 저점이 최근인 순서. 저점 판정 봉 수는 차트의 분석 도구 설정을 따릅니다.",
  theme: "테마 (해외 흐름): 미국 테마 ETF가 S&P500보다 얼마나 강한지(1주·4주·12주)와, 같은 테마 국내 대표 종목이 코스피보다 얼마나 강한지를 나란히 봅니다. "
    + "해외 4주 초과 수익이 큰 순서. 줄을 누르면 종목이 펼쳐집니다. 수출·수급 근거는 아직 없습니다 (다음 단계).",
  krflow: "국내주식: 주도 섹터 후보(업종별 외국인+기관 순매수 합)와 외국인·기관이 함께 순매수하는 종목 (코스피·코스닥 시가총액 상위, ETF 제외). "
    + "순매수 수량이 그날 거래량에서 차지하는 비율과 함께 산 연속 일수로 봅니다. 연속 일수가 긴 순서. "
    + "데이터: 네이버 금융 (연기금 구분 없음, 기관 = 연기금 포함 합계).",
  strise: "국내주식 (코스피·코스닥 시가총액 상위, ETF 제외): 마감된 일봉·주봉이 모두 종가 > MA20, MA20 상승 중, 종가 > VWMA100인 종목. "
    + "거래대금이 적거나, 일봉 RSI 과열이거나, MA20에서 너무 벌어진 종목은 뺍니다. 점수 = 가점 개수 (외국인·기관 함께 순매수 포함). "
    + "주식은 분봉이 약 1주일치뿐이라 일봉·주봉으로 봅니다. 성과 기록에는 저장하지 않습니다.",
  bt: "검증: 차트의 매수/매도 후보 규칙을 과거 봉에 그대로 돌려 일정 시간 뒤 결과를 봅니다 (코인 4시간·24시간, 일봉과 주식은 1일·5일). "
    + "진입은 신호 봉 다음 봉 시가, 마감된 봉만. 아래 '붙인 조건'은 이 앱에 이미 있는 기준(가점·BTC 또는 시장 지수 추세)을 하나씩 더했을 때입니다.",
};
const PATTERN_UNIT_NAMES = { "1h": "1시간", "4h": "4시간", "1d": "일" };

const reco = {
  view: "chart",
  mode: store.get("recoMode", "today"),
  cfg: { ...RECO_DEFAULTS, ...store.get("recoCfg", {}) },
  krOpen: null,  // 국내 수급: 펼쳐 본 종목 코드
  intraDate: null, // 장중 수급: 고른 날짜 (없으면 최신)
  ff: { mkt: store.get("ffMkt", "KOSPI"), range: store.get("ffRange", "all"), unit: store.get("ffUnit", "w") }, // 외국인 수급: 시장·범위·묶음
  mapOpts: { mode: store.get("mapMode", "d1"), focus: null, open: null }, // 시장 지도: 색 기준, 크게 본 업종, 폰 목록에서 펼친 업종
  themeOpen: null, // 테마: 펼쳐 본 테마 이름
  co: { cur: null, range: store.get("coRange", "1y"), results: [] }, // 종목 분석: 고른 종목, 주가 기간, 검색 결과
  running: null, // 진행 중인 검색 표시 (객체가 바뀌면 이전 검색은 중단)
  last: {},      // 모드별 마지막 결과 (기기에 저장, 다시 켜도 남음)
};

// 모드별 마지막 검색 결과를 기기에 저장한다 (새로고침·앱 재시작 뒤에도 그대로 보이게).
// 검증(bt)은 받은 봉이 커서 저장하지 않는다. 성과 기록은 따로 저장된다.
const SAVE_MODES = ["forflow", "today", "company", "mkmap", "brief", "watch", "rising", "oversold", "pattern", "div", "theme", "krflow", "strise"];
for (const m of SAVE_MODES) {
  const r = store.get(`recoLast_${m}`, null);
  if (!r) continue;
  r.startedAt = new Date(r.startedAt);
  r.finishedAt = new Date(r.finishedAt);
  r.saved = true;
  reco.last[m] = r;
}
function saveResult(mode, r) {
  try { store.set(`recoLast_${mode}`, r); return true; } catch { return false; } // 저장 공간이 부족하면 이번 결과만 못 남김
}

// ---------- 탭 전환 ----------
function setView(view) {
  reco.view = view;
  document.body.classList.toggle("view-reco", view === "reco");
  for (const b of document.querySelectorAll("#tabs button")) b.classList.toggle("on", b.dataset.view === view);
  if (view === "reco") renderReco();
}

$("tabs").addEventListener("click", (e) => {
  const v = e.target.closest("button")?.dataset.view;
  if (v) setView(v);
});

// ---------- 화면 그리기 ----------
// 오늘이면 시각만, 지난 날이면 날짜도 (저장된 결과)
const fmtTime = (d) => (d.toDateString() === new Date().toDateString() ? "" : `${d.getMonth() + 1}/${d.getDate()} `)
  + d.toLocaleTimeString("ko-KR");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function renderReco() {
  for (const b of document.querySelectorAll("#reco-modes button")) b.classList.toggle("on", b.dataset.mode === reco.mode);
  // 머리말 제목 = 메뉴에서 고른 모드 이름
  $("reco-title").textContent = document.querySelector(`#reco-modes button[data-mode="${reco.mode}"]`)?.textContent ?? "추천";
  document.body.classList.toggle("reco-perf", reco.mode === "perf");
  if (reco.mode === "perf") { renderPerf(); return; }
  $("reco-desc").textContent = MODE_DESC[reco.mode];
  $("reco-run").textContent = reco.running ? "검색 중지" : "검색 시작";
  renderForm();

  if (reco.mode === "bt") { $("reco-btc").innerHTML = ""; Backtest.render(reco.cfg); return; }
  // 주식 모드: 맨 위에 시장 수급 (외국인 현물·선물 조합). 검색과 따로 받는다
  const mkt = reco.mode === "strise" || reco.mode === "krflow"
    ? MktFlow.box(() => { if (reco.view === "reco" && (reco.mode === "strise" || reco.mode === "krflow")) renderReco(); }) : "";
  const r = reco.last[reco.mode];
  if (reco.mode === "company") {
    $("reco-btc").innerHTML = "";
    $("reco-result").innerHTML = Company.render(r, { range: reco.co.range, cur: coTarget() }, coCands(r), reco.co.results);
    return;
  }
  if (reco.mode === "today") { // 지금 시장은 이 모드 결과, 나머지는 다른 검색의 마지막 결과
    $("reco-btc").innerHTML = "";
    $("reco-result").innerHTML = Today.render(r, reco.last);
    return;
  }
  if (!r) {
    $("reco-btc").innerHTML = mkt;
    $("reco-result").innerHTML = reco.running ? "" : `<p class="dim">'검색 시작'을 누르면 조회합니다.</p>`;
    return;
  }

  $("reco-btc").innerHTML = mkt + (["theme", "watch", "brief", "mkmap", "intraday", "forflow"].includes(r.mode) ? "" : r.mode === "krflow"
    ? `<div class="btc">장 상태: <b>${r.marketStatus === "OPEN" ? "장중" : "장 마감"}</b>
        · 최근 날짜가 오늘이고 장중(또는 18시 전)이면 '잠정', 아니면 '확정'</div>`
    : `<div class="btc ${r.btc.warn ? "warn" : ""}">
    ${r.benchName ?? "비트코인 4시간 추세"}: <b>${r.btc.label}</b>${r.btc.warn ? " — 하락 추세에서는 후보도 함께 밀리기 쉽습니다" : ""}</div>`);

  const ex = Object.entries(r.excluded).map(([k, v]) => `${k} ${v}`).join(" · ");
  const head = `<p class="dim">기준 ${fmtTime(r.finishedAt)} (시작 ${fmtTime(r.startedAt)}) · 조회 ${r.checked}개
    ${ex ? ` · 제외: ${ex}` : ""}${r.saved ? ` · <b>저장된 결과</b> (새로 보려면 '검색 시작')` : ""}</p>`;

  if (r.mode === "watch") { $("reco-result").innerHTML = head + watchTable(r.results); return; }
  if (r.mode === "brief") { $("reco-result").innerHTML = head + Brief.render(r); return; }
  if (r.mode === "intraday") { $("reco-result").innerHTML = head + Intraday.render(r); return; }
  if (r.mode === "forflow") { $("reco-result").innerHTML = head + ForFlow.render(r, reco.ff); return; }
  if (r.mode === "mkmap") { $("reco-result").innerHTML = head + MarketMap.render(r, reco.mapOpts, reco.last.krflow?.stockStats); return; }
  if (r.mode === "theme") { $("reco-result").innerHTML = head + Themes.render(r, reco.themeOpen, () => { if (reco.view === "reco" && reco.mode === "theme") renderReco(); }); return; }
  if (r.mode === "krflow") {
    $("reco-result").innerHTML = head + sectorTable(r) + (r.results.length ? krTable(r.results)
      : `<p class="none">후보 없음</p><p class="dim">조건에 맞는 종목이 없습니다. 정상적인 결과입니다.</p>`);
    return;
  }

  if (!r.results.length) {
    $("reco-result").innerHTML = head + `<p class="none">후보 없음</p>
      <p class="dim">조건에 맞는 코인이 없습니다. 정상적인 결과입니다.</p>`;
    return;
  }

  if (r.mode === "pattern") { $("reco-result").innerHTML = head + patternTable(r.results); return; }

  if (r.mode === "div") { $("reco-result").innerHTML = head + divTable(r.results); return; }

  const scored = r.mode !== "oversold";
  const rows = r.results.map((c, i) => `<tr data-market="${c.market}"${c.unit ? ` data-unit="${c.unit}"` : ""}${c.kr ? ` data-kr-name="${esc(c.name)}" data-kr-market="${c.kr}"` : ""}>
      <td class="rank">${i + 1}</td>
      <td><b>${esc(c.name)}</b><small>${c.market.slice(4)}</small></td>
      <td class="num">${fmtPrice(c.price)}</td>
      <td class="num score">${scored ? c.score : c.reasons[0].split(" ").at(-1)}</td>
      <td>${c.reasons.map((x) => `<div>${esc(x)}</div>`).join("")}
          ${c.bonus.map((x) => `<span class="tag">${esc(x)}</span>`).join("")}</td>
      <td class="num"><b>${fmtPrice(c.invalidPrice)}</b><small>${esc(c.invalidText)}</small>
          ${c.price < c.invalidPrice ? `<small class="broken">현재가가 이미 아래 (진행 중인 봉)</small>` : ""}</td>
    </tr>`).join("");

  $("reco-result").innerHTML = head + `<table class="reco-table">
    <thead><tr><th></th><th>후보</th><th>현재가</th><th>${scored ? "점수" : "RSI"}</th>
      <th>통과한 조건 / 가점</th><th>무효 가격</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <p class="dim">후보는 상승을 보장하지 않습니다. 줄을 누르면 차트로 이동합니다.</p>`;
}

// 차트 패턴 결과 표: 패턴 이름, 봉, 돌파 여부, 무효 가격, 목표가
function patternTable(results) {
  const rows = results.map((c) => {
    const p = c.pattern, b = p.breakout;
    const brk = b
      ? `<span class="${b.dir === "up" ? "up" : "down"}">${b.dir === "up" ? "위로 돌파" : "아래로 이탈"}</span><small>${b.ago}봉 전</small>`
      : `<span>진행 중</span>${p.remain != null ? `<small>꼭짓점까지 ${p.remain}봉</small>` : ""}`;
    const sc = p.scenarios.length === 1 ? p.scenarios[0] : null;
    const price = (k) => (sc ? fmtPrice(sc[k])
      : p.scenarios.map((s) => `<small>${s.dir === "up" ? "↑" : "↓"} ${fmtPrice(s[k])}</small>`).join(""));
    return `<tr data-market="${c.market}" data-unit="${c.unit}" data-tool="pattern">
      <td><b>${esc(c.name)}</b><small>${c.market.slice(4)}</small></td>
      <td class="num">${fmtPrice(c.price)}</td>
      <td><b>${p.name}</b><small>${{ up: "위로 돌파 예상", down: "아래로 이탈 예상", both: "방향 미정" }[p.bias]}</small></td>
      <td>${PATTERN_UNIT_NAMES[c.unit]}</td>
      <td>${brk}</td>
      <td class="num">${price("invalid")}</td>
      <td class="num">${price("target")}</td>
    </tr>`;
  }).join("");
  return `<table class="reco-table">
    <thead><tr><th>후보</th><th>현재가</th><th>패턴</th><th>봉</th><th>돌파 여부</th><th>무효 가격</th><th>목표가</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <p class="dim">모두 '후보'이며 매수/매도 신호가 아닙니다. 방향 미정 패턴은 ↑위·↓아래 두 경우를 함께 적었습니다.
      줄을 누르면 그 봉 차트로 이동해 패턴이 켜집니다.</p>`;
}

// 상승 다이버전스 결과 표: 두 저점의 가격과 RSI, 확정 여부, 무효 가격
function divTable(results) {
  const rows = results.map((c) => {
    const d = c.div;
    return `<tr data-market="${c.market}" data-unit="${c.unit}" data-tool="div">
      <td><b>${esc(c.name)}</b><small>${c.market.slice(4)}</small></td>
      <td class="num">${fmtPrice(c.price)}<small>뒤 저점에서 ${fmtPct(c.price / d.b.p - 1)}</small></td>
      <td style="white-space:nowrap">${PATTERN_UNIT_NAMES[c.unit]}</td>
      <td class="num">${fmtPrice(d.a.p)} → ${fmtPrice(d.b.p)}<small>${fmtPct(d.b.p / d.a.p - 1)} · ${d.gap}봉 간격</small></td>
      <td class="num">${d.a.rsi.v.toFixed(1)} → ${d.b.rsi.v.toFixed(1)}<small>+${(d.b.rsi.v - d.a.rsi.v).toFixed(1)}</small></td>
      <td>${d.ago}봉 전<small>${d.confirmed ? "확정" : "미확정 (바뀔 수 있음)"}</small></td>
      <td class="num"><b>${fmtPrice(d.invalid)}</b>${c.price < d.invalid ? `<small class="broken">현재가가 이미 아래 (진행 중인 봉)</small>` : ""}</td>
    </tr>`;
  }).join("");
  return `<table class="reco-table">
    <thead><tr><th>후보</th><th>현재가</th><th>봉</th><th>가격 저점</th><th>RSI 저점</th><th>뒤 저점</th><th>무효 가격</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <p class="dim">모두 '후보'이며 매수 신호가 아닙니다. 강한 하락장에서는 다이버전스가 나온 뒤에도 더 내려가는 일이 흔합니다.
      <b>과거 검증 (2026-12-17, 코인 30개): 아무 때나 산 것보다 뚜렷이 낫지 않았습니다.</b> 자세한 값은 [검증]에서.
      무효 가격 = 뒤 저점 (그 아래로 마감하면 무효). 줄을 누르면 그 봉 차트로 이동해 두 저점이 표시됩니다.</p>`;
}

// 국내 수급 결과 표. 줄을 누르면 최근 날짜별 수급을 펼쳐 본다 (차트는 없음).
const krNum = (n) => (n == null ? "-" : `${n > 0 ? "+" : ""}${n.toLocaleString("ko-KR")}`);
const krPct = (r) => (r == null ? "-" : `${(r * 100).toFixed(1)}%`);
const krEok = (won) => `${won > 0 ? "+" : ""}${(won / 1e8).toLocaleString("ko-KR", { maximumFractionDigits: 0 })}억`;
const krDate = (d) => `${Number(d.slice(4, 6))}/${Number(d.slice(6, 8))}`;

// 주도 섹터 후보: 조회한 종목을 업종별로 묶어 5일 외국인+기관 순매수 금액이 큰 순서 (상위 5개)
function sectorTable(r) {
  if (r.sectorError) return `<p class="dim">업종 정보를 받지 못했습니다: ${esc(r.sectorError)}</p>`;
  const list = (r.sectors ?? []).filter((s) => s.amt5 > 0).slice(0, 5);
  if (!list.length) return `<h4 class="kr-h">주도 섹터 후보</h4><p class="dim">외국인+기관 5일 순매수가 플러스인 업종이 없습니다.</p>`;
  const rows = list.map((s, i) => `<tr class="nohover">
      <td class="rank">${i + 1}</td>
      <td><b>${esc(s.name)}</b><small>${esc(s.top.join(", "))}</small></td>
      <td class="num"><b>${krEok(s.amt5)}</b><small>최근 하루 ${krEok(s.amt1)}</small></td>
      <td class="num">${s.both} / ${s.n}<small>조회 종목 중</small></td>
      <td class="num">${s.changeRate == null ? "-" : `<span class="${s.changeRate > 0 ? "up" : s.changeRate < 0 ? "down" : ""}">${fmtPct(s.changeRate)}</span>`}
        <small>${s.riseRatio == null ? "" : `상승 ${(s.riseRatio * 100).toFixed(0)}% (${s.total}종목)`}</small></td>
    </tr>`).join("");
  return `<h4 class="kr-h">주도 섹터 후보</h4>
    <table class="reco-table sector-table">
    <thead><tr><th></th><th>업종 / 주요 종목</th><th>외+기 순매수 (5일)</th><th>함께 산 종목</th><th>업종 등락률 (오늘)</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <p class="dim">조회한 시가총액 상위 종목만 합산합니다 (업종 전체가 아님). 금액은 순매수 수량 × 종가로 낸 대략값.
      업종 등락률과 상승 비율은 업종 전체 종목 기준 (네이버).</p>
    <h4 class="kr-h">외국인·기관 동시 순매수 후보</h4>`;
}

function krTable(results) {
  const rows = results.map((c, i) => {
    const main = `<tr data-kr="${c.code}">
      <td class="rank">${i + 1}</td>
      <td><b>${esc(c.name)}</b> <button class="kr-go" data-go="${c.code}" title="이 종목 차트 열기">차트</button>
        <small>${c.code} · ${c.market === "KOSPI" ? "코스피" : "코스닥"} · ${esc(c.sector ?? "")}</small></td>
      <td class="num">${c.price?.toLocaleString("ko-KR") ?? "-"}<small class="${c.changeRate > 0 ? "up" : c.changeRate < 0 ? "down" : ""}">${fmtPct(c.changeRate)}</small></td>
      <td class="num score">${c.days}일</td>
      <td class="num">${krPct(c.fr)}<small>${krNum(c.rows[0].foreign)}주</small></td>
      <td class="num">${krPct(c.or)}<small>${krNum(c.rows[0].organ)}주</small></td>
      <td class="num">${krEok(c.amount)}<small>${c.days > 1 ? `${c.days}일 합계 ${krPct(c.spanRatio)}` : ""}</small></td>
      <td>${krDate(c.date)}<small class="${c.state === "잠정" ? "broken" : ""}">${c.state}</small></td>
    </tr>`;
    if (reco.krOpen !== c.code) return main;
    const detail = c.rows.slice(0, 10).map((d) => `<tr>
        <td>${krDate(d.date)}</td><td class="num">${d.close?.toLocaleString("ko-KR") ?? "-"}</td>
        <td class="num ${d.foreign > 0 ? "up" : "down"}">${krNum(d.foreign)}</td>
        <td class="num ${d.organ > 0 ? "up" : "down"}">${krNum(d.organ)}</td>
        <td class="num">${krNum(d.individual)}</td>
        <td class="num">${d.volume ? krPct((d.foreign + d.organ) / d.volume) : "-"}</td></tr>`).join("");
    return main + `<tr class="kr-detail"><td></td><td colspan="7">
      <table class="reco-table"><thead><tr><th>날짜</th><th>종가</th><th>외국인(주)</th><th>기관(주)</th><th>개인(주)</th>
        <th>외+기 / 거래량</th></tr></thead><tbody>${detail}</tbody></table></td></tr>`;
  }).join("");
  return `<table class="reco-table">
    <thead><tr><th></th><th>후보</th><th>현재가</th><th>함께 산 날</th><th>외국인 비율</th><th>기관 비율</th>
      <th>외+기 금액</th><th>기준</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <p class="dim">비율 = 그날 순매수 수량 ÷ 그날 거래량. 금액은 순매수 수량 × 종가로 낸 대략값.
      모두 '후보'이며 매수/매도 신호가 아닙니다. 줄을 누르면 최근 10일 수급을 펼치고, [차트]를 누르면 그 종목 차트로 갑니다.</p>`;
}

// 관심 점검 표. 줄을 누르면 그 종목 차트로 (코인 1시간봉, 주식 일봉)
function watchTable(results) {
  if (!results.length) return `<p class="none">점검 결과 없음</p>`;
  const unitCell = ([name, u]) => (!u ? `<td class="dim">${name} 봉 부족</td>`
    : `<td><b class="${u.ok ? "up" : "dim"}">${u.ok ? "✓" : "✗"} ${name}</b>
        <small>${u.above ? "MA 위" : "MA 아래"} ${fmtPct(u.gap)} · MA ${u.up ? "상승" : "하락"} · VWMA ${u.overVw ? "위" : "아래"}</small></td>`);
  const rows = results.map((c) => {
    const rsiTag = c.rsi == null ? "-" : c.rsi >= 70 ? `<b class="up">${c.rsi.toFixed(0)} 과열</b>`
      : c.rsi <= 30 ? `<b class="down">${c.rsi.toFixed(0)} 과매도</b>` : c.rsi.toFixed(0);
    const sig = c.sig ? `<span style="color:${c.sig.side === "buy" ? "#0e7c86" : "#b07800"}">${c.sig.side === "buy" ? "▲" : "▼"} ${esc(c.sig.name)}</span>
        <small>${c.sig.ago}봉 전 · 그때 ${fmtPrice(c.sig.price)} → ${fmtPct(c.price / c.sig.price - 1)}</small>` : `<span class="dim">없음</span>`;
    const b = c.brk;
    const brk = b?.dir ? `<span class="${b.dir === "up" ? "up" : "down"}">${b.dir === "up" ? "▲ 돌파" : "▼ 이탈"}</span>
        <small>${b.ago}봉 전 · ${b.score >= 3 ? "강" : b.score === 2 ? "중" : "약"} ${b.score}/4</small>`
      : `<span class="dim">없음</span>${b?.toHi != null ? `<small>고가까지 ${fmtPct(b.toHi)}</small>` : ""}`;
    return `<tr data-market="${c.market}" data-unit="${c.unit}"${c.stock ? ` data-kr-name="${esc(c.name)}"` : ""}>
      <td><b>${esc(c.name)}</b><small>${c.stock ? c.market.slice(4) + " · 주식" : c.market.slice(4)}</small>
        ${(() => { const memo = Alarm.getMemo(c.market).split("\n")[0].trim(); return memo ? `<small class="memo">✎ ${esc(memo.slice(0, 30))}${memo.length > 30 ? "…" : ""}</small>` : ""; })()}</td>
      <td class="num">${c.price == null ? "-" : fmtPrice(c.price)}</td>
      <td class="score">${c.status}</td>
      ${c.units.map(unitCell).join("")}
      <td class="num">${rsiTag}</td>
      <td>${sig}</td>
      <td>${brk}</td></tr>`;
  }).join("");
  return `<table class="reco-table watch-table">
    <thead><tr><th>종목</th><th>현재가</th><th>상태</th><th colspan="2">추세 정렬 (코인 1시간·4시간 / 주식 일·주)</th>
      <th>RSI</th><th>최근 매수/매도 후보</th><th>20봉 돌파</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <p class="dim">코인은 1시간봉, 주식은 일봉 기준으로 RSI·후보·돌파를 봅니다. 모두 참고용 '후보'이며 매수/매도 권유가 아닙니다.
      줄을 누르면 그 종목 차트로 이동합니다.</p>`;
}

// ---------- 성과 기록 ----------
const MODE_NAME = { rising: "상승 정렬", oversold: "과매도 반등",
  "sig:trend": "▲ 추세 진입", "sig:oversold": "▲ 과매도 반등", "sig:combo": "★ 돌파 정렬", "sig:trendOut": "▼ 추세 이탈", "sig:overheat": "▼ 과열 꺾임" };
const recGroup = (r) => (r.mode === "sig" ? `sig:${r.kind}` : r.mode);
const pctCell = (v) => (v == null ? "-" : `<span class="${v > 0 ? "up" : v < 0 ? "down" : ""}">${fmtPct(v)}</span>`);
const fmtDateTime = (ms) => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${d.toTimeString().slice(0, 5)}`;
};

function renderPerf() {
  $("reco-desc").textContent = "추천될 때마다, 그리고 차트에서 매수/매도 후보를 켰을 때 그 후보를 저장하고, "
    + "4시간·24시간 뒤 결과를 같은 구간 비트코인과 비교합니다. 결과는 앱이 열려 있을 때 채워집니다 (5분마다 확인).";
  $("reco-btc").innerHTML = "";
  const list = Perf.load();
  if (!list.length) {
    $("reco-result").innerHTML = `<p class="none">기록 없음</p><p class="dim">추천 검색에서 후보가 나오면 자동으로 저장됩니다.</p>`;
    return;
  }

  const sum = Perf.summary(list);
  const sumRow = (mode) => {
    const s = sum[mode];
    const cells = (k) => {
      const x = s[k];
      return `<td class="num">${x.n}</td><td class="num">${pctCell(x.avgRet)}</td>
        <td class="num">${x.winRate == null ? "-" : `${(x.winRate * 100).toFixed(0)}%`}</td>
        <td class="num">${pctCell(x.avgVsBtc)}</td>
        <td class="num">${pctCell(x.avgMaxUp)} / ${pctCell(x.avgMaxDown)}</td>`;
    };
    return `<tr class="nohover"><td><b>${MODE_NAME[mode]}</b><small>기록 ${s.count}개${s.sign < 0 ? " · 내리면 +" : ""}</small></td>${cells("r4")}${cells("r24")}</tr>`;
  };
  const sigRows = Perf.GROUPS.filter((g) => g.key.startsWith("sig:") && sum[g.key].count).map((g) => sumRow(g.key)).join("");
  const summaryTable = `<table class="reco-table perf-sum">
    <thead><tr><th rowspan="2"></th><th colspan="5">4시간 뒤</th><th colspan="5">24시간 뒤</th></tr>
    <tr>${"<th>결과</th><th>평균 수익</th><th>맞은 비율</th><th>BTC 대비</th><th>평균 최대↑/↓</th>".repeat(2)}</tr></thead>
    <tbody><tr class="nohover sub"><td colspan="11">추천</td></tr>${sumRow("rising")}${sumRow("oversold")}
      ${sigRows ? `<tr class="nohover sub"><td colspan="11">매수/매도 후보 (차트 타점)</td></tr>${sigRows}` : ""}</tbody></table>`;

  const now = Date.now();
  const res = (rec, k, hours) => {
    const x = rec[k];
    if (!x) {
      const at = rec.t + hours * 3600 * 1000;
      return `<td class="num dim" colspan="2">${now < at ? `${fmtDateTime(at)} 이후` : "계산 대기"}</td>`;
    }
    return `<td class="num">${pctCell(x.ret)}<small>BTC ${pctCell(x.btc)}</small></td>
      <td class="num">${pctCell(x.maxUp)}<small>${pctCell(x.maxDown)}</small></td>`;
  };
  const rows = list.slice().reverse().slice(0, 300).map((r) => `<tr data-market="${r.market}" data-mode="${r.mode}"${r.unit ? ` data-unit="${r.unit}"` : ""}>
      <td class="num">${fmtDateTime(r.t)}</td>
      <td>${MODE_NAME[recGroup(r)]}${r.unit ? `<small>${UNIT_NAMES[r.unit]}봉</small>` : ""}</td>
      <td><b>${esc(r.name)}</b><small>${r.market.slice(4)}</small></td>
      <td class="num">${r.mode === "rising" ? r.score : "-"}</td>
      <td class="num">${fmtPrice(r.price)}</td>
      ${res(r, "r4", 4)}${res(r, "r24", 24)}
    </tr>`).join("");

  $("reco-result").innerHTML = summaryTable + `<p class="dim">BTC 대비 = 후보 수익률 - 같은 구간 비트코인 수익률 (평균).
      매도 후보(▼)는 '내려가면 맞음'이라 평균 수익·맞은 비율·BTC 대비의 부호를 뒤집어 셉니다 (아래 목록의 수익률은 가격 그대로).</p>
    <table class="reco-table perf-list">
    <thead><tr><th>추천 시각</th><th>모드</th><th>후보</th><th>점수</th><th>추천가</th>
      <th>4시간 수익</th><th>최대↑ / ↓</th><th>24시간 수익</th><th>최대↑ / ↓</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <p class="dim">최근 300개까지 표시. 기록은 이 기기에만 저장됩니다.</p>`;
}

async function updatePerf() {
  const changed = await Perf.update();
  if (changed && reco.view === "reco" && reco.mode === "perf") renderReco();
}
updatePerf();
setInterval(updatePerf, 5 * 60 * 1000);

function renderForm() {
  $("reco-form").innerHTML = RECO_FIELDS
    .filter(([, , , m]) => m === "both" || m.split(",").includes(reco.mode))
    .map(([k, label, unit]) => `<label><span>${label}</span>
      <input type="number" step="any" name="${k}" value="${reco.cfg[k]}"> <small>${unit}</small></label>`)
    .join("") + `<button type="button" id="reco-reset">초기값으로</button>`;
}

// ---------- 조작 ----------
function goMode(m) {
  if (!m || m === reco.mode) return;
  reco.running = null; // 모드를 바꾸면 진행 중 검색은 멈춘다
  $("reco-progress").textContent = "";
  reco.mode = m;
  store.set("recoMode", m);
  renderReco();
}
$("reco-modes").addEventListener("click", (e) => goMode(e.target.closest("button")?.dataset.mode));

// 외국인 수급: 보는 범위의 외국인 선물(네이버 하루씩)을 받아 기기에 저장한 뒤 다시 그린다. 다시 누르면 멈춤
let ffFutRun = null;
async function loadFfFut() {
  if (ffFutRun) { ffFutRun.stop = true; return; }
  const r = reco.last.forflow; if (!r) return;
  const tok = ffFutRun = { stop: false };
  const dates = r.data.KOSPI.map((x) => x.date);
  try {
    await Api.fillFutFlow(dates, (i, n, d) => { const m = $("ff-fut-msg"); if (m) m.textContent = `${i} / ${n} (${d}) · 다시 누르면 멈춤`; },
      () => tok.stop || reco.mode !== "forflow");
  } catch (e) { const m = $("ff-fut-msg"); if (m) m.textContent = `실패: ${e.message}`; }
  ffFutRun = null;
  if (reco.mode === "forflow") renderReco();
}

// 장중 수급: 화면을 보고 있는 동안 1분마다 서버 기록을 다시 받는다 (서버는 5분마다 기록, 평일 08:55~15:45).
// 지난 날짜를 골라 보고 있으면 건드리지 않는다. 처음 들어왔는데 결과가 없으면 바로 한 번 받는다.
async function refreshIntraday() {
  if (reco.view !== "reco" || reco.mode !== "intraday" || reco.running || document.hidden) return;
  const today = Api.kstNow().toISOString().slice(0, 10).replace(/-/g, "");
  if (reco.intraDate && reco.intraDate !== today) return;
  const last = reco.last.intraday;
  const d = Api.kstNow(), wd = d.getUTCDay(), m = d.getUTCHours() * 60 + d.getUTCMinutes();
  const recording = wd >= 1 && wd <= 5 && m >= 8 * 60 + 55 && m <= 15 * 60 + 50;
  if (last && !recording) return;
  try {
    const r = await Intraday.run(reco.intraDate, () => {});
    if (reco.mode !== "intraday" || reco.running) return;
    reco.last.intraday = r;
    renderReco();
  } catch { /* 서버가 꺼져 있으면 다음에 다시 */ }
}
setInterval(refreshIntraday, 60 * 1000);

$("reco-form").addEventListener("change", (e) => {
  const k = e.target.name;
  const v = Number(e.target.value);
  if (!k || !Number.isFinite(v)) return;
  reco.cfg[k] = v;
  store.set("recoCfg", reco.cfg);
  if (reco.mode === "bt") { Backtest.recalc(reco.cfg); Backtest.render(reco.cfg); } // 받은 봉으로 바로 다시 계산
});

$("reco-form").addEventListener("click", (e) => {
  if (e.target.id !== "reco-reset") return;
  reco.cfg = { ...RECO_DEFAULTS };
  store.set("recoCfg", {});
  renderForm();
  if (reco.mode === "bt") { Backtest.recalc(reco.cfg); Backtest.render(reco.cfg); }
});

// 한 모드 검색 ('검색 시작'과 '한 번에 검색' 공용). 결과 객체 또는 null
// 종목 분석 대상: 고른 종목 → 지금 차트의 주식 → 마지막 결과 → 주식 즐겨찾기 첫 번째 → 삼성전자
function coTarget() {
  return reco.co.cur ?? (isStock() ? state.market : null) ?? reco.last.company?.market
    ?? [...state.favs].find((m) => isStock(m)) ?? "KRX-005930";
}
// 위쪽 칩: 주식 즐겨찾기 + 지금 대상
function coCands(r) {
  const ms = [...new Set([...[...state.favs].filter((m) => isStock(m)), coTarget(), ...(r ? [r.market] : [])])];
  return ms.map((m) => ({ market: m, name: m === r?.market ? r.name : marketName(m) }));
}
function coOpen(market, name, kr) {
  if (name) { state.stockInfo.set(market, { market, korean_name: name, kr }); store.set("stockInfo", Object.fromEntries(state.stockInfo)); }
  reco.co.cur = market;
  reco.co.results = [];
  if (reco.mode !== "company") goMode("company");
  if (reco.running) reco.running = null;
  $("reco-run").click();
}

const NO_COIN_LIST = ["today", "company", "krflow", "strise", "theme", "watch", "brief", "mkmap", "intraday", "forflow"];
function cannotRun(mode) {
  if (!NO_COIN_LIST.includes(mode) && !state.markets.length) return "코인 목록을 아직 못 받았습니다";
  if (mode === "watch" && !state.favs.size) return "즐겨찾기(★)한 코인·주식이 없습니다. 왼쪽 목록에서 ★를 눌러 추가하세요";
  return "";
}
async function runMode(mode, progress, cancelled, onNote) {
  return mode === "company"
    ? await Company.run(coTarget(), marketName(coTarget()), progress)
    : mode === "today"
    ? await Today.run(progress, cancelled)
    : mode === "forflow"
    ? await ForFlow.run(progress)
    : mode === "intraday"
    ? await Intraday.run(reco.intraDate, progress)
    : mode === "mkmap"
    ? await MarketMap.run(progress, cancelled)
    : mode === "brief"
    ? await Brief.run(progress, cancelled)
    : mode === "watch"
    ? await Watch.run([...state.favs], (m) => marketInfo(m)?.korean_name ?? m, progress, cancelled)
    : mode === "theme"
    ? await Themes.run({ ...reco.cfg }, progress, cancelled)
    : mode === "strise"
    ? await Scan.runStock({ ...reco.cfg }, progress, cancelled)
    : mode === "bt"
    ? await Backtest.run({ ...reco.cfg }, state.markets, progress, cancelled)
    : mode === "krflow"
    ? await KrFlow.run({ ...reco.cfg }, progress, cancelled, onNote)
    : await Scan.run(mode, { ...reco.cfg, swingN: state.swingN }, state.markets, progress, cancelled);
}
// 결과를 남기고(기기 저장·성과 기록) 덧붙일 글을 돌려준다
function keepResult(mode, result) {
  let note = "";
  reco.last[mode] = result;
  if (SAVE_MODES.includes(mode) && !saveResult(mode, result)) note += " · 결과 저장 실패 (저장 공간 부족)";
  if (mode === "rising" || mode === "oversold") { // 성과 기록은 상승 정렬·과매도 반등 추천만 (9단계)
    const added = Perf.add(result, reco.cfg); // 4시간 안 같은 추천은 건너뜀
    note += ` · 성과 기록 ${added}개 저장`;
  }
  return note;
}

$("reco-run").addEventListener("click", async () => {
  if (reco.running) { reco.running = null; $("reco-progress").textContent = "중지됨"; renderReco(); return; }
  const mode = reco.mode;
  const why = cannotRun(mode);
  if (why) { $("reco-progress").textContent = why; return; }
  const bs = reco.batch?.st[mode]?.s;
  if (bs === "run" || bs === "wait") { $("reco-progress").textContent = "'한 번에 검색'에서 이 검색이 진행 중입니다"; return; }

  const token = {};
  reco.running = token;
  renderReco();
  try {
    const progress = (done, total, m) => {
      if (reco.running !== token) return;
      $("reco-progress").textContent = m ? `${done + 1} / ${total} 조회 중 · ${m.korean_name ?? m.name}` : `${total}개 조회 완료`;
    };
    const cancelled = () => reco.running !== token;
    const result = await runMode(mode, progress, cancelled,
      (note) => { if (reco.running === token) $("reco-progress").textContent = note; });
    if (result) $("reco-progress").textContent += keepResult(mode, result);
  } catch (e) {
    $("reco-progress").textContent = `검색 실패: ${e.message}`;
  } finally {
    if (reco.running === token) reco.running = null;
    renderReco();
  }
});

// ---------- 한 번에 검색 ----------
// 고른 검색을 차례로 돌려 결과를 모드별로 남긴다. 주식·브리핑(네이버·야후)과 코인(업비트)은 요청 제한이 따로라 두 줄로 동시에 돌린다.
// 시장 지도는 국내 수급 결과(5일 등락·수급 색)를 쓰므로 국내 수급 뒤에 둔다. 검증은 오래 걸려 넣지 않는다.
const BATCH_ALL = [
  { mode: "brief", lane: "kr" }, { mode: "krflow", lane: "kr" }, { mode: "strise", lane: "kr" },
  { mode: "theme", lane: "kr" }, { mode: "mkmap", lane: "kr" }, { mode: "today", lane: "kr" },
  { mode: "watch", lane: "coin" }, { mode: "rising", lane: "coin" }, { mode: "oversold", lane: "coin" }, { mode: "pattern", lane: "coin" },
  { mode: "div", lane: "coin" },
];
let batchSel = new Set(store.get("batchModes", BATCH_ALL.map((b) => b.mode)));
reco.batch = null; // { token, st: { 모드: { s: wait|run|done|fail|skip, note } }, at }
const modeName = (m) => document.querySelector(`#reco-modes button[data-mode="${m}"]`)?.textContent.trim() ?? m;

function renderBatch() {
  const b = reco.batch, running = b && b.token === reco.batchToken;
  $("batch-run").textContent = running ? "■ 한 번에 검색 중지" : "⚡ 한 번에 검색";
  $("batch-run").classList.toggle("running", !!running);
  for (const btn of document.querySelectorAll("#reco-modes button[data-mode]")) {
    const s = b?.st[btn.dataset.mode];
    if (s) { btn.dataset.bs = s.s; btn.title = s.note ?? ""; } else { delete btn.dataset.bs; btn.title = ""; }
  }
  $("batch-list").innerHTML = BATCH_ALL.map((x) => `<label><input type="checkbox" data-batch="${x.mode}"
    ${batchSel.has(x.mode) ? "checked" : ""}> ${modeName(x.mode)}</label>`).join("");
  if (!b) { $("batch-note").textContent = `${batchSel.size}개 검색 · 주식과 코인을 동시에`; return; }
  const v = Object.values(b.st), done = v.filter((x) => x.s === "done").length;
  const fail = v.filter((x) => x.s === "fail" || x.s === "skip").length;
  const runs = Object.entries(b.st).filter(([, x]) => x.s === "run").map(([m, x]) => `${modeName(m)} ${x.note ?? ""}`);
  $("batch-note").textContent = running
    ? `${done} / ${v.length} 완료${runs.length ? ` · ${runs.join(" · ")}` : ""}`
    : `${b.stopped ? "중지됨" : "끝"} ${b.end.toLocaleTimeString("ko-KR")} · ${done}개 완료${fail ? ` · ${fail}개 못 함 (메뉴 ✗에 마우스)` : ""}`
      + ` · ${Math.round((b.end - b.at) / 1000)}초`;
}

async function runBatch() {
  if (reco.batch && reco.batch.token === reco.batchToken) { // 진행 중이면 중지
    reco.batchToken = null;
    reco.batch.stopped = true;
    reco.batch.end = new Date();
    for (const x of Object.values(reco.batch.st)) if (x.s === "wait" || x.s === "run") { x.s = "skip"; x.note = "중지됨"; }
    renderBatch();
    return;
  }
  const list = BATCH_ALL.filter((x) => batchSel.has(x.mode));
  if (!list.length) { $("batch-note").textContent = "고른 검색이 없습니다 ('고르기')"; return; }
  const token = {};
  reco.batchToken = token;
  reco.batch = { token, at: new Date(), st: Object.fromEntries(list.map((x) => [x.mode, { s: "wait" }])) };
  if (reco.running && batchSel.has(reco.mode)) reco.running = null; // 같은 검색을 따로 돌리던 중이면 멈춤
  const alive = () => reco.batchToken === token;
  const show = (mode) => {
    renderBatch();
    if (reco.view === "reco" && reco.mode === "today" && mode !== "today" && !reco.running) renderReco(); // 오늘 화면은 다른 결과도 모음
    if (reco.view === "reco" && reco.mode === mode && !reco.running) {
      const s = reco.batch.st[mode];
      renderReco();
      $("reco-progress").textContent = s.s === "run" ? `한 번에 검색: ${s.note ?? "진행 중"}` : s.note ?? "";
    }
  };
  renderBatch();
  const lane = async (name) => {
    for (const { mode } of list.filter((x) => x.lane === name)) {
      if (!alive()) return;
      const st = reco.batch.st[mode];
      const why = cannotRun(mode);
      if (why) { st.s = "skip"; st.note = why; show(mode); continue; }
      st.s = "run"; st.note = "시작"; show(mode);
      try {
        const progress = (done, total, m) => {
          if (!alive()) return;
          st.note = m ? `${done + 1}/${total}` : `${total}개 완료`;
          show(mode);
        };
        const result = await runMode(mode, progress, () => !alive(), (note) => { if (alive()) { st.note = note; show(mode); } });
        if (!alive()) return;
        if (result) { st.s = "done"; st.note = `기준 ${new Date().toLocaleTimeString("ko-KR")}${keepResult(mode, result)}`; }
        else { st.s = "fail"; st.note = "결과 없음"; }
      } catch (e) {
        st.s = "fail"; st.note = `실패: ${e.message}`;
      }
      show(mode);
    }
  };
  await Promise.all([lane("kr"), lane("coin")]);
  if (!alive()) return;
  reco.batchToken = null;
  reco.batch.end = new Date();
  renderBatch();
}

$("batch-run").addEventListener("click", runBatch);
$("batch-list").addEventListener("change", (e) => {
  const m = e.target.dataset?.batch;
  if (!m) return;
  e.target.checked ? batchSel.add(m) : batchSel.delete(m);
  store.set("batchModes", [...batchSel]);
  if (!reco.batch) renderBatch();
});
renderBatch();

// 종목 분석: 검색창에서 Enter → 네이버 종목 검색 결과를 칩으로
$("reco-result").addEventListener("keydown", async (e) => {
  if (e.target.id !== "co-q" || e.key !== "Enter") return;
  const q = e.target.value.trim();
  if (!q) return;
  try { reco.co.results = (await Api.searchKr(q)).slice(0, 8); } catch { reco.co.results = []; }
  renderReco();
  $("co-q")?.focus();
});
// 차트 오른쪽 '실적' 칸의 [종목 분석 →]: 지금 종목으로 종목 분석 화면
$("fin-more")?.addEventListener("click", () => { setView("reco"); coOpen(state.market); });

// 후보를 누르면 그 코인 차트로 이동 (상승 정렬은 1시간봉, 과매도 반등은 4시간봉으로)
$("reco-result").addEventListener("click", (e) => {
  const tm = e.target.closest("[data-tmode]"); // 오늘: 후보 카드 → 그 검색 화면
  if (tm) { goMode(tm.dataset.tmode); return; }
  // 종목 분석: 종목 고르기 / 주가 기간 / 차트로
  const co = e.target.closest("[data-co]");
  if (co) { coOpen(co.dataset.co, co.dataset.coName, co.dataset.coKr); return; }
  const cr = e.target.closest("[data-co-range]");
  if (cr) { reco.co.range = cr.dataset.coRange; store.set("coRange", reco.co.range); renderReco(); return; }
  const cc = e.target.closest("[data-co-chart]");
  if (cc) {
    const market = cc.dataset.coChart;
    if (!isStock()) state.unit = stockUnit();
    state.market = market; state.asset = "stock";
    store.set("asset", "stock"); store.set("market", market);
    rememberStock(market); setView("chart"); loadStocks(true); renderList(); loadChart();
    return;
  }
  // 외국인 수급: 시장·범위·묶음 바꾸기 (받은 자료로 다시 그림), 선물 받기
  const ffb = e.target.closest("[data-ff-mkt],[data-ff-range],[data-ff-unit]");
  if (ffb) {
    for (const [k, a] of [["mkt", "ffMkt"], ["range", "ffRange"], ["unit", "ffUnit"]]) {
      const v = ffb.dataset[`ff${k[0].toUpperCase()}${k.slice(1)}`];
      if (v) { reco.ff[k] = v; store.set(a, v); }
    }
    renderReco(); return;
  }
  if (e.target.closest("#ff-fut")) { loadFfFut(); return; }
  // 장중 수급: 날짜 고르기 → 그날 기록 불러오기
  const idt = e.target.closest("[data-intra-date]");
  if (idt) { reco.intraDate = idt.dataset.intraDate; $("reco-run").click(); return; }
  // 시장 지도: 색 기준 바꾸기 / 업종 크게 보기 / 전체로 / 폰 목록 펼치기 / 종목 차트로
  const mm = e.target.closest("[data-map-mode]");
  if (mm) { reco.mapOpts.mode = mm.dataset.mapMode; store.set("mapMode", reco.mapOpts.mode); renderReco(); return; }
  const fo = e.target.closest("[data-focus]");
  if (fo) { reco.mapOpts.focus = Number(fo.dataset.focus); renderReco(); return; }
  if (e.target.closest("[data-map-back]")) { reco.mapOpts.focus = null; renderReco(); return; }
  const mg = e.target.closest("[data-map-go]");
  if (mg) {
    const market = `KRX-${mg.dataset.mapGo}`;
    state.stockInfo.set(market, { market, korean_name: mg.dataset.name, kr: mg.dataset.kr });
    if (!isStock()) state.unit = stockUnit();
    state.market = market;
    state.asset = "stock";
    store.set("asset", "stock");
    store.set("market", market);
    rememberStock(market);
    setView("chart");
    loadStocks(true);
    renderList();
    loadChart();
    return;
  }
  const mo = e.target.closest("[data-map-open]");
  if (mo) { const n = Number(mo.dataset.mapOpen); reco.mapOpts.open = reco.mapOpts.open === n ? null : n; renderReco(); return; }
  const go = e.target.closest("[data-go]"); // 국내 수급: 그 종목 차트로 (주식 목록으로 바꾸고 수급 글이 있는 지표 탭)
  if (go) {
    const c = reco.last.krflow?.results.find((x) => x.code === go.dataset.go);
    const market = `KRX-${go.dataset.go}`;
    if (c) state.stockInfo.set(market, { market, korean_name: c.name, kr: c.market });
    if (!isStock()) state.unit = stockUnit();
    state.market = market;
    state.asset = "stock";
    store.set("asset", "stock");
    store.set("market", market);
    rememberStock(market);
    setView("chart");
    setPanelTab("ind");
    loadStocks(true);
    renderList();
    loadChart();
    return;
  }
  const th = e.target.closest("tr[data-theme]"); // 테마: 펼치기/접기
  if (th) { reco.themeOpen = reco.themeOpen === th.dataset.theme ? null : th.dataset.theme; renderReco(); return; }
  const kr = e.target.closest("tr[data-kr]"); // 국내 수급: 펼치기/접기
  if (kr) { reco.krOpen = reco.krOpen === kr.dataset.kr ? null : kr.dataset.kr; renderReco(); return; }
  const tr = e.target.closest("tr[data-market]");
  if (!tr) return;
  const unit = tr.dataset.unit ?? ((tr.dataset.mode ?? reco.mode) === "rising" ? "1h" : "4h");
  state.market = tr.dataset.market;
  state.unit = unit;
  store.set("market", state.market);
  if (isStock()) { // 주식 후보: 목록도 주식으로
    if (tr.dataset.krName) state.stockInfo.set(state.market, { market: state.market, korean_name: tr.dataset.krName, kr: tr.dataset.krMarket });
    rememberStock(state.market);
    state.asset = "stock";
    store.set("asset", "stock");
    store.set("unitStock", unit);
    loadStocks(true);
  } else {
    state.asset = "coin";
    store.set("asset", "coin");
    store.set("unit", unit);
  }
  setView("chart");
  if (tr.dataset.tool) Tools.setTool(tr.dataset.tool); // 차트 패턴 후보는 패턴 도구를 켠 채로 연다
  renderList();
  loadChart();
});
