// 2단계: 코인 목록(검색, 즐겨찾기, 등락률), 봉 전환, 주기적 조회로 실시간 갱신.

const UNIT_NAMES = { "15m": "15분", "1h": "1시간", "4h": "4시간", "1d": "일" };
const CANDLE_COUNT = 600;
const CHART_POLL_MS = 3000;  // 차트 마지막 봉 갱신 주기
const LIST_POLL_MS = 10000;  // 코인 목록 현재가 갱신 주기

// 설정과 즐겨찾기는 기기별로 저장한다 (동기화 없음).
const store = {
  get(key, def) {
    try { return JSON.parse(localStorage.getItem(key)) ?? def; } catch { return def; }
  },
  set(key, val) { localStorage.setItem(key, JSON.stringify(val)); },
};

const state = {
  market: store.get("market", "KRW-BTC"),
  unit: store.get("unit", "4h"),
  favs: new Set(store.get("favs", [])),
  markets: [],          // [{ market, korean_name, english_name }]
  tickers: new Map(),   // market -> { price, changeRate, value24h }
  query: "",
  lastBar: null,
  seq: 0,               // 코인/봉을 바꿀 때마다 증가. 늦게 도착한 이전 응답을 버린다.
};

const $ = (id) => document.getElementById(id);
const statusEl = $("status");

// ---------- 차트 ----------
const chart = LightweightCharts.createChart($("chart"), {
  autoSize: true,
  layout: { background: { color: "#0f1115" }, textColor: "#aab1bb" },
  grid: { vertLines: { color: "#1a1d24" }, horzLines: { color: "#1a1d24" } },
  timeScale: { timeVisible: true, secondsVisible: false, borderColor: "#2a2f38" },
  rightPriceScale: { borderColor: "#2a2f38" },
  localization: { locale: "ko-KR" },
});

// 캔들은 진하게. 현재가 라벨만 남긴다.
const candles = chart.addSeries(LightweightCharts.CandlestickSeries, {
  upColor: "#ef3b3b", downColor: "#2f6bff",
  borderUpColor: "#ef3b3b", borderDownColor: "#2f6bff",
  wickUpColor: "#ef3b3b", wickDownColor: "#2f6bff",
  priceLineVisible: true,
  lastValueVisible: true,
});

// 가격 크기에 맞춰 소수점 자릿수를 정한다 (저가 코인 대응).
function decimalsFor(price) {
  if (price >= 100) return 0;
  if (price >= 10) return 2;
  if (price >= 1) return 3;
  return 4;
}

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", isError);
}

const nowText = () => new Date().toLocaleTimeString("ko-KR");

async function loadChart() {
  const seq = ++state.seq;
  const { market, unit } = state;
  state.lastBar = null;
  updateHeader();
  setStatus("불러오는 중…");
  try {
    const bars = await Api.getCandles(market, unit, CANDLE_COUNT);
    if (seq !== state.seq) return; // 그새 다른 코인/봉으로 바뀜
    const d = decimalsFor(bars.at(-1)?.close ?? 1000);
    candles.applyOptions({ priceFormat: { type: "price", precision: d, minMove: 10 ** -d } });
    candles.setData(bars);
    state.lastBar = bars.at(-1) ?? null;
    chart.timeScale().setVisibleLogicalRange({ from: bars.length - 150, to: bars.length + 3 });
    setStatus(`캔들 ${bars.length}개 · 갱신 ${nowText()}`);
  } catch (e) {
    if (seq === state.seq) setStatus(e.message, true);
  }
}

// 최근 봉 2개만 받아 마지막 봉을 고치거나 새 봉을 붙인다.
let chartBusy = false;
async function pollChart() {
  if (chartBusy || document.hidden || !state.lastBar) return;
  chartBusy = true;
  const seq = state.seq;
  try {
    const bars = await Api.getRecentCandles(state.market, state.unit, 2);
    if (seq !== state.seq || !bars.length) return;
    if (bars[0].time > state.lastBar.time) {
      // 오래 멈춰 있어서 빈 봉이 생겼다 → 전체 다시 받기
      loadChart();
      return;
    }
    for (const b of bars) if (b.time >= state.lastBar.time) candles.update(b);
    state.lastBar = bars.at(-1);
    setStatus(`캔들 갱신 ${nowText()}`);
  } catch (e) {
    if (seq === state.seq) setStatus(e.message, true);
  } finally {
    chartBusy = false;
  }
}

