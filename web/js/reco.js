// 8단계: 추천 탭 화면. 검색 판정은 scan.js, 지표 계산은 indicators.js.
// 앱이 열려 있을 때만, '검색 시작'을 눌렀을 때만 조회한다.

const RECO_FIELDS = [
  // [키, 이름, 단위, 적용 모드]
  ["minValueEok", "24시간 거래대금 하한", "억 원", "both"],
  ["rsiMax", "15분·1시간 RSI 이 값 이상 제외", "", "rising"],
  ["maxGapPct", "1시간 MA50 이격 이 % 초과 제외", "%", "rising"],
  ["volBoost", "가점: 1시간 거래량 20봉 평균의", "배 이상", "rising"],
  ["breakoutBars", "가점: 1시간 종가가 앞선 N봉 최고가 돌파", "봉", "rising"],
  ["zoneRoomPct", "가점: 위 매물대까지 여유", "% 이상", "rising"],
  ["osLow", "4시간 RSI 하한", "", "oversold"],
  ["osHigh", "4시간 RSI 상한", "", "oversold"],
];

const MODE_DESC = {
  rising: "마감된 15분·1시간·4시간봉이 모두 종가 > MA50, MA50 상승 중, 종가 > VWMA100인 코인. "
    + "거래대금이 적거나, RSI 과열이거나, MA50에서 너무 벌어진 코인은 뺍니다. 점수 = 가점 개수.",
  oversold: "마감된 4시간봉 RSI가 정해진 구간(기본 25~30) 안에 있는 코인. RSI가 낮은 순서.",
};

const reco = {
  view: "chart",
  mode: store.get("recoMode", "rising"),
  cfg: { ...Scan.DEFAULTS, ...store.get("recoCfg", {}) },
  running: null, // 진행 중인 검색 표시 (객체가 바뀌면 이전 검색은 중단)
  last: {},      // 모드별 마지막 결과
};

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
const fmtTime = (d) => d.toLocaleTimeString("ko-KR");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function renderReco() {
  for (const b of document.querySelectorAll("#reco-modes button")) b.classList.toggle("on", b.dataset.mode === reco.mode);
  document.body.classList.toggle("reco-perf", reco.mode === "perf");
  if (reco.mode === "perf") { renderPerf(); return; }
  $("reco-desc").textContent = MODE_DESC[reco.mode];
  $("reco-run").textContent = reco.running ? "검색 중지" : "검색 시작";
  renderForm();

  const r = reco.last[reco.mode];
  if (!r) {
    $("reco-btc").innerHTML = "";
    $("reco-result").innerHTML = reco.running ? "" : `<p class="dim">'검색 시작'을 누르면 조회합니다.</p>`;
    return;
  }

  $("reco-btc").innerHTML = `<div class="btc ${r.btc.warn ? "warn" : ""}">
    비트코인 4시간 추세: <b>${r.btc.label}</b>${r.btc.warn ? " — 하락 추세에서는 후보도 함께 밀리기 쉽습니다" : ""}</div>`;

  const ex = Object.entries(r.excluded).map(([k, v]) => `${k} ${v}`).join(" · ");
  const head = `<p class="dim">기준 ${fmtTime(r.finishedAt)} (시작 ${fmtTime(r.startedAt)}) · 조회 ${r.checked}개
    ${ex ? ` · 제외: ${ex}` : ""}</p>`;

  if (!r.results.length) {
    $("reco-result").innerHTML = head + `<p class="none">후보 없음</p>
      <p class="dim">조건에 맞는 코인이 없습니다. 정상적인 결과입니다.</p>`;
    return;
  }

  const rows = r.results.map((c, i) => `<tr data-market="${c.market}">
      <td class="rank">${i + 1}</td>
      <td><b>${esc(c.name)}</b><small>${c.market.slice(4)}</small></td>
      <td class="num">${fmtPrice(c.price)}</td>
      <td class="num score">${r.mode === "rising" ? c.score : c.reasons[0].split(" ").at(-1)}</td>
      <td>${c.reasons.map((x) => `<div>${esc(x)}</div>`).join("")}
          ${c.bonus.map((x) => `<span class="tag">${esc(x)}</span>`).join("")}</td>
      <td class="num"><b>${fmtPrice(c.invalidPrice)}</b><small>${esc(c.invalidText)}</small>
          ${c.price < c.invalidPrice ? `<small class="broken">현재가가 이미 아래 (진행 중인 봉)</small>` : ""}</td>
    </tr>`).join("");

  $("reco-result").innerHTML = head + `<table class="reco-table">
    <thead><tr><th></th><th>후보</th><th>현재가</th><th>${r.mode === "rising" ? "점수" : "RSI"}</th>
      <th>통과한 조건 / 가점</th><th>무효 가격</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <p class="dim">후보는 상승을 보장하지 않습니다. 줄을 누르면 차트로 이동합니다.</p>`;
}

