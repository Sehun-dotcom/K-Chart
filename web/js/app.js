// 2단계: 코인 목록(검색, 즐겨찾기, 등락률), 봉 전환, 주기적 조회로 실시간 갱신.
// 3단계: 가격 아래 별도 칸에 거래량, RSI(25~30 구간 표시).
// 4단계: 이동평균, VWMA100, 프리셋, 지표 토글(오른쪽 패널).

const UNIT_NAMES = { "15m": "15분", "1h": "1시간", "4h": "4시간", "1d": "일", "1w": "주" };
const COIN_UNITS = ["15m", "1h", "4h", "1d"];
const hasClock = (unit) => unit !== "1d" && unit !== "1w"; // 봉 시각에 시:분을 쓰는 봉
const CANDLE_COUNT = 800; // MA400이 화면 범위를 충분히 덮도록

// 가격 칸에 그릴 수 있는 선. 얇고 흐리게 그린다.
// for: 코인(coin) / 주식(stock, 국내식 5·20·60·120일선) / 둘 다(both). 토글 목록도 이것을 따른다.
const LINES = [
  { id: "ma5",     label: "MA5",     for: "stock", color: "rgba(200, 60, 160, 0.85)", calc: (c) => Ind.sma(c, 5) },
  { id: "ma20",    label: "MA20",    for: "stock", color: "rgba(239, 108, 0, 0.85)",  calc: (c) => Ind.sma(c, 20) },
  { id: "ma50",    label: "MA50",    for: "coin",  color: "rgba(239, 108, 0, 0.85)",  calc: (c) => Ind.sma(c, 50) },
  { id: "ma60",    label: "MA60",    for: "both",  color: "rgba(190, 150, 0, 0.9)",   calc: (c) => Ind.sma(c, 60) },
  { id: "ma120",   label: "MA120",   for: "stock", color: "rgba(46, 158, 68, 0.85)",  calc: (c) => Ind.sma(c, 120) },
  { id: "ma200",   label: "SMA200",  for: "coin",  color: "rgba(46, 158, 68, 0.85)",  calc: (c) => Ind.sma(c, 200) },
  { id: "ma240",   label: "MA240",   for: "coin",  color: "rgba(0, 140, 160, 0.85)",  calc: (c) => Ind.sma(c, 240) },
  { id: "ma400",   label: "MA400",   for: "coin",  color: "rgba(194, 24, 91, 0.8)",   calc: (c) => Ind.sma(c, 400) },
  { id: "vwma100", label: "VWMA100", for: "both",  color: "rgba(70, 70, 80, 0.75)",   calc: (c, v) => Ind.vwma(c, v, 100) },
];

// 버튼 하나로 전환. unit이 null이면 현재 봉을 유지한다.
const PRESETS = [
  { id: "basic", name: "기본",     unit: "4h",  lines: ["ma200", "vwma100"] },
  { id: "scalp", name: "단타",     unit: "15m", lines: ["ma50", "vwma100"] },
  { id: "long",  name: "장기",     unit: "1d",  lines: ["ma60", "ma240", "ma400"] }, // 이 프리셋만 선 3개
  { id: "clean", name: "깨끗하게", unit: null,  lines: [] },
];
// 주식 프리셋 (일봉, 국내식 이동평균). 선은 최대 2개 (화면 규칙 1).
const STOCK_PRESETS = [
  { id: "basic", name: "기본",     unit: null, lines: ["ma20", "ma60"] },
  { id: "scalp", name: "단타",     unit: null, lines: ["ma5", "ma20"] },
  { id: "long",  name: "장기",     unit: null, lines: ["ma60", "ma120"] },
  { id: "clean", name: "깨끗하게", unit: null, lines: [] },
];
const CHART_POLL_MS = 3000;  // 차트 마지막 봉 갱신 주기
const LIST_POLL_MS = 10000;  // 코인 목록 현재가 갱신 주기
const RETRY_MS = 5000;       // 조회 실패 시 다시 시도할 때까지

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
  lines: new Set(store.get("lines", PRESETS[0].lines)), // 처음 켜면 '기본' 프리셋 (선 2개)
  panelOpen: store.get("panelOpen", true),
  showZones: store.get("showZones", false), // 매물대 (기본 꺼짐)
  showSignals: store.get("showSignals", false), // 매수/매도 후보 화살표 (기본 꺼짐)
  showOldSignals: store.get("showOldSignals", false), // 옛 후보 4종(추세 진입 등)도 차트에 (기본은 ★ 돌파 정렬만)
  showBreakout: store.get("showBreakout", false), // 시간대별 돌파 강도 (기본 꺼짐)
  tool: null,                                    // 켜진 분석 도구 (한 번에 하나, 켤 때마다 기본 꺼짐)
  toolHideMA: store.get("toolHideMA", true),     // 도구가 켜져 있는 동안 이동평균선 숨기기
  swingN: store.get("swingN", 5),                // 스윙 판정 좌우 봉 수
  zoneResult: { above: null, below: null },
  asset: store.get("asset", "coin"), // 왼쪽 목록: "coin" | "stock"
  stocks: [],           // 주식 목록 (코스피·코스닥 시가총액 상위) [{ market: "KRX-005930", korean_name, kr }]
  stockInfo: new Map(Object.entries(store.get("stockInfo", {}))), // 즐겨찾기·검색으로 연 종목 이름 (기기별)
  searchResults: [],    // 주식 검색 결과 (네이버)
  markets: [],          // [{ market, korean_name, english_name }]
  tickers: new Map(),   // market -> { price, changeRate, value24h }
  query: "",
  bars: [],             // 현재 차트의 봉 (오래된 것 -> 최신)
  seq: 0,               // 코인/봉을 바꿀 때마다 증가. 늦게 도착한 이전 응답을 버린다.
};

const $ = (id) => document.getElementById(id);
const isStock = (m = state.market) => Api.isStock(m);
// 코인과 주식은 선 설정을 따로 저장한다 (주식 처음 = '기본' MA20·MA60)
const presetsNow = () => (isStock() ? STOCK_PRESETS : PRESETS);
const linesKey = () => (isStock() ? "linesStock" : "lines");
const linesFor = (d) => d.for === "both" || d.for === (isStock() ? "stock" : "coin");
function syncLines() {
  state.lines = new Set(store.get(linesKey(), presetsNow()[0].lines).filter((id) => LINES.some((d) => d.id === id && linesFor(d))));
}
// 코인·주식 공통: 이름 등 정보
function marketInfo(m) {
  if (!isStock(m)) return state.markets.find((x) => x.market === m);
  return state.stocks.find((x) => x.market === m) ?? state.searchResults.find((x) => x.market === m) ?? state.stockInfo.get(m);
}
const marketName = (m) => marketInfo(m)?.korean_name ?? m;
function rememberStock(m) { // 목록 밖 종목도 이름이 보이도록 저장
  const info = marketInfo(m);
  if (!isStock(m) || !info) return;
  state.stockInfo.set(m, { market: m, korean_name: info.korean_name, kr: info.kr });
  store.set("stockInfo", Object.fromEntries(state.stockInfo));
}
const statusEl = $("status");

