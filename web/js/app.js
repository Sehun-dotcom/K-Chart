// 2단계: 코인 목록(검색, 즐겨찾기, 등락률), 봉 전환, 주기적 조회로 실시간 갱신.
// 3단계: 가격 아래 별도 칸에 거래량, RSI(25~30 구간 표시).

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
  bars: [],             // 현재 차트의 봉 (오래된 것 -> 최신)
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

// 아래 칸들은 가격 위에 겹치지 않는다. 선별 가격 라벨은 끈다 (현재가 라벨만 남김).
const NO_LABELS = { lastValueVisible: false, priceLineVisible: false };

// 칸 1: 거래량 (흐리게)
const VOL_UP = "rgba(239, 59, 59, 0.45)";
const VOL_DOWN = "rgba(47, 107, 255, 0.45)";
const volume = chart.addSeries(LightweightCharts.HistogramSeries, {
  ...NO_LABELS,
  priceFormat: { type: "volume" },
}, 1);

// 칸 2: RSI (14, Wilder). 0~100 고정, 25~30 구간을 옅게 칠한다.
const RSI_LOW = 25, RSI_HIGH = 30;
const fixed0to100 = () => ({ priceRange: { minValue: 0, maxValue: 100 } });
const rsiZone = chart.addSeries(LightweightCharts.BaselineSeries, {
  ...NO_LABELS,
  baseValue: { type: "price", price: RSI_LOW },
  topFillColor1: "rgba(245, 197, 66, 0.18)",
  topFillColor2: "rgba(245, 197, 66, 0.18)",
  topLineColor: "rgba(0, 0, 0, 0)",
  bottomFillColor1: "rgba(0, 0, 0, 0)",
  bottomFillColor2: "rgba(0, 0, 0, 0)",
  bottomLineColor: "rgba(0, 0, 0, 0)",
  crosshairMarkerVisible: false,
  autoscaleInfoProvider: fixed0to100,
}, 2);
const rsiLine = chart.addSeries(LightweightCharts.LineSeries, {
  ...NO_LABELS,
  color: "rgba(186, 160, 255, 0.85)",
  lineWidth: 1,
  priceFormat: { type: "price", precision: 1, minMove: 0.1 },
  autoscaleInfoProvider: fixed0to100,
}, 2);

// 가격 칸 약 70%, 거래량 15%, RSI 15%
const panes = chart.panes();
panes[0].setStretchFactor(70);
panes[1].setStretchFactor(15);
panes[2].setStretchFactor(15);

const volBar = (b) => ({ time: b.time, value: b.volume, color: b.close >= b.open ? VOL_UP : VOL_DOWN });

// RSI는 전체 종가로 다시 계산한다 (600개라 가볍다). 계산은 Ind(indicators.js)에서만.
function rsiPoints(bars) {
  const values = Ind.rsi(bars.map((b) => b.close), 14);
  return bars.map((b, i) => (values[i] == null ? { time: b.time } : { time: b.time, value: values[i] }));
}

function setAllData(bars) {
  candles.setData(bars);
  volume.setData(bars.map(volBar));
  rsiLine.setData(rsiPoints(bars));
  rsiZone.setData(bars.map((b) => ({ time: b.time, value: RSI_HIGH })));
}

// 새로 받은 봉을 state.bars에 반영하고, 바뀐 부분만 차트에 고친다.
function applyBars(fresh) {
  const bars = state.bars;
  const changed = []; // 바뀐 봉의 위치 (시간 순)
  for (const b of fresh) {
    const last = bars.at(-1);
    if (b.time === last.time) bars[bars.length - 1] = b;
    else if (b.time > last.time) bars.push(b);
    else continue; // 이미 마감된 이전 봉은 건드리지 않는다
    changed.push(bars.length - 1);
  }
  if (!changed.length) return;
  const pts = rsiPoints(bars); // 전체로 다시 계산해야 처음 불러온 값과 똑같다
  // 차트는 마지막 점만 고치거나 뒤에 붙일 수 있으므로 시간 순서대로 넣는다.
  for (const i of changed) {
    const b = bars[i];
    candles.update(b);
    volume.update(volBar(b));
    rsiZone.update({ time: b.time, value: RSI_HIGH });
    rsiLine.update(pts[i]);
  }
}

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
  state.bars = [];
  updateHeader();
  setStatus("불러오는 중…");
  try {
    const bars = await Api.getCandles(market, unit, CANDLE_COUNT);
    if (seq !== state.seq) return; // 그새 다른 코인/봉으로 바뀜
    const d = decimalsFor(bars.at(-1)?.close ?? 1000);
    candles.applyOptions({ priceFormat: { type: "price", precision: d, minMove: 10 ** -d } });
    setAllData(bars);
    state.bars = bars;
    chart.timeScale().setVisibleLogicalRange({ from: bars.length - 150, to: bars.length + 3 });
    setStatus(`캔들 ${bars.length}개 · 갱신 ${nowText()}`);
  } catch (e) {
    if (seq === state.seq) setStatus(e.message, true);
  }
}

// 최근 봉 2개만 받아 마지막 봉을 고치거나 새 봉을 붙인다.
let chartBusy = false;
async function pollChart() {
  if (chartBusy || document.hidden || !state.bars.length) return;
  chartBusy = true;
  const seq = state.seq;
  try {
    const bars = await Api.getRecentCandles(state.market, state.unit, 2);
    if (seq !== state.seq || !bars.length) return;
    if (bars[0].time > state.bars.at(-1).time) {
      // 오래 멈춰 있어서 빈 봉이 생겼다 → 전체 다시 받기
      loadChart();
      return;
    }
    applyBars(bars);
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
