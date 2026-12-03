// 데이터 요청은 전부 이 파일에서만 한다.
// PC/폰 차이도 여기서만 처리한다.
//  - PC: 같은 주소의 FastAPI 서버(/api/...)를 거친다.
//  - 폰: (1-1단계에서) CapacitorHttp로 업비트를 직접 부른다. 브라우저 fetch로 업비트 직접 호출 금지.

const Api = (() => {
  const PER_REQUEST = 200; // 업비트 요청당 최대 캔들 수

  async function get(path, params = {}) {
    const q = new URLSearchParams(params);
    const r = await fetch(`/api/${path}?${q}`);
    if (!r.ok) throw new Error(`조회 실패 (${r.status}): ${await r.text()}`);
    return r.json();
  }

  // KRW 마켓 목록: [{ market, korean_name, english_name }]
  async function getMarkets() {
    return get("markets");
  }

  // 현재가: [{ market, price, changeRate, value24h }]
  async function getTickers(markets) {
    const rows = await get("tickers", { markets: markets.join(",") });
    return rows.map((t) => ({
      market: t.market,
      price: t.trade_price,
      changeRate: t.signed_change_rate, // 전일 종가 대비 (0.012 = +1.2%)
      value24h: t.acc_trade_price_24h,
    }));
  }

  // 최근 count개(200 이하). 결과는 오래된 것 -> 최신 순.
  async function getRecentCandles(market, unit, count) {
    const page = await get("candles", { market, unit, count: String(count) });
    return page.map(toBar).sort((a, b) => a.time - b.time);
  }

  // 특정 시각(toMs, 실제 시각 ms) 이전의 count개(200 이하). 결과는 오래된 것 -> 최신 순.
  async function getCandlesBefore(market, unit, count, toMs) {
    const to = new Date(toMs).toISOString().slice(0, 19) + "Z";
    const page = await get("candles", { market, unit, count: String(count), to });
    return page.map(toBar).sort((a, b) => a.time - b.time);
  }

  // total개를 200개씩 나눠 받아 이어 붙인다. 결과는 오래된 것 -> 최신 순.
  async function getCandles(market, unit, total = 600) {
    const byTime = new Map();
    let to = null;
    while (byTime.size < total) {
      const need = Math.min(PER_REQUEST, total - byTime.size);
      const params = { market, unit, count: String(need) };
      if (to) params.to = to;
      const page = await get("candles", params);
      if (!page.length) break;
      for (const c of page) byTime.set(c.candle_date_time_utc, c);
      // 업비트는 최신 -> 과거 순으로 준다. 가장 오래된 봉 시각이 다음 요청의 끝(제외).
      to = page[page.length - 1].candle_date_time_utc + "Z";
      if (page.length < need) break; // 상장 초기까지 다 받음
    }
    return [...byTime.values()].map(toBar).sort((a, b) => a.time - b.time);
  }

  // 차트는 UTC로 그리므로, 한국 시간 문자열을 그대로 UTC처럼 넣어 한국 시간으로 보이게 한다.
  function toBar(c) {
    return {
      time: Date.parse(c.candle_date_time_kst + "Z") / 1000,
      open: c.opening_price,
      high: c.high_price,
      low: c.low_price,
      close: c.trade_price,
      volume: c.candle_acc_trade_volume,
      value: c.candle_acc_trade_price,
    };
  }

  // 차트용 time(한국 시간을 UTC처럼 넣은 초)을 실제 시각(ms)으로
  const barStartMs = (bar) => (bar.time - 9 * 3600) * 1000;

  return { getMarkets, getTickers, getCandles, getRecentCandles, getCandlesBefore, barStartMs };
})();