// ---------- 차트 ----------
const chart = LightweightCharts.createChart($("chart"), {
  autoSize: true,
  layout: { background: { color: "#ffffff" }, textColor: "#4a525c" },
  grid: { vertLines: { color: "#f0f2f5" }, horzLines: { color: "#f0f2f5" } },
  timeScale: { timeVisible: true, secondsVisible: false, borderColor: "#d0d6dd" },
  rightPriceScale: { borderColor: "#d0d6dd" },
  localization: { locale: "ko-KR" },
});

// 캔들은 진하게. 현재가 라벨만 남긴다.
const candles = chart.addSeries(LightweightCharts.CandlestickSeries, {
  upColor: "#d92b2b", downColor: "#1e5bd8",
  borderUpColor: "#d92b2b", borderDownColor: "#1e5bd8",
  wickUpColor: "#d92b2b", wickDownColor: "#1e5bd8",
  priceLineVisible: true,
  lastValueVisible: true,
});

// 아래 칸들은 가격 위에 겹치지 않는다. 선별 가격 라벨은 끈다 (현재가 라벨만 남김).
const NO_LABELS = { lastValueVisible: false, priceLineVisible: false };

// 칸 1: 거래량 (흐리게)
const VOL_UP = "rgba(217, 43, 43, 0.35)";
const VOL_DOWN = "rgba(30, 91, 216, 0.35)";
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
  topFillColor1: "rgba(240, 165, 0, 0.25)",
  topFillColor2: "rgba(240, 165, 0, 0.25)",
  topLineColor: "rgba(0, 0, 0, 0)",
  bottomFillColor1: "rgba(0, 0, 0, 0)",
  bottomFillColor2: "rgba(0, 0, 0, 0)",
  bottomLineColor: "rgba(0, 0, 0, 0)",
  crosshairMarkerVisible: false,
  autoscaleInfoProvider: fixed0to100,
}, 2);
const rsiLine = chart.addSeries(LightweightCharts.LineSeries, {
  ...NO_LABELS,
  color: "rgba(110, 70, 200, 0.9)",
  lineWidth: 1,
  priceFormat: { type: "price", precision: 1, minMove: 0.1 },
  autoscaleInfoProvider: fixed0to100,
}, 2);

// 가격 칸의 이동평균선: 얇고 흐리게, 라벨 없음. 켜진 것만 계산해서 그린다.
const lineSeries = new Map(LINES.map((def) => [def.id, chart.addSeries(LightweightCharts.LineSeries, {
  ...NO_LABELS,
  color: def.color,
  lineWidth: 1,
  crosshairMarkerVisible: false,
  visible: false,
}, 0)]));

function linePoints(def, bars) {
  const values = def.calc(bars.map((b) => b.close), bars.map((b) => b.volume));
  return bars.map((b, i) => (values[i] == null ? { time: b.time } : { time: b.time, value: values[i] }));
}

// 분석 도구가 켜져 있고 '이동평균선 숨기기'가 체크되어 있으면 선을 잠시 숨긴다 (토글 설정은 그대로)
const linesHidden = () => !!state.tool && state.toolHideMA;
const lineShown = (id) => state.lines.has(id) && !linesHidden();

function renderLines() {
  for (const def of LINES) {
    const s = lineSeries.get(def.id);
    const on = lineShown(def.id);
    s.applyOptions({ visible: on });
    s.setData(on && state.bars.length ? linePoints(def, state.bars) : []);
  }
}

// 매물대: 가격 칸 전체 폭에 옅은 띠로 그린다 (캔들 뒤쪽). 위=옅은 빨강, 아래=옅은 파랑.
// 차트 라이브러리의 '프리미티브'로 직접 그린다. 라벨은 없고 가격은 오른쪽 패널에 글로 쓴다.
const zoneBand = {
  zones: { above: null, below: null },
  series: null,
  requestUpdate: null,
  attached({ series, requestUpdate }) { this.series = series; this.requestUpdate = requestUpdate; },
  detached() { this.series = null; },
  set(zones) { this.zones = zones; this.requestUpdate?.(); },
  updateAllViews() {},
  paneViews() {
    const self = this;
    return [{
      zOrder: () => "bottom",
      renderer: () => ({
        draw(target) {
          target.useBitmapCoordinateSpace(({ context: ctx, bitmapSize, verticalPixelRatio }) => {
            const s = self.series;
            if (!s) return;
            const fill = (z, rgb) => {
              if (!z) return;
              const y1 = s.priceToCoordinate(z.high), y2 = s.priceToCoordinate(z.low);
              if (y1 == null || y2 == null) return;
              const top = Math.round(Math.min(y1, y2) * verticalPixelRatio);
              const h = Math.max(1, Math.round(Math.abs(y2 - y1) * verticalPixelRatio));
              const edge = Math.max(1, Math.round(verticalPixelRatio));
              ctx.fillStyle = `rgba(${rgb}, 0.14)`; // 띠 안쪽
              ctx.fillRect(0, top, bitmapSize.width, h);
              ctx.fillStyle = `rgba(${rgb}, 0.55)`; // 위아래 경계선
              ctx.fillRect(0, top, bitmapSize.width, edge);
              ctx.fillRect(0, top + h - edge, bitmapSize.width, edge);
            };
            fill(self.zones.above, "217, 43, 43");
            fill(self.zones.below, "30, 91, 216");
          });
        },
      }),
    }];
  },
};
candles.attachPrimitive(zoneBand);

function renderZones() {
  const price = state.bars.at(-1)?.close;
  state.zoneResult = state.showZones && price != null
    ? Ind.volumeZones(state.bars, price)
    : { above: null, below: null };
  zoneBand.set(state.zoneResult);
  renderZoneText();
  renderSignals();
  renderSummary(); // 봉이 바뀔 때마다 여기를 지나므로 요약도 함께 고친다
  if (typeof Tools !== "undefined") Tools.refresh(); // 분석 도구 (tools.js)
  if (typeof Alarm !== "undefined") Alarm.onChart(); // 가격 알람 점선·패널 (alarm.js)
}

// RSI 눈금이 0~100에서 벗어나지 않도록 위아래 여백을 줄인다
rsiLine.priceScale().applyOptions({ scaleMargins: { top: 0.05, bottom: 0.05 } });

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
  const onLines = LINES.filter((d) => lineShown(d.id))
    .map((d) => [lineSeries.get(d.id), linePoints(d, bars)]);
  // 차트는 마지막 점만 고치거나 뒤에 붙일 수 있으므로 시간 순서대로 넣는다.
  for (const i of changed) {
    const b = bars[i];
    candles.update(b);
    volume.update(volBar(b));
    rsiZone.update({ time: b.time, value: RSI_HIGH });
    rsiLine.update(pts[i]);
    for (const [s, lp] of onLines) s.update(lp[i]);
  }
}

// 가격 크기에 맞춰 소수점 자릿수를 정한다 (저가 코인 대응).
function decimalsFor(price) {
  if (price >= 100) return 0;
  if (price >= 10) return 2;
  if (price >= 1) return 3;
  return 4;
}