function updateHeader() {
  const m = state.markets.find((x) => x.market === state.market);
  $("name").textContent = m ? m.korean_name : state.market;
  $("market").textContent = state.market;
  for (const b of document.querySelectorAll("#units button")) {
    b.classList.toggle("on", b.dataset.unit === state.unit);
  }
}

// ---------- 코인 목록 ----------
function fmtPrice(p) {
  const d = decimalsFor(p);
  return p.toLocaleString("ko-KR", { minimumFractionDigits: d, maximumFractionDigits: d });
}

function renderList() {
  const q = state.query.trim().toLowerCase();
  const rows = state.markets
    .filter((m) => !q
      || m.korean_name.toLowerCase().includes(q)
      || m.english_name.toLowerCase().includes(q)
      || m.market.slice(4).toLowerCase().includes(q))
    .sort((a, b) => {
      const fa = state.favs.has(a.market), fb = state.favs.has(b.market);
      if (fa !== fb) return fa ? -1 : 1; // 즐겨찾기 먼저
      return (state.tickers.get(b.market)?.value24h ?? 0) - (state.tickers.get(a.market)?.value24h ?? 0); // 거래대금순
    });

  $("coins").innerHTML = rows.map((m) => {
    const t = state.tickers.get(m.market);
    const fav = state.favs.has(m.market);
    const cls = !t ? "" : t.changeRate > 0 ? "up" : t.changeRate < 0 ? "down" : "";
    const chg = t ? `${t.changeRate > 0 ? "+" : ""}${(t.changeRate * 100).toFixed(2)}%` : "";
    return `<li data-market="${m.market}" class="${m.market === state.market ? "on" : ""}">
      <button class="star ${fav ? "fav" : ""}" title="즐겨찾기">★</button>
      <span class="nm">${m.korean_name}<small>${m.market.slice(4)}</small></span>
      <span class="px ${cls}">${t ? fmtPrice(t.price) : ""}</span>
      <span class="chg ${cls}">${chg}</span>
    </li>`;
  }).join("");
}

let listBusy = false;
async function pollTickers() {
  if (listBusy || document.hidden || !state.markets.length) return;
  listBusy = true;
  try {
    const rows = await Api.getTickers(state.markets.map((m) => m.market));
    for (const t of rows) state.tickers.set(t.market, t);
    renderList();
  } catch (e) {
    setStatus(e.message, true);
  } finally {
    listBusy = false;
  }
}

// ---------- 조작 ----------
$("coins").addEventListener("click", (e) => {
  const li = e.target.closest("li");
  if (!li) return;
  const market = li.dataset.market;
  if (e.target.closest(".star")) {
    state.favs.has(market) ? state.favs.delete(market) : state.favs.add(market);
    store.set("favs", [...state.favs]);
    renderList();
    return;
  }
  if (market === state.market) return;
  state.market = market;
  store.set("market", market);
  renderList();
  loadChart();
});

$("search").addEventListener("input", (e) => {
  state.query = e.target.value;
  renderList();
});

$("units").addEventListener("click", (e) => {
  const unit = e.target.closest("button")?.dataset.unit;
  if (!unit || unit === state.unit) return;
  state.unit = unit;
  store.set("unit", unit);
  loadChart();
});

// ---------- 시작 ----------
async function start() {
  updateHeader();
  try {
    state.markets = await Api.getMarkets();
    if (!state.markets.some((m) => m.market === state.market)) state.market = "KRW-BTC";
    renderList();
  } catch (e) {
    setStatus(e.message, true);
  }
  await loadChart();
  await pollTickers();
  setInterval(pollChart, CHART_POLL_MS);
  setInterval(pollTickers, LIST_POLL_MS);
}

start();
