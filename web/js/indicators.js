// 지표 계산은 전부 이 파일에서만 한다 — RSI, SMA(MA), VWMA, 매물대 (PC/폰 공용, 추천 기능도 여기 함수를 쓴다).
// 입력은 숫자 배열, 출력은 같은 길이의 배열. 값이 아직 없는 앞부분은 null.

const Ind = (() => {
  // RSI, Wilder 방식 (트레이딩뷰 ta.rsi와 같은 계산).
  //  - 첫 평균: 처음 period개 변화량의 단순평균
  //  - 이후: avg = (이전 avg * (period - 1) + 이번 값) / period
  function rsi(closes, period = 14) {
    const out = new Array(closes.length).fill(null);
    if (closes.length <= period) return out;

    let gain = 0, loss = 0;
    for (let i = 1; i <= period; i++) {
      const d = closes[i] - closes[i - 1];
      if (d > 0) gain += d; else loss -= d;
    }
    let avgGain = gain / period;
    let avgLoss = loss / period;
    out[period] = toRsi(avgGain, avgLoss);

    for (let i = period + 1; i < closes.length; i++) {
      const d = closes[i] - closes[i - 1];
      avgGain = (avgGain * (period - 1) + Math.max(d, 0)) / period;
      avgLoss = (avgLoss * (period - 1) + Math.max(-d, 0)) / period;
      out[i] = toRsi(avgGain, avgLoss);
    }
    return out;
  }

  function toRsi(avgGain, avgLoss) {
    if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
    return 100 - 100 / (1 + avgGain / avgLoss);
  }

  // 단순 이동평균 (MA = SMA)
  function sma(values, period) {
    const out = new Array(values.length).fill(null);
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= period) sum -= values[i - period];
      if (i >= period - 1) out[i] = sum / period;
    }
    return out;
  }

  // 거래량 가중 이동평균: sum(종가 * 거래량) / sum(거래량)
  function vwma(closes, volumes, period) {
    const out = new Array(closes.length).fill(null);
    let pv = 0, v = 0;
    for (let i = 0; i < closes.length; i++) {
      pv += closes[i] * volumes[i];
      v += volumes[i];
      if (i >= period) {
        pv -= closes[i - period] * volumes[i - period];
        v -= volumes[i - period];
      }
      if (i >= period - 1) out[i] = v > 0 ? pv / v : null;
    }
    return out;
  }

  // 매물대: 현재가 바로 위와 바로 아래의 강한 가격 구간을 1개씩 찾는다.
  //  1) 최근 lookback개 봉의 가격 범위를 bins칸으로 나눈다.
  //  2) 각 봉의 거래량을 그 봉의 저가~고가에 걸친 칸에 겹친 길이만큼 나눠 담는다.
  //  3) 평균의 strength배 이상인 칸을 '강한 칸'으로 보고, 붙어 있는 강한 칸은 한 구간으로 합친다.
  //     (너무 넓으면 가장 센 칸 중심으로 최대 3칸까지 줄인다)
  //  4) 현재가보다 완전히 위에 있는 구간 중 가장 가까운 것, 완전히 아래 있는 것 중 가장 가까운 것.
  // 반환: { above: {low, high, share} | null, below: ... }  share = 전체 거래량 중 그 구간 비율
  function volumeZones(bars, price, { lookback = 200, bins = 40, strength = 1.5 } = {}) {
    const recent = bars.slice(-lookback);
    if (recent.length < 20) return { above: null, below: null };
    let lo = Infinity, hi = -Infinity;
    for (const b of recent) { lo = Math.min(lo, b.low); hi = Math.max(hi, b.high); }
    if (!(hi > lo)) return { above: null, below: null };

    const step = (hi - lo) / bins;
    const vol = new Array(bins).fill(0);
    for (const b of recent) {
      if (b.high === b.low) {
        vol[Math.min(bins - 1, Math.floor((b.low - lo) / step))] += b.volume;
        continue;
      }
      const first = Math.max(0, Math.floor((b.low - lo) / step));
      const last = Math.min(bins - 1, Math.floor((b.high - lo) / step));
      for (let i = first; i <= last; i++) {
        const overlap = Math.min(b.high, lo + (i + 1) * step) - Math.max(b.low, lo + i * step);
        if (overlap > 0) vol[i] += b.volume * (overlap / (b.high - b.low));
      }
    }

    const total = vol.reduce((a, v) => a + v, 0);
    const threshold = (total / bins) * strength;
    const zones = [];
    for (let i = 0; i < bins; i++) {
      if (vol[i] < threshold) continue;
      const z = zones.at(-1);
      if (z && z.endBin === i - 1) { z.endBin = i; z.vol += vol[i]; }
      else zones.push({ startBin: i, endBin: i, vol: vol[i] });
    }
    // 강한 칸이 길게 이어지면 구간이 너무 넓어진다 → 가장 센 칸을 중심으로
    // 그 70% 이상인 이웃만 붙여 최대 maxBins칸으로 줄인다.
    const maxBins = 3;
    const tighten = (z) => {
      let peak = z.startBin;
      for (let i = z.startBin; i <= z.endBin; i++) if (vol[i] > vol[peak]) peak = i;
      let s = peak, e = peak;
      while (e - s + 1 < maxBins) {
        const l = s - 1 >= z.startBin ? vol[s - 1] : -1;
        const r = e + 1 <= z.endBin ? vol[e + 1] : -1;
        const best = Math.max(l, r);
        if (best < vol[peak] * 0.7) break;
        if (l >= r) s--; else e++;
      }
      let v = 0;
      for (let i = s; i <= e; i++) v += vol[i];
      return { startBin: s, endBin: e, vol: v };
    };
    const toZone = (z) => ({ low: lo + z.startBin * step, high: lo + (z.endBin + 1) * step, share: z.vol / total });
    const all = zones.map(tighten).map(toZone);
    const above = all.filter((z) => z.low > price).sort((a, b) => a.low - b.low)[0] ?? null;
    const below = all.filter((z) => z.high < price).sort((a, b) => b.high - a.high)[0] ?? null;
    return { above, below };
  }

  // 배열의 마지막 값과, 그보다 back칸 앞의 값으로 본 변화율 (기울기). 0.01 = +1%
  function slope(values, back = 5) {
    const n = values.length - 1;
    const now = values[n], before = values[n - back];
    if (now == null || before == null || before === 0) return null;
    return (now - before) / before;
  }

  // 직전 마감된 봉의 거래량이 그 앞 period개 봉 평균의 몇 배인지 (진행 중인 봉은 제외)
  function volumeRatio(volumes, period = 20) {
    const n = volumes.length - 2; // 마지막(진행 중) 봉 제외
    if (n - period < 0) return null;
    let sum = 0;
    for (let i = n - period; i < n; i++) sum += volumes[i];
    const avg = sum / period;
    return avg > 0 ? volumes[n] / avg : null;
  }

  // 스윙 고점/저점. 좌우 n개 봉보다 높은(낮은) 봉.
  //  - 왼쪽 n개보다는 반드시 높고(낮고), 오른쪽 봉들보다는 같거나 높다(낮다).
  //  - 오른쪽에 n개 봉이 다 지나야 '확정'. 오른쪽 봉이 1~n-1개뿐이면 '미확정'(아직 바뀔 수 있음).
  // 반환: [{ i, type: "H" | "L", price, confirmed }] (시간 순)
  function swings(bars, n = 5) {
    const out = [];
    for (let i = n; i < bars.length - 1; i++) {
      const right = Math.min(n, bars.length - 1 - i);
      let isH = true, isL = true;
      for (let k = 1; k <= n && (isH || isL); k++) {
        if (bars[i - k].high >= bars[i].high) isH = false;
        if (bars[i - k].low <= bars[i].low) isL = false;
      }
      for (let k = 1; k <= right && (isH || isL); k++) {
        if (bars[i + k].high > bars[i].high) isH = false;
        if (bars[i + k].low < bars[i].low) isL = false;
      }
      const confirmed = right === n;
      if (isH) out.push({ i, type: "H", price: bars[i].high, confirmed });
      if (isL) out.push({ i, type: "L", price: bars[i].low, confirmed });
    }
    return out;
  }

  return { rsi, sma, vwma, volumeZones, slope, volumeRatio, swings };
})();