// 상태 줄 끝: 코인은 업비트 응답 그룹, 주식은 데이터 출처
function sourceNote(market, unit) {
  if (!isStock(market)) return Api.groupNote();
  const src = Api.krSourceNow(unit);
  if (src === "krx") return " · ⚠ 네이버 안 됨 → 거래소 공식 시세 (하루 늦음, 수정주가 아님)";
  if (unit === "1h") return src === "yahoo" ? " · 1시간봉 야후 (약 2년, 정규장)" : " · ⚠ 야후 안 됨 → 네이버 60분봉 (최근 약 1주일)";
  return " · 네이버 (수정주가)";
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
  renderZones(); // 이전 코인의 매물대를 지운다
  updateHeader();
  setStatus("불러오는 중…");
  try {
    const bars = await Api.getCandles(market, unit, CANDLE_COUNT);
    if (seq !== state.seq) return; // 그새 다른 코인/봉으로 바뀜
    const d = decimalsFor(bars.at(-1)?.close ?? 1000);
    candles.applyOptions({ priceFormat: { type: "price", precision: d, minMove: 10 ** -d } });
    state.bars = bars;
    setAllData(bars);
    renderLines();
    renderZones();
    renderBreakouts();
    loadBreakouts(); // 시간대별 돌파 강도 (켜져 있을 때만)
    const show = phone.matches ? 70 : 150; // 폰은 화면이 좁아 처음에 보이는 봉 수를 줄인다 (캔들이 잘 보이게)
    chart.timeScale().setVisibleLogicalRange({ from: bars.length - show, to: bars.length + 3 });
    setStatus(`캔들 ${bars.length}개 · 갱신 ${nowText()}${sourceNote(market, unit)}`);
    if (isStock(market)) { loadStockBasic(market); renderKrFlowPanel(); loadKrFlowPanel(); loadFinPanel(); }
  } catch (e) {
    if (seq !== state.seq) return;
    // 연결이 잠깐 끊겨도 멈춰 있지 않도록 잠시 뒤 스스로 다시 받는다.
    setStatus(`${e.message} · ${RETRY_MS / 1000}초 뒤 다시 시도`, true);
    setTimeout(() => { if (seq === state.seq) loadChart(); }, RETRY_MS);
  }
}

// 최근 봉 2개만 받아 마지막 봉을 고치거나 새 봉을 붙인다.
let chartBusy = false;
let lastStockPoll = 0;
async function pollChart() {
  if (chartBusy || document.hidden || !state.bars.length) return;
  if (isStock()) { // 주식: 장중에만, 10초마다
    if (!Api.krMarketOpen() || Date.now() - lastStockPoll < 10000) return;
    lastStockPoll = Date.now();
  }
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
    renderZones(); // 현재가가 움직이면 '위/아래' 구간이 바뀔 수 있다
    setStatus(`캔들 갱신 ${nowText()}${sourceNote(state.market, state.unit)}`);
  } catch (e) {
    if (seq === state.seq) setStatus(e.message, true);
  } finally {
    chartBusy = false;
  }
}

function updateHeader() {
  syncLines(); // 코인 ↔ 주식을 오가면 그쪽 선 설정으로
  const m = marketInfo(state.market);
  $("name").textContent = m ? m.korean_name : state.market;
  $("market").textContent = isStock() ? `${state.market.slice(4)}${m?.kr ? ` · ${m.kr === "KOSDAQ" ? "코스닥" : "코스피"}` : ""}` : state.market;
  document.body.classList.toggle("stock", isStock()); // 봉 버튼: 코인 15분·1시간·4시간·일 / 주식 1시간(60분)·일·주
  for (const b of document.querySelectorAll("#units button")) {
    b.classList.toggle("on", b.dataset.unit === state.unit);
  }
  renderControls();
}

// ---------- 프리셋, 지표 토글 ----------
function presetMatches(p) {
  if (p.unit && p.unit !== state.unit && !isStock()) return false; // 주식은 봉을 바꾸지 않는다
  return p.lines.length === state.lines.size && p.lines.every((id) => state.lines.has(id));
}

function renderControls() {
  $("presets").innerHTML = presetsNow().map((p) =>
    `<button data-preset="${p.id}" class="${presetMatches(p) ? "on" : ""}">${p.name}</button>`).join("");
  $("toggles").innerHTML = LINES.filter(linesFor).map((d) => `<label>
      <input type="checkbox" data-line="${d.id}" ${state.lines.has(d.id) ? "checked" : ""}>
      <i style="background:${d.color}"></i>${d.label}
    </label>`).join("");
  document.body.classList.toggle("panel-closed", !state.panelOpen);
  $("panel-btn").textContent = state.panelOpen ? "▶" : "◀";
}

function setLines(ids) {
  state.lines = new Set(ids);
  store.set(linesKey(), [...state.lines]);
}

$("presets").addEventListener("click", (e) => {
  const p = presetsNow().find((x) => x.id === e.target.closest("button")?.dataset.preset);
  if (!p) return;
  setLines(p.lines);
  if (p.unit && p.unit !== state.unit && !isStock()) {
    state.unit = p.unit;
    store.set("unit", p.unit);
    loadChart(); // 선도 함께 다시 그린다
  } else {
    renderLines();
    renderControls();
    renderSummary();
  }
});

$("toggles").addEventListener("change", (e) => {
  const id = e.target.dataset.line;
  if (!id) return;
  const next = new Set(state.lines);
  e.target.checked ? next.add(id) : next.delete(id);
  setLines([...next]);
  renderLines();
  renderControls();
  renderSummary();
});

// 매물대 토글과 가격 글 (차트 위에는 글을 쓰지 않는다)
function renderZoneText() {
  $("zone-on").checked = state.showZones;
  const el = $("zone-text");
  if (!state.showZones) { el.innerHTML = ""; return; }
  const price = state.bars.at(-1)?.close;
  const row = (label, z, cls, edge) => z
    ? `<div><b class="${cls}">${label}</b> ${fmtPrice(z.low)} ~ ${fmtPrice(z.high)}
       <small>${fmtPct(edge / price - 1)} · 거래량 ${(z.share * 100).toFixed(0)}%</small></div>`
    : `<div><b class="${cls}">${label}</b> 없음</div>`;
  const { above, below } = state.zoneResult;
  el.innerHTML = row("위", above, "up", above?.low) + row("아래", below, "down", below?.high)
    + `<small class="note">최근 200봉 기준 · %는 현재가에서 구간 끝까지</small>`;
}

