// 1단계: 코인 하나(KRW-BTC, 4시간)의 캔들 차트만 표시한다.

const MARKET = "KRW-BTC";
const UNIT = "4h";

const statusEl = document.getElementById("status");

const chart = LightweightCharts.createChart(document.getElementById("chart"), {
  autoSize: true,
  layout: { background: { color: "#0f1115" }, textColor: "#aab1bb" },
  grid: {
    vertLines: { color: "#1a1d24" },
    horzLines: { color: "#1a1d24" },
  },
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
  priceFormat: { type: "price", precision: 0, minMove: 1 },
});

async function load() {
  try {
    const bars = await Api.getCandles(MARKET, UNIT, 600);
    candles.setData(bars);
    chart.timeScale().setVisibleLogicalRange({ from: bars.length - 150, to: bars.length + 3 });
    const now = new Date().toLocaleTimeString("ko-KR");
    statusEl.textContent = `캔들 ${bars.length}개 · 기준 ${now}`;
    statusEl.classList.remove("error");
  } catch (e) {
    statusEl.textContent = e.message;
    statusEl.classList.add("error");
  }
}

load();