// ---------- 성과 기록 ----------
const MODE_NAME = { rising: "상승 정렬", oversold: "과매도 반등" };
const pctCell = (v) => (v == null ? "-" : `<span class="${v > 0 ? "up" : v < 0 ? "down" : ""}">${fmtPct(v)}</span>`);
const fmtDateTime = (ms) => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${d.toTimeString().slice(0, 5)}`;
};

function renderPerf() {
  $("reco-desc").textContent = "추천될 때마다 저장하고, 4시간·24시간 뒤 결과를 같은 구간 비트코인과 비교합니다. "
    + "결과는 앱이 열려 있을 때 채워집니다 (5분마다 확인).";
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
    return `<tr><td><b>${MODE_NAME[mode]}</b><small>기록 ${s.count}개</small></td>${cells("r4")}${cells("r24")}</tr>`;
  };
  const summaryTable = `<table class="reco-table perf-sum">
    <thead><tr><th rowspan="2"></th><th colspan="5">4시간 뒤</th><th colspan="5">24시간 뒤</th></tr>
    <tr>${"<th>결과</th><th>평균 수익</th><th>플러스 비율</th><th>BTC 대비</th><th>평균 최대↑/↓</th>".repeat(2)}</tr></thead>
    <tbody>${sumRow("rising")}${sumRow("oversold")}</tbody></table>`;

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
  const rows = list.slice().reverse().slice(0, 300).map((r) => `<tr data-market="${r.market}" data-mode="${r.mode}">
      <td class="num">${fmtDateTime(r.t)}</td>
      <td>${MODE_NAME[r.mode]}</td>
      <td><b>${esc(r.name)}</b><small>${r.market.slice(4)}</small></td>
      <td class="num">${r.mode === "rising" ? r.score : "-"}</td>
      <td class="num">${fmtPrice(r.price)}</td>
      ${res(r, "r4", 4)}${res(r, "r24", 24)}
    </tr>`).join("");

  $("reco-result").innerHTML = summaryTable + `<p class="dim">BTC 대비 = 후보 수익률 - 같은 구간 비트코인 수익률 (평균)</p>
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
    .filter(([, , , m]) => m === "both" || m === reco.mode)
    .map(([k, label, unit]) => `<label><span>${label}</span>
      <input type="number" step="any" name="${k}" value="${reco.cfg[k]}"> <small>${unit}</small></label>`)
    .join("") + `<button type="button" id="reco-reset">초기값으로</button>`;
}

// ---------- 조작 ----------
$("reco-modes").addEventListener("click", (e) => {
  const m = e.target.closest("button")?.dataset.mode;
  if (!m || m === reco.mode) return;
  reco.running = null; // 모드를 바꾸면 진행 중 검색은 멈춘다
  $("reco-progress").textContent = "";
  reco.mode = m;
  store.set("recoMode", m);
  renderReco();
});

$("reco-form").addEventListener("change", (e) => {
  const k = e.target.name;
  const v = Number(e.target.value);
  if (!k || !Number.isFinite(v)) return;
  reco.cfg[k] = v;
  store.set("recoCfg", reco.cfg);
});

$("reco-form").addEventListener("click", (e) => {
  if (e.target.id !== "reco-reset") return;
  reco.cfg = { ...Scan.DEFAULTS };
  store.set("recoCfg", {});
  renderForm();
});

$("reco-run").addEventListener("click", async () => {
  if (reco.running) { reco.running = null; $("reco-progress").textContent = "중지됨"; renderReco(); return; }
  if (!state.markets.length) { $("reco-progress").textContent = "코인 목록을 아직 못 받았습니다"; return; }

  const token = {};
  reco.running = token;
  const mode = reco.mode;
  renderReco();
  try {
    const result = await Scan.run(mode, { ...reco.cfg }, state.markets,
      (done, total, m) => {
        if (reco.running !== token) return;
        $("reco-progress").textContent = m ? `${done + 1} / ${total} 조회 중 · ${m.korean_name}` : `${total}개 조회 완료`;
      },
      () => reco.running !== token);
    if (result) {
      reco.last[mode] = result;
      const added = Perf.add(result, reco.cfg); // 성과 기록에 저장 (4시간 안 같은 추천은 건너뜀)
      $("reco-progress").textContent += ` · 성과 기록 ${added}개 저장`;
    }
  } catch (e) {
    $("reco-progress").textContent = `검색 실패: ${e.message}`;
  } finally {
    if (reco.running === token) reco.running = null;
    renderReco();
  }
});

// 후보를 누르면 그 코인 차트로 이동 (상승 정렬은 1시간봉, 과매도 반등은 4시간봉으로)
$("reco-result").addEventListener("click", (e) => {
  const tr = e.target.closest("tr[data-market]");
  if (!tr) return;
  const unit = (tr.dataset.mode ?? reco.mode) === "rising" ? "1h" : "4h";
  state.market = tr.dataset.market;
  state.unit = unit;
  store.set("market", state.market);
  store.set("unit", unit);
  setView("chart");
  renderList();
  loadChart();
});