// ---------- 현재 상태 요약 (오른쪽 패널, 글로만) ----------
const fmtPct = (r) => {
  const v = Math.round(r * 1000) / 10 || 0; // -0.04% 같은 값이 "-0.0%"로 보이지 않게
  return `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
};

function renderSummary() {
  const el = $("summary");
  const bars = state.bars;
  if (!bars.length) { el.innerHTML = `<div class="dim">불러오는 중…</div>`; return; }

  const last = bars.at(-1);
  const price = last.close;
  const t = state.tickers.get(state.market);
  const rows = [];

  // 현재가와 전일 대비
  rows.push(`<div class="big">${fmtPrice(price)}
    ${t ? `<span class="${t.changeRate > 0 ? "up" : t.changeRate < 0 ? "down" : ""}">${fmtPct(t.changeRate)}</span>` : ""}</div>`);

  // RSI: 수치와 어느 구간인지
  const rsi = Ind.rsi(bars.map((b) => b.close), 14).at(-1);
  if (rsi != null) {
    const zone = rsi >= 70 ? "70 이상" : rsi >= RSI_HIGH ? "30~70" : rsi >= RSI_LOW ? "25~30 구간" : "25 미만";
    const cls = rsi >= RSI_LOW && rsi < RSI_HIGH ? "hl" : "";
    rows.push(`<div class="kv"><span>RSI(14)</span><b>${rsi.toFixed(1)}</b> <small class="${cls}">${zone}</small></div>`);
  }

  // 켜져 있는 선마다: 값, 현재가가 선보다 위/아래 몇 %, 선의 방향 (5봉 전 대비)
  const closes = bars.map((b) => b.close), vols = bars.map((b) => b.volume);
  for (const def of LINES) {
    if (!state.lines.has(def.id)) continue;
    const values = def.calc(closes, vols);
    const v = values.at(-1);
    if (v == null) {
      rows.push(`<div class="kv"><span><i style="background:${def.color}"></i>${def.label}</span><small>봉 부족</small></div>`);
      continue;
    }
    const s = Ind.slope(values, 5);
    const dir = s == null ? "" : s > 0.001 ? "상승 중" : s < -0.001 ? "하락 중" : "보합";
    const pos = price >= v ? "위" : "아래";
    rows.push(`<div class="kv"><span><i style="background:${def.color}"></i>${def.label}</span>
      <b>${fmtPrice(v)}</b>
      <small>가격이 선 ${pos} ${fmtPct(price / v - 1)} · 선 ${dir}</small></div>`);
  }

  // 거래량: 직전 마감 봉이 최근 20봉 평균의 몇 배
  const vr = Ind.volumeRatio(vols, 20);
  if (vr != null) {
    rows.push(`<div class="kv"><span>거래량</span><b>${vr.toFixed(1)}배</b>
      <small>직전 마감 봉 / 최근 20봉 평균</small></div>`);
  }

  rows.push(`<small class="note">${UNIT_NAMES[state.unit]}봉 · 진행 중인 봉 포함 (거래량 제외)</small>`);
  el.innerHTML = rows.join("");
}

// ---------- 매수/매도 후보 (타점) ----------
// 판정은 Ind.signals (indicators.js). 차트에는 글자 없이 작은 화살표만, 최근 SIG_SHOW개만 그린다.
// 이유·가격·그 뒤 움직임은 오른쪽 패널에 글로. 모두 '후보'이며 매수/매도를 권하는 것이 아니다.
const SIG_SHOW = 6;
const SIG_COLOR = { buy: "#0e7c86", sell: "#b07800", combo: "#a0306e" };
const sigMarkers = LightweightCharts.createSeriesMarkers(candles, []);
let lastSigKey = "";

// 돌파 정렬 (조합 후보, Ind.comboBreakout)에 필요한 다른 봉: 시장(BTC 4시간 / 지수 일봉), 상위 봉(코인 4시간 / 주식 주봉)
// 후보를 켜 둔 동안만 받고 5분마다 새로. 시장 자료가 없는 옛 구간에서는 판정하지 않는다.
const UNIT_SEC_APP = { "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400, "1w": 7 * 86400 };
const COMBO_MS = 5 * 60 * 1000;
let comboCtx = { key: "", ctx: null, at: 0, busy: false, err: "" };

function comboHtfUnit(market, unit) {
  if (isStock(market)) return unit === "1w" ? null : "1w";
  return unit === "15m" || unit === "1h" ? "4h" : null;
}

async function loadComboCtx() {
  const market = state.market, unit = state.unit, key = `${market}|${unit}`;
  if (comboCtx.busy || (comboCtx.key === key && Date.now() - comboCtx.at < COMBO_MS)) return;
  comboCtx.busy = true;
  try {
    const stock = isStock(market), hu = comboHtfUnit(market, unit);
    const mkt = stock
      ? { bars: await Api.getKrIndex(marketInfo(market)?.kr ?? "KOSPI", 900), len: 86400, name: marketInfo(market)?.kr === "KOSDAQ" ? "코스닥" : "코스피" }
      : { bars: await Api.getCandles("KRW-BTC", "4h", 900), len: 14400, name: "BTC 4시간" };
    const htf = hu ? { bars: await Api.getCandles(market, hu, stock ? 400 : 600), len: UNIT_SEC_APP[hu], unit: hu } : null;
    if (key !== `${state.market}|${state.unit}`) return;
    comboCtx = { key, ctx: { unitLen: UNIT_SEC_APP[unit], mkt, htf }, at: Date.now(), busy: false, err: "" };
  } catch (e) {
    comboCtx = { ...comboCtx, key, ctx: null, at: Date.now(), err: e.message };
  } finally {
    comboCtx.busy = false;
  }
  renderSignals();
}

function renderSignals() {
  const el = $("sig-text");
  $("sig-on").checked = state.showSignals;
  $("sig-old").checked = state.showOldSignals;
  $("sig-old").disabled = !state.showSignals;
  const bars = state.bars;
  if (!state.showSignals || bars.length < 110) {
    sigMarkers.setMarkers([]);
    el.innerHTML = state.showSignals ? `<small class="note">봉이 부족합니다</small>` : "";
    return;
  }
  const key = `${state.market}|${state.unit}`;
  if (comboCtx.key !== key || Date.now() - comboCtx.at >= COMBO_MS) loadComboCtx();
  const ctx = comboCtx.key === key ? comboCtx.ctx : null;
  const cfg = typeof reco !== "undefined" ? reco.cfg : {};
  const combo = ctx && !Api.isStable(state.market) ? Ind.comboBreakout(bars, ctx, { volBoost: cfg.volBoost ?? 1.5, zoneRoomPct: cfg.zoneRoomPct ?? 3 }) : [];
  const all = [...Ind.signals(bars), ...combo].sort((a, b) => a.i - b.i);
  // 옛 후보 4종(추세 진입·과매도 반등·추세 이탈·과열 꺾임)은 검증에서 약해서 기본은 숨긴다. 성과 기록에는 계속 저장
  const shown = state.showOldSignals ? all : combo;
  const recent = shown.slice(-SIG_SHOW);
  // 돌파 정렬은 드물게 나오므로 최근 6개 밖이어도 가장 최근 1개는 함께 보여 준다
  if (combo.length && !recent.includes(combo.at(-1))) recent.unshift(combo.at(-1));
  // 성과 기록에 저장 (추천 탭 '성과 기록'). 후보 목록이 바뀔 때만 (3초마다 갱신되므로)
  const sigKey = `${state.market}|${state.unit}|${all.length}|${all.at(-1)?.i ?? ""}|${bars.length}`;
  if (sigKey !== lastSigKey) {
    lastSigKey = sigKey;
    const name = marketName(state.market);
    // 성과 기록은 코인만 (결과 계산이 업비트 15분봉 기준)
    if (!isStock() && Perf.addSignals(state.market, name, state.unit, bars, all) && typeof updatePerf === "function") updatePerf();
  }
  sigMarkers.setMarkers(recent.map((s) => ({
    time: bars[s.i].time, position: s.side === "buy" ? "belowBar" : "aboveBar",
    shape: s.side === "buy" ? "arrowUp" : "arrowDown", color: SIG_COLOR[s.kind === "combo" ? "combo" : s.side],
    size: s.kind === "combo" ? 1.2 : 0.8,
  })));
  const price = bars.at(-1).close, last = bars.length - 1;
  const fmtT = (t) => {
    const d = new Date(t * 1000);
    const md = `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
    return !hasClock(state.unit) ? md : `${md} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  };
  el.innerHTML = (recent.length ? recent.slice().reverse().map((s) => `<div>
      <b style="color:${SIG_COLOR[s.kind === "combo" ? "combo" : s.side]}">${s.kind === "combo" ? "★ 매수" : s.side === "buy" ? "▲ 매수" : "▼ 매도"} 후보 · ${s.name}</b>
      <small>${fmtT(bars[s.i].time)} (${last - s.i}봉 전) · 종가 ${fmtPrice(s.price)} → 지금 ${fmtPct(price / s.price - 1)}</small>
      <small>${s.reason}${s.ma50 != null ? ` · MA50 ${fmtPrice(s.ma50)}` : ""}</small></div>`).join("") : `<div><small>최근 ${bars.length}봉 안에 ${state.showOldSignals ? "" : "★ "}후보 없음</small></div>`)
    + comboNote(ctx, bars)
    + `<small class="note">마감된 봉 기준 '후보'이며 매수/매도 권유가 아닙니다.
        ${state.showOldSignals ? "" : "옛 후보 4종(추세 진입·과매도 반등·추세 이탈·과열 꺾임)은 숨김 (검증에서 약함, 체크하면 보임). "}
        코인 15분·1시간·4시간봉 후보는 숨겨도 추천 탭 '성과 기록'에 계속 저장되어 4시간·24시간 뒤 결과가 쌓입니다.</small>`;
}

// 돌파 정렬 설명: 조건과 지금 시장·상위 봉 상태, 판정 가능한 기간
function comboNote(ctx, bars) {
  if (Api.isStable(state.market)) return `<small class="note">★ 돌파 정렬: 가격이 달러·금에 묶인 코인이라 판정하지 않음</small>`;
  if (comboCtx.err && !ctx) return `<small class="note">★ 돌파 정렬: 시장 자료를 못 받음 (${comboCtx.err})</small>`;
  if (!ctx) return `<small class="note">★ 돌파 정렬: 시장 자료 받는 중…</small>`;
  const mt = Ind.trendState(ctx.mkt.bars), ht = ctx.htf ? Ind.trendState(ctx.htf.bars) : null;
  const mUp = mt.up(ctx.mkt.bars.length - 2), hUp = ht ? ht.aligned(ctx.htf.bars.length - 2) : null;
  const from = ctx.mkt.bars[Math.min(100, ctx.mkt.bars.length - 1)]?.time;
  const old = from && bars[0].time < from;
  const d = (t) => { const x = new Date(t * 1000); return `${x.getUTCFullYear()}-${x.getUTCMonth() + 1}-${x.getUTCDate()}`; };
  return `<small class="note"><b style="color:${SIG_COLOR.combo}">★ 돌파 정렬 (조합)</b> = 20봉 고가 돌파(터틀) + 거래량 20봉 평균의
      ${(typeof reco !== "undefined" ? reco.cfg.volBoost : 1.5)}배 이상 + ${ctx.mkt.name} 상승(종가 > MA50, MA50 상승)
      ${ctx.htf ? `+ ${UNIT_NAMES[ctx.htf.unit]}봉 상승 정렬` : ""} + 위 매물대 여유. 검증에서 주식 일봉·코인 4시간봉 모두 앞·뒤 기간이 나아진 조건만 묶음.
      지금: ${ctx.mkt.name} ${mUp ? "상승 ✓" : "상승 아님 ✗"}${ht ? ` · ${UNIT_NAMES[ctx.htf.unit]}봉 ${hUp ? "정렬 ✓" : "정렬 아님 ✗"}` : ""}
      ${old ? ` · ${d(from)} 전은 시장 자료가 없어 판정 안 함` : ""}</small>`;
}

// ---------- 시간대별 돌파 강도 ----------
// 지금 보는 코인의 15분·1시간·4시간·일봉에서 최근 돌파와 강도를 표로 (차트에는 그리지 않는다).
// 판정은 Ind.breakout (indicators.js). 켜져 있을 때만 조회하고, 1분마다 다시 본다.
const BRK_UNITS = ["15m", "1h", "4h", "1d"];
const BRK_POLL_MS = 60000;
let brk = { key: "", rows: null, at: null, busy: false };

async function loadBreakouts() {
  if (!state.showBreakout || brk.busy || document.hidden) return;
  brk.busy = true;
  const market = state.market;
  try {
    const rows = [];
    for (const u of isStock(market) ? Api.STOCK_UNITS : BRK_UNITS) { // 주식: 60분·일·주
      // 지금 차트의 봉은 이미 있으므로 그대로 쓰고, 나머지 시간대만 받는다
      const bars = u === state.unit && state.bars.length ? state.bars : await Api.getRecentCandles(market, u, 200);
      rows.push({ unit: u, r: Ind.breakout(bars) });
    }
    if (market !== state.market) return; // 그새 코인이 바뀜
    brk = { ...brk, key: market, rows, at: new Date() };
  } catch (e) {
    brk = { ...brk, key: market, rows: null, error: e.message };
  } finally {
    brk.busy = false;
    renderBreakouts();
  }
}

function renderBreakouts() {
  const el = $("brk-text");
  $("brk-on").checked = state.showBreakout;
  if (!state.showBreakout) { el.innerHTML = ""; return; }
  if (brk.key !== state.market || !brk.rows) {
    el.innerHTML = `<small class="note">${brk.error && brk.key === state.market ? `조회 실패: ${brk.error}` : "불러오는 중…"}</small>`;
    return;
  }
  const mark = (ok) => (ok ? "●" : "○");
  const rows = brk.rows.map(({ unit, r }) => {
    if (!r.dir) {
      const live = r.toHi < 0 ? `<br><b class="up">진행 중인 봉은 이미 고가 위</b> (마감 전)`
        : r.toLo > 0 ? `<br><b class="down">진행 중인 봉은 이미 저가 아래</b> (마감 전)` : "";
      return `<div><b>${UNIT_NAMES[unit]}</b> <span class="dim">${r.reason ?? "돌파 없음"}</span>
        ${r.reason ? "" : `<small>현재가에서 20봉 고가 ${fmtPct(r.toHi)} · 저가 ${fmtPct(r.toLo)}${live}</small>`}</div>`;
    }
    const c = r.checks;
    const grade = r.score >= 3 ? "강" : r.score === 2 ? "중" : "약";
    return `<div><b>${UNIT_NAMES[unit]}</b> <span class="${r.dir === "up" ? "up" : "down"}">${r.dir === "up" ? "▲ 위로 돌파" : "▼ 아래로 이탈"}</span>
      · ${r.ago}봉 전 · <b>${grade}</b> ${r.score}/4
      <small>${mark(c.width)} 폭 ${r.widthAtr == null ? "-" : `${r.widthAtr.toFixed(1)}ATR`} · ${mark(c.volume)} 거래 ${r.volX == null ? "-" : `${r.volX.toFixed(1)}배`}
        · ${mark(c.close)} 마감 · ${mark(c.held)} 유지</small></div>`;
  }).join("");
  const ups = brk.rows.filter((x) => x.r.dir === "up").map((x) => UNIT_NAMES[x.unit]);
  const downs = brk.rows.filter((x) => x.r.dir === "down").map((x) => UNIT_NAMES[x.unit]);
  const head = ups.length && !downs.length ? `위로 돌파: ${ups.join("·")} (${ups.length}개 시간대)`
    : downs.length && !ups.length ? `아래로 이탈: ${downs.join("·")} (${downs.length}개 시간대)`
    : ups.length && downs.length ? `엇갈림: 위 ${ups.join("·")} / 아래 ${downs.join("·")}`
    : "최근 10봉 안에 돌파한 시간대 없음";
  el.innerHTML = `<div class="brk-head">${head}</div>
    <div class="brk-rows">${rows}</div>
    <small class="note">돌파 = 종가가 직전 20봉 고가 위/저가 아래에서 마감 (최근 10봉 안, 마감된 봉).
      강도 1점씩: 폭 ATR 0.5배 이상 · 거래량 20봉 평균 1.5배 이상 · 봉 위(아래) 30% 안 마감 · 지금까지 유지.
      ${brk.at ? `기준 ${nowTextOf(brk.at)}` : ""}</small>`;
}
const nowTextOf = (d) => d.toLocaleTimeString("ko-KR");

$("brk-on").addEventListener("change", (e) => {
  state.showBreakout = e.target.checked;
  store.set("showBreakout", state.showBreakout);
  renderBreakouts();
  loadBreakouts();
});
setInterval(loadBreakouts, BRK_POLL_MS);

$("sig-on").addEventListener("change", (e) => {
  state.showSignals = e.target.checked;
  store.set("showSignals", state.showSignals);
  renderSignals();
});
$("sig-old").addEventListener("change", (e) => {
  state.showOldSignals = e.target.checked;
  store.set("showOldSignals", state.showOldSignals);
  renderSignals();
});

$("zone-on").addEventListener("change", (e) => {
  state.showZones = e.target.checked;
  store.set("showZones", state.showZones);
  renderZones();
});

$("panel-btn").addEventListener("click", () => {
  state.panelOpen = !state.panelOpen;
  store.set("panelOpen", state.panelOpen);
  renderControls();
});

// ---------- 코인 목록 ----------
function fmtPrice(p) {
  const d = decimalsFor(p);
  return p.toLocaleString("ko-KR", { minimumFractionDigits: d, maximumFractionDigits: d });
}

function renderList() {
  for (const b of document.querySelectorAll("#assets button")) b.classList.toggle("on", b.dataset.asset === state.asset);
  $("search").placeholder = state.asset === "stock" ? "종목 검색 (이름, 코드)" : "코인 검색 (이름, 기호)";
  $("list-head").firstElementChild.textContent = state.asset === "stock" ? "종목" : "코인";
  const q = state.query.trim().toLowerCase();
  const match = (m) => !q
    || m.korean_name.toLowerCase().includes(q)
    || (m.english_name ?? "").toLowerCase().includes(q)
    || m.market.slice(4).toLowerCase().includes(q);
  let rows;
  if (state.asset === "stock") {
    // 즐겨찾기 종목 + 코스피·코스닥 시가총액 상위 (시가총액 순). 검색하면 네이버 검색 결과를 아래에 붙인다.
    const favs = [...state.favs].filter((m) => isStock(m)).map((m) => marketInfo(m) ?? { market: m, korean_name: m });
    const seen = new Set();
    rows = [...favs, ...state.stocks].filter((m) => !seen.has(m.market) && seen.add(m.market) && match(m));
    if (q) rows.push(...state.searchResults.filter((m) => !seen.has(m.market) && seen.add(m.market)));
    if (!state.stocks.length && !rows.length) { $("coins").innerHTML = `<li class="dim">불러오는 중…</li>`; return; }
  } else {
    rows = state.markets.filter(match).sort((a, b) => {
      const fa = state.favs.has(a.market), fb = state.favs.has(b.market);
      if (fa !== fb) return fa ? -1 : 1; // 즐겨찾기 먼저
      return (state.tickers.get(b.market)?.value24h ?? 0) - (state.tickers.get(a.market)?.value24h ?? 0); // 거래대금순
    });
  }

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

async function loadMarkets() {
  state.markets = await Api.getMarkets();
  if (!isStock() && !state.markets.some((m) => m.market === state.market)) state.market = "KRW-BTC";
  updateHeader();
  renderList();
}

let listBusy = false;
async function pollTickers() {
  if (listBusy || document.hidden) return;
  listBusy = true;
  try {
    if (!state.markets.length) await loadMarkets(); // 처음에 실패했으면 여기서 다시 받는다
    const rows = await Api.getTickers(state.markets.map((m) => m.market));
    for (const t of rows) state.tickers.set(t.market, t);
    renderList();
    renderSummary(); // 전일 대비 등락률
  } catch (e) {
    setStatus(e.message, true);
  } finally {
    listBusy = false;
  }
}

// ---------- 주식: 외국인·기관 수급 (오른쪽 패널 '지표' 탭 맨 위, 글로만) ----------
// 데이터는 네이버 일별 순매수 수량 (기관 = 연기금 포함 합계). 장중에는 1분마다, 장 마감 뒤에는 한 번만 받는다.
const KRF_DAYS = 20;
let krf = { code: null, rows: null, at: 0, busy: false, error: null };

async function loadKrFlowPanel(force = false) {
  if (!isStock() || krf.busy || document.hidden) return;
  const code = state.market.slice(4);
  const fresh = krf.code === code && krf.rows && (!Api.krMarketOpen() || Date.now() - krf.at < 60000);
  if (fresh && !force) return;
  krf.busy = true;
  try {
    const rows = await Api.getKrTrend(code, KRF_DAYS);
    krf = { code, rows, at: Date.now(), busy: false, error: null };
  } catch (e) {
    krf = { code, rows: null, at: 0, busy: false, error: e.message };
  }
  renderKrFlowPanel();
}
setInterval(loadKrFlowPanel, 15000); // 실제 조회는 위 조건(장중 1분)일 때만

function renderKrFlowPanel() {
  const el = $("krf-text");
  if (!isStock()) { el.innerHTML = ""; return; }
  const code = state.market.slice(4);
  if (krf.code !== code || !krf.rows) {
    el.innerHTML = `<small class="note">${krf.code === code && krf.error ? `조회 실패: ${krf.error}` : "불러오는 중…"}</small>`;
    return;
  }
  const rows = krf.rows.filter((r) => r.volume); // 최신 날짜가 먼저
  if (!rows.length) { el.innerHTML = `<small class="note">수급 자료 없음</small>`; return; }
  const r0 = rows[0];
  const shares = (n) => (n == null ? "-" : `${n > 0 ? "+" : ""}${n.toLocaleString("ko-KR")}주`);
  const eok = (won) => `${won > 0 ? "+" : ""}${(won / 1e8).toLocaleString("ko-KR", { maximumFractionDigits: 0 })}억`;
  const cls = (n) => (n > 0 ? "up" : n < 0 ? "down" : "");
  // 같은 방향 연속 일수 (최근 날짜부터)
  const streak = (k) => {
    const sign = Math.sign(r0[k] ?? 0);
    let n = 0;
    for (const r of rows) { if (sign && Math.sign(r[k] ?? 0) === sign) n++; else break; }
    return sign ? `${n}일 연속 순${sign > 0 ? "매수" : "매도"}` : "0";
  };
  const sum = (k, n) => rows.slice(0, n).reduce((a, r) => a + (r[k] ?? 0), 0);
  const amt = (k, n) => rows.slice(0, n).reduce((a, r) => a + (r[k] ?? 0) * (r.close ?? 0), 0);
  let both = 0;
  for (const r of rows) { if (r.foreign > 0 && r.organ > 0) both++; else break; }
  const min = (reco?.cfg?.krMinRatio ?? 2) / 100;
  const meet = r0.foreign / r0.volume >= min && r0.organ / r0.volume >= min;
  const state0 = KrFlow.finality(r0.date, Api.krMarketOpen() ? "OPEN" : "CLOSE");
  const who = [["foreign", "외국인"], ["organ", "기관"], ["individual", "개인"]];
  const d = (s) => `${Number(s.slice(4, 6))}/${Number(s.slice(6, 8))}`;
  el.innerHTML = `<div><b>${d(r0.date)}</b> <small class="${state0 === "잠정" ? "broken" : "dim"}">${state0}</small>
      <small class="dim">거래량 ${r0.volume.toLocaleString("ko-KR")}주</small></div>
    ${who.map(([k, name]) => `<div class="krf-row"><b>${name}</b>
      <span class="${cls(r0[k])}">${shares(r0[k])} <small class="dim">(거래량의 ${((r0[k] ?? 0) / r0.volume * 100).toFixed(1)}%)</small></span>
      <small>${streak(k)}${k !== "individual" ? ` · 5일 ${eok(amt(k, 5))} · 20일 ${eok(amt(k, rows.length))}` : ""}</small></div>`).join("")}
    <div><b>외국인·기관 함께 순매수</b> ${both}일 연속
      <small>${meet ? "✓" : "✗"} 추천 탭 '국내 수급' 조건 (각각 그날 거래량의 ${(min * 100).toFixed(0)}% 이상)</small></div>
    <details><summary class="dim">최근 10일</summary><table><thead><tr><th>날짜</th><th>종가</th><th>외국인</th><th>기관</th><th>개인</th></tr></thead><tbody>
      ${rows.slice(0, 10).map((r) => `<tr><td>${d(r.date)}</td><td>${r.close?.toLocaleString("ko-KR") ?? "-"}</td>
        ${["foreign", "organ", "individual"].map((k) => `<td class="${cls(r[k])}">${r[k] == null ? "-" : (r[k] / 1000).toLocaleString("ko-KR", { maximumFractionDigits: 0 })}</td>`).join("")}</tr>`).join("")}
    </tbody></table><small class="dim">단위 천 주</small></details>
    <small class="note">기관 = 연기금 포함 합계 (네이버는 연기금 구분 없음). 금액은 수량 × 그날 종가로 낸 대략값.
      최근 날짜가 오늘이고 장중(또는 18시 전)이면 '잠정'.</small>`;
}

// ---------- 주식: 연간 실적 (금융위원회 요약 재무정보, 글로만) ----------
// 사업보고서 기준이라 1년에 한 번 바뀐다 (예: 2026년분은 2027년 4월경). 종목을 열 때 한 번 받는다.
let fin = { code: null, data: null, error: null };
async function loadFinPanel() {
  if (!isStock()) return;
  const code = state.market.slice(4);
  if (fin.code === code && (fin.data || fin.error)) { renderFinPanel(); return; }
  fin = { code, data: null, error: null };
  renderFinPanel();
  try { fin.data = await Api.getKrFinance(code); } catch (e) { fin.error = e.message; }
  if (fin.code === code) renderFinPanel();
}
function renderFinPanel() {
  const el = $("fin-text");
  if (!isStock()) { el.innerHTML = ""; return; }
  if (fin.code !== state.market.slice(4) || (!fin.data && !fin.error)) { el.innerHTML = `<small class="note">불러오는 중…</small>`; return; }
  if (fin.error) { el.innerHTML = `<small class="note">조회 실패: ${fin.error}</small>`; return; }
  const ys = fin.data.years.filter((y) => y.con || y.sep);
  if (!ys.length) { el.innerHTML = `<small class="note">재무 자료 없음</small>`; return; }
  const useCon = ys.some((y) => y.con?.sale != null); // 연결이 있으면 연결, 없으면 별도
  const get = (y) => (useCon ? y.con : y.sep) ?? {};
  const asc = ys.slice().reverse(); // 오래된 해 → 최근 해
  const jo = (v) => (v == null ? "-" : Math.abs(v) >= 1e12 ? `${(v / 1e12).toFixed(1)}조` : `${Math.round(v / 1e8).toLocaleString("ko-KR")}억`);
  const chg = (a, b) => (a == null || b == null || b <= 0 ? "" : ` <small class="${a >= b ? "up" : "down"}">${a >= b ? "+" : ""}${((a / b - 1) * 100).toFixed(0)}%</small>`);
  const row = (name, k) => `<tr><td>${name}</td>${asc.map((y, i) => `<td>${jo(get(y)[k])}${i ? chg(get(y)[k], get(asc[i - 1])[k]) : ""}</td>`).join("")}</tr>`;
  const last = get(ys[0]);
  const margin = last.sale ? (last.op / last.sale) * 100 : null;
  el.innerHTML = `<table><thead><tr><th>${useCon ? "연결" : "별도"}</th>${asc.map((y) => `<th>${y.year}</th>`).join("")}</tr></thead><tbody>
      ${row("매출", "sale")}${row("영업이익", "op")}${row("순이익", "net")}</tbody></table>
    <div class="krf-row"><b>${ys[0].year}</b><span>영업이익률 ${margin == null ? "-" : `${margin.toFixed(1)}%`}
      · 부채비율 ${last.debtRatio == null ? "-" : `${last.debtRatio.toFixed(0)}%`}</span></div>
    <small class="note">사업연도(연간) 기준 · 옆 %는 전년 대비. 1년에 한 번 나오는 느린 자료라 분기 실적은 아닙니다.</small>`;
}

// ---------- 주식 목록 (네이버) ----------
// 코스피·코스닥 각각 시가총액 상위 100 (ETF 제외). 장중에는 30초마다 현재가를 다시 받는다.
const STOCK_POLL_MS = 30000;
let stockBusy = false, stockAt = 0;
async function loadStocks(force = false) {
  if (stockBusy || document.hidden) return;
  const need = state.asset === "stock" || isStock();
  if (!need || (!force && state.stocks.length && (!Api.krMarketOpen() || Date.now() - stockAt < STOCK_POLL_MS))) return;
  stockBusy = true;
  try {
    const list = [];
    for (const kr of ["KOSPI", "KOSDAQ"]) {
      const r = await Api.getKrStocks(kr, 100);
      for (const s of r.stocks) {
        const market = `KRX-${s.code}`;
        list.push({ market, korean_name: s.name, kr });
        state.tickers.set(market, { market, price: s.price, changeRate: s.changeRate, value24h: s.value });
      }
    }
    state.stocks = list;
    stockAt = Date.now();
    if (isStock() && !list.some((m) => m.market === state.market)) await loadStockBasic(state.market);
    renderList();
    updateHeader();
    renderSummary();
  } catch (e) {
    setStatus(`주식 목록: ${e.message}`, true);
  } finally {
    stockBusy = false;
  }
}
setInterval(loadStocks, 5000); // 실제 조회는 위 조건(30초, 장중)일 때만

// 목록 밖 종목(검색·즐겨찾기)의 현재가·등락률
async function loadStockBasic(market) {
  if (state.stocks.some((m) => m.market === market) && state.tickers.has(market)) return;
  try {
    const b = await Api.getKrBasic(market);
    state.tickers.set(market, { market, price: b.price, changeRate: b.changeRate, value24h: 0 });
    if (!marketInfo(market)) state.stockInfo.set(market, { market, korean_name: b.name, kr: b.kr });
    rememberStock(market);
    updateHeader();
    renderSummary();
  } catch { /* 다음 갱신 때 */ }
}

$("assets").addEventListener("click", (e) => {
  const a = e.target.closest("button")?.dataset.asset;
  if (!a || a === state.asset) return;
  state.asset = a;
  store.set("asset", a);
  state.query = "";
  $("search").value = "";
  state.searchResults = [];
  renderList();
  if (a === "stock") loadStocks(true);
});

// ---------- 조작 ----------
$("coins").addEventListener("click", (e) => {
  const li = e.target.closest("li[data-market]");
  if (!li) return;
  const market = li.dataset.market;
  if (e.target.closest(".star")) {
    state.favs.has(market) ? state.favs.delete(market) : state.favs.add(market);
    store.set("favs", [...state.favs]);
    rememberStock(market);
    renderList();
    return;
  }
  openSheet(null); // 폰: 코인을 고르면 목록 패널을 닫고 차트를 보여준다
  if (market === state.market) return;
  const wasStock = isStock();
  state.market = market;
  store.set("market", market);
  rememberStock(market);
  // 코인과 주식은 보던 봉을 따로 기억한다
  if (isStock() && !wasStock) state.unit = stockUnit();
  else if (!isStock() && wasStock) state.unit = store.get("unit", "4h");
  renderList();
  loadChart();
});

// ---------- 폰 화면 (폭 768px 미만) ----------
// 차트가 대부분을 차지하고, 코인 목록·프리셋·지표·요약은 하단 버튼으로 여는 패널에 둔다.
// 같은 화면 코드를 쓰고 배치만 바꾼다 (CSS @media + 아래 몇 줄).
const phone = window.matchMedia("(max-width: 767px)");
let sheet = null; // 열린 패널: "coins" | "summary" | "tools" | null

function placePresets() {
  // 폰에서는 헤더가 좁으므로 프리셋 버튼을 '지표·도구' 패널 안으로 옮긴다
  if (phone.matches) $("presets-slot").appendChild($("presets"));
  else $("units").after($("presets"));
}

function openSheet(name) {
  sheet = name;
  document.body.classList.toggle("sheet-coins", name === "coins");
  document.body.classList.toggle("sheet-panel", name === "summary" || name === "tools");
  for (const b of document.querySelectorAll("#mbar button")) b.classList.toggle("on", b.dataset.sheet === name);
  const panel = $("panel");
  if (name === "summary") panel.scrollTop = 0;
  if (name === "tools") panel.scrollTop = $("presets-slot").offsetTop - 8;
}

// 오른쪽 패널 탭: 지표 / 분석 / 그리기 (기기별로 마지막 탭 기억)
function setPanelTab(name) {
  for (const b of document.querySelectorAll("#ptabs button")) b.classList.toggle("on", b.dataset.ptab === name);
  for (const el of document.querySelectorAll("#panel .ptab")) el.hidden = el.dataset.ptab !== name;
  store.set("panelTab", name);
}
$("ptabs").addEventListener("click", (e) => {
  const name = e.target.closest("button")?.dataset.ptab;
  if (name) setPanelTab(name);
});
setPanelTab(store.get("panelTab", "ind"));

$("mbar").addEventListener("click", (e) => {
  const name = e.target.closest("button")?.dataset.sheet;
  if (name) openSheet(sheet === name ? null : name); // 같은 버튼을 다시 누르면 닫힌다
});
$("sheet-bg").addEventListener("click", () => openSheet(null));
$("tabs").addEventListener("click", () => openSheet(null));
$("presets").addEventListener("click", () => { if (phone.matches) openSheet(null); }); // 프리셋을 바꾸면 차트를 보여준다
phone.addEventListener("change", () => { placePresets(); openSheet(null); });
placePresets();

let searchTimer = null;
$("search").addEventListener("input", (e) => {
  state.query = e.target.value;
  renderList();
  if (state.asset !== "stock") return;
  // 주식: 목록(시가총액 상위) 밖 종목도 찾도록 네이버 검색 (입력이 멈춘 뒤 0.3초)
  clearTimeout(searchTimer);
  const q = state.query.trim();
  if (!q) { state.searchResults = []; return; }
  searchTimer = setTimeout(async () => {
    try {
      const r = await Api.searchKr(q);
      if (state.query.trim() !== q) return;
      state.searchResults = r;
      renderList();
    } catch { /* 검색 실패는 목록 안에서만 찾는다 */ }
  }, 300);
});

$("units").addEventListener("click", (e) => {
  const unit = e.target.closest("button")?.dataset.unit;
  if (!unit || unit === state.unit) return;
  state.unit = unit;
  store.set(isStock() ? "unitStock" : "unit", unit);
  loadChart();
});

// ---------- 시작 ----------
const stockUnit = () => { const u = store.get("unitStock", "1d"); return Api.STOCK_UNITS.includes(u) ? u : "1d"; };

async function start() {
  if (isStock()) state.unit = stockUnit();
  else if (!COIN_UNITS.includes(state.unit)) state.unit = "4h";
  updateHeader();
  if (state.asset === "stock" || isStock()) loadStocks(true);
  try {
    await loadMarkets();
  } catch (e) {
    setStatus(`코인 목록: ${e.message}`, true); // 목록 갱신 주기에 다시 시도한다
  }
  await loadChart();
  await pollTickers();
  setInterval(pollChart, CHART_POLL_MS);
  setInterval(pollTickers, LIST_POLL_MS);
}

start();
