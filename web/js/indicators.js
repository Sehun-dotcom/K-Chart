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

  // ATR (평균 변동폭), Wilder 방식. TR = max(고가-저가, |고가-전 종가|, |저가-전 종가|)
  function atr(bars, period = 14) {
    const out = new Array(bars.length).fill(null);
    if (bars.length <= period) return out;
    const tr = bars.map((b, i) => (i === 0 ? b.high - b.low
      : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close))));
    let a = 0;
    for (let i = 1; i <= period; i++) a += tr[i];
    a /= period;
    out[period] = a;
    for (let i = period + 1; i < bars.length; i++) { a = (a * (period - 1) + tr[i]) / period; out[i] = a; }
    return out;
  }

  // ---------- 시간대별 돌파 강도 ----------
  // 한 시간대(봉 목록)에서 최근 돌파 1개와 그 강도. 마감된 봉만 (마지막 봉은 진행 중으로 제외).
  //  돌파: 종가 > 직전 lookback봉 최고가 (위) / 종가 < 직전 lookback봉 최저가 (아래)
  //  최근 recent봉 안의 가장 최근 돌파를 본다.
  //  강도 (각 1점): 폭 ≥ ATR×0.5 / 거래량 ≥ 직전 lookback봉 평균×1.5 / 봉 위쪽(아래 이탈은 아래쪽) 30% 안에서 마감 /
  //               그 뒤 지금까지 기준선 밖에 머무름 (진행 중 봉 종가 포함)
  // 반환: { dir: null, ... 기준선까지 거리 } 또는 { dir: "up" | "down", ago, level, widthAtr, widthPct, volX, closePos, held, score, checks }
  function breakout(bars, { lookback = 20, recent = 10, minAtr = 0.5, minVol = 1.5, pos = 0.3 } = {}) {
    const last = bars.length - 2; // 마지막 마감 봉
    if (last < lookback + 15) return { dir: null, reason: "봉 부족" };
    const at = atr(bars, 14);
    const range = (i) => {
      let hi = -Infinity, lo = Infinity, vol = 0;
      for (let k = i - lookback; k < i; k++) { hi = Math.max(hi, bars[k].high); lo = Math.min(lo, bars[k].low); vol += bars[k].volume; }
      return { hi, lo, avgVol: vol / lookback };
    };
    for (let i = last; i > last - recent && i >= lookback; i--) {
      const b = bars[i], r = range(i);
      const dir = b.close > r.hi ? "up" : b.close < r.lo ? "down" : null;
      if (!dir) continue;
      const level = dir === "up" ? r.hi : r.lo;
      const width = Math.abs(b.close - level);
      const span = b.high - b.low;
      const closePos = span > 0 ? (b.close - b.low) / span : 0.5; // 0 = 저가에서 마감, 1 = 고가에서 마감
      let held = true;
      for (let k = i + 1; k < bars.length; k++) {
        if (dir === "up" ? bars[k].close <= level : bars[k].close >= level) { held = false; break; }
      }
      const checks = {
        width: at[i] != null && width >= at[i] * minAtr,
        volume: r.avgVol > 0 && b.volume / r.avgVol >= minVol,
        close: dir === "up" ? closePos >= 1 - pos : closePos <= pos,
        held,
      };
      return { dir, ago: bars.length - 1 - i, i, level, close: b.close,
        widthAtr: at[i] ? width / at[i] : null, widthPct: width / level,
        volX: r.avgVol > 0 ? b.volume / r.avgVol : null, closePos, held, checks,
        score: Object.values(checks).filter(Boolean).length };
    }
    // 돌파 없음: 지금 종가에서 직전 lookback봉 고가/저가까지 거리
    const r = range(last + 1);
    const price = bars.at(-1).close;
    return { dir: null, hi: r.hi, lo: r.lo, toHi: r.hi / price - 1, toLo: r.lo / price - 1 };
  }

  // ---------- 매수/매도 후보 (타점) ----------
  // 이 앱의 기존 규칙을 봉 단위 신호로 옮긴 것. 모두 '후보'이며 매수/매도를 권하는 것이 아니다.
  // 마감된 봉만 본다 (마지막 봉은 진행 중이라 제외). 같은 봉에 여러 개가 나올 수 있다.
  //  매수 · 추세 진입: 종가가 MA50 위로 올라섬 + MA50 상승 중(5봉 전보다 높음) + 종가 > VWMA100 + RSI < rsiHigh
  //  매수 · 과매도 반등: RSI가 rsiLow 아래에 있다가 rsiLow 이상으로 올라섬
  //  매도 · 추세 이탈: 종가가 MA50 아래로 내려감
  //  매도 · 과열 꺾임: RSI가 rsiHigh 이상에 있다가 rsiHigh 아래로 내려옴
  // 잡음 줄이기: MA50을 넘을 때는 직전 stay봉이 모두 반대쪽에 있었어야 하고,
  //            같은 종류의 후보는 cooldown봉 안에 다시 내지 않는다.
  // 반환: [{ i, side: "buy" | "sell", kind, name, reason, price }] (시간 순)
  function signals(bars, { rsiLow = 30, rsiHigh = 70, stay = 3, cooldown = 10 } = {}) {
    const closes = bars.map((b) => b.close), vols = bars.map((b) => b.volume);
    const ma = sma(closes, 50), vw = vwma(closes, vols, 100), r = rsi(closes, 14);
    const raw = [];
    const out = raw;
    const f1 = (x) => x.toFixed(1);
    // 직전 stay봉이 모두 MA50 아래(below=true) 또는 위에 있었는지
    const stayed = (i, below) => {
      for (let k = 1; k <= stay; k++) {
        if (ma[i - k] == null) return false;
        if (below ? closes[i - k] > ma[i - k] : closes[i - k] < ma[i - k]) return false;
      }
      return true;
    };
    for (let i = Math.max(5, stay); i <= bars.length - 2; i++) {
      const c = closes[i];
      if (ma[i] != null && ma[i - 1] != null) {
        if (stayed(i, true) && c > ma[i]) {
          const rising = ma[i - 5] != null && ma[i] > ma[i - 5];
          if (rising && vw[i] != null && c > vw[i] && r[i] != null && r[i] < rsiHigh) {
            out.push({ i, side: "buy", kind: "trend", name: "추세 진입", price: c,
              reason: `종가가 MA50 위로 (MA50 상승 중, 종가 > VWMA100, RSI ${f1(r[i])})`, ma50: ma[i] });
          }
        }
        if (stayed(i, false) && c < ma[i]) {
          out.push({ i, side: "sell", kind: "trendOut", name: "추세 이탈", price: c,
            reason: "종가가 MA50 아래로", ma50: ma[i] });
        }
      }
      if (r[i] != null && r[i - 1] != null) {
        if (r[i - 1] < rsiLow && r[i] >= rsiLow) {
          out.push({ i, side: "buy", kind: "oversold", name: "과매도 반등", price: c,
            reason: `RSI ${f1(r[i - 1])} → ${f1(r[i])} (${rsiLow} 위로)` });
        }
        if (r[i - 1] >= rsiHigh && r[i] < rsiHigh) {
          out.push({ i, side: "sell", kind: "overheat", name: "과열 꺾임", price: c,
            reason: `RSI ${f1(r[i - 1])} → ${f1(r[i])} (${rsiHigh} 아래로)` });
        }
      }
    }
    // 같은 종류는 cooldown봉 안에 다시 내지 않는다
    const lastAt = {};
    return raw.filter((s) => {
      if (lastAt[s.kind] != null && s.i - lastAt[s.kind] < cooldown) return false;
      lastAt[s.kind] = s.i;
      return true;
    });
  }

  // ---------- 차트 패턴 (11단계) ----------
  // 선은 { ia, pa, ib, pb }: 봉 위치 ia의 가격 pa와 ib의 가격 pb를 잇는 직선.
  const lineAt = (L, i) => L.pa + ((L.pb - L.pa) * (i - L.ia)) / (L.ib - L.ia);

  const PATTERN_NAMES = {
    asc_tri: "상승 삼각형", desc_tri: "하락 삼각형", sym_tri: "대칭 삼각형",
    rising_wedge: "상승 웨지(쐐기)", falling_wedge: "하락 웨지(쐐기)",
    bull_flag: "상승 플래그(깃발)", bear_flag: "하락 플래그(깃발)", box: "박스(직사각형)",
  };
  // 보통 예상하는 돌파 방향. both = 방향 미정 (돌파하는 쪽을 따른다)
  const PATTERN_BIAS = {
    asc_tri: "up", desc_tri: "down", sym_tri: "both", rising_wedge: "down", falling_wedge: "up",
    bull_flag: "up", bear_flag: "down", box: "both",
  };

  // 위 선(upper)과 아래 선(lower)의 모양으로 패턴을 판정한다.
  //  - 기울기는 '패턴 높이 대비 얼마나 움직였나'로 본다. 25% 미만이면 평평.
  //  - 폭이 20% 넘게 좁아지면 수렴(삼각형·웨지), 20% 안이면 평행(박스·플래그).
  //  - 플래그는 시작 전 poleBars개 봉 안에 패턴 높이의 1.5배 이상 급하게 움직인 깃대가 있어야 한다.
  //  - 마지막 봉은 진행 중으로 보고, 돌파 여부는 마감된 봉 종가로만 판단한다.
  // 반환: { type: null, reason, upper, lower } 또는 { type, name, bias, dir, ... 가격들 }
  // 검증용 후보 매수 규칙 (유명한 공개 기법). 차트 화살표(signals)와 따로 두고 [검증]에서만 비교한다. 마감 봉만.
  //  - vwmaPull (불장단타왕식): MA50 > MA200, MA50 상승(5봉 전 대비), 직전 3봉 종가가 VWMA100 위 →
  //    이번 봉 저가가 VWMA100에 닿고(0.3% 안) 종가는 VWMA100 위 (눌림 지지)
  //  - rsi2 (래리 코너스): 종가 > SMA200, RSI(2) < 10 (상승 추세 속 짧은 과매도)
  //  - donchian (터틀): 종가가 직전 20봉 최고가 위로 처음 마감
  function candidateSignals(bars, { cooldown = 10, touch = 0.003 } = {}) {
    const closes = bars.map((b) => b.close), vols = bars.map((b) => b.volume);
    const ma50 = sma(closes, 50), ma200 = sma(closes, 200), vw = vwma(closes, vols, 100), r2 = rsi(closes, 2);
    const raw = [];
    for (let i = 21; i <= bars.length - 2; i++) {
      const b = bars[i], c = b.close;
      if (ma50[i] != null && ma200[i] != null && ma50[i - 5] != null && vw[i] != null && vw[i - 3] != null
        && ma50[i] > ma200[i] && ma50[i] > ma50[i - 5]
        && [1, 2, 3].every((k) => closes[i - k] > vw[i - k])
        && b.low <= vw[i] * (1 + touch) && c > vw[i]) {
        raw.push({ i, side: "buy", kind: "vwmaPull", name: "VWMA 눌림", price: c,
          reason: `MA50 > MA200, VWMA100(${vw[i].toFixed(2)})에 닿고 위에서 마감` });
      }
      if (ma200[i] != null && r2[i] != null && c > ma200[i] && r2[i] < 10) {
        raw.push({ i, side: "buy", kind: "rsi2", name: "RSI(2) 눌림", price: c,
          reason: `종가 > SMA200, RSI(2) ${r2[i].toFixed(1)}` });
      }
      let hi = -Infinity, hiPrev = -Infinity;
      for (let k = i - 20; k < i; k++) hi = Math.max(hi, bars[k].high);
      for (let k = i - 21; k < i - 1; k++) hiPrev = Math.max(hiPrev, bars[k].high);
      if (c > hi && !(closes[i - 1] > hiPrev)) {
        raw.push({ i, side: "buy", kind: "donchian", name: "20봉 돌파", price: c, reason: `종가 > 직전 20봉 최고가 ${hi.toLocaleString("ko-KR")}` });
      }
    }
    const lastAt = {};
    return raw.filter((s) => {
      if (lastAt[s.kind] != null && s.i - lastAt[s.kind] < cooldown) return false;
      lastAt[s.kind] = s.i;
      return true;
    });
  }

  // 추세 상태 (위치별): up = 종가 > MA50, MA50 상승(5봉 전 대비) / aligned = up + 종가 > VWMA100
  function trendState(bars) {
    const c = bars.map((b) => b.close), v = bars.map((b) => b.volume);
    const ma = sma(c, 50), vw = vwma(c, v, 100);
    return {
      bars,
      up: (j) => j >= 5 && ma[j] != null && ma[j - 5] != null && c[j] > ma[j] && ma[j] > ma[j - 5],
      aligned: (j) => j >= 5 && ma[j] != null && ma[j - 5] != null && vw[j] != null && c[j] > ma[j] && ma[j] > ma[j - 5] && c[j] > vw[j],
    };
  }

  // 다른 봉 목록에서 '시각 endSec 이전에 마감된 마지막 봉' 위치 (봉 시작 시각 + 봉 길이 <= endSec)
  function lastClosedBefore(bars, len, endSec) {
    let lo = 0, hi = bars.length - 1, ans = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (bars[m].time + len <= endSec) { ans = m; lo = m + 1; } else hi = m - 1;
    }
    return ans;
  }

  // 돌파 정렬 (조합 후보): 검증에서 주식·코인 4시간 모두 앞·뒤 개선된 조건만 묶음
  //  20봉 돌파(터틀) + 시장 상승(BTC 4시간 / 지수 일봉) + 상위 봉 상승 정렬 + 거래량 >= 평균 x volBoost + 위 매물대 여유
  //  ctx: { unitLen(초), mkt: {bars, len} (없으면 판정 안 함), htf: {bars, len} 또는 null(해당 없음) }
  function comboBreakout(bars, ctx, { volBoost = 1.5, zoneRoomPct = 3, cooldown = 10 } = {}) {
    if (!ctx?.mkt?.bars?.length || ctx.htf === undefined) return [];
    const mt = trendState(ctx.mkt.bars), ht = ctx.htf ? trendState(ctx.htf.bars) : null;
    const vols = bars.map((b) => b.volume);
    const out = [];
    let last = -Infinity;
    for (const d of candidateSignals(bars, { cooldown: 0 }).filter((x) => x.kind === "donchian")) {
      const i = d.i;
      if (i - last < cooldown || i < 20) continue;
      let avg = 0;
      for (let k = i - 20; k < i; k++) avg += vols[k];
      avg /= 20;
      if (!(avg > 0 && vols[i] >= avg * volBoost)) continue;
      const endSec = bars[i].time + ctx.unitLen;
      const jm = lastClosedBefore(mt.bars, ctx.mkt.len, endSec);
      if (!(jm >= 0 && mt.up(jm))) continue;
      if (ht) { const jh = lastClosedBefore(ht.bars, ctx.htf.len, endSec); if (!(jh >= 0 && ht.aligned(jh))) continue; }
      const zone = volumeZones(bars.slice(0, i + 1), d.price).above;
      const room = zone ? (zone.low / d.price - 1) * 100 : null;
      if (room != null && room < zoneRoomPct) continue;
      last = i;
      out.push({ i, side: "buy", kind: "combo", name: "돌파 정렬 (조합)", price: d.price,
        reason: `${d.reason} · 거래량 ${(vols[i] / avg).toFixed(1)}배 · 시장 상승${ht ? " · 상위 봉 정렬" : ""}`
          + ` · 위 매물대 ${room == null ? "없음" : `${room.toFixed(1)}% 위`}` });
    }
    return out;
  }

  function classifyPattern(bars, upper, lower, { poleBars = 30, flat = 0.25, conv = 0.8 } = {}) {
    const none = (reason) => ({ type: null, reason, upper, lower });
    const cur = bars.length - 1, lastClosed = cur - 1;
    if (!(upper.ia < upper.ib && lower.ia < lower.ib)) return none("기준점 순서가 맞지 않음");
    const s = Math.min(upper.ia, lower.ia), e = Math.max(upper.ib, lower.ib);
    if (e - s < 6) return none("패턴이 너무 짧음");
    const wS = lineAt(upper, s) - lineAt(lower, s), wE = lineAt(upper, e) - lineAt(lower, e);
    if (!(wS > 0 && wE > 0)) return none("위 선이 아래 선보다 낮음");

    // 시작~마지막 기준점 사이의 종가가 두 선 안(폭의 15% 여유)에 들어와야 한다
    let outside = 0;
    for (let i = s; i <= e; i++) {
      const u = lineAt(upper, i), l = lineAt(lower, i), tol = 0.15 * Math.max(u - l, 0);
      if (bars[i].close > u + tol || bars[i].close < l - tol) outside++;
    }
    if (outside > Math.max(2, (e - s + 1) * 0.1)) return none("가격이 두 선 밖으로 많이 벗어남");

    const height = Math.max(wS, wE);
    const du = (lineAt(upper, e) - lineAt(upper, s)) / height;
    const dl = (lineAt(lower, e) - lineAt(lower, s)) / height;
    const upFlat = Math.abs(du) < flat, loFlat = Math.abs(dl) < flat;
    const ratio = wE / wS;

    let type = null, pole = null;
    if (upFlat && loFlat) type = "box";
    else if (ratio < conv) {
      if (upFlat && dl > 0) type = "asc_tri";
      else if (loFlat && du < 0) type = "desc_tri";
      else if (du < 0 && dl > 0) type = "sym_tri";
      else if (du > 0 && dl > 0) type = "rising_wedge";
      else if (du < 0 && dl < 0) type = "falling_wedge";
    } else if (Math.abs(ratio - 1) <= 1 - conv) {
      const from = Math.max(0, s - poleBars);
      if (du < 0 && dl < 0) { // 아래로 기운 평행 채널 + 앞선 급상승 = 상승 플래그
        let lo = Infinity;
        for (let i = from; i < s; i++) lo = Math.min(lo, bars[i].low);
        const len = lineAt(upper, s) - lo;
        if (len >= 1.5 * height) { type = "bull_flag"; pole = len; }
      } else if (du > 0 && dl > 0) { // 위로 기운 평행 채널 + 앞선 급하락 = 하락 플래그
        let hi = -Infinity;
        for (let i = from; i < s; i++) hi = Math.max(hi, bars[i].high);
        const len = hi - lineAt(lower, s);
        if (len >= 1.5 * height) { type = "bear_flag"; pole = len; }
      }
    }
    if (!type) return none(ratio > 1 / conv ? "폭이 넓어지는 모양 (대상 아님)" : "대상 패턴과 모양이 맞지 않음");

    // 꼭짓점: 두 선이 만나는 봉 위치 (수렴할 때만)
    const apex = ratio < 1 ? s + (wS * (e - s)) / (wS - wE) : null;

    // 돌파: 마지막 기준점 뒤 마감 봉 중 처음으로 선 밖에서 마감한 봉
    let breakout = null;
    for (let i = e + 1; i <= lastClosed; i++) {
      if (apex != null && i >= apex) break;
      const c = bars[i].close;
      if (c > lineAt(upper, i)) { breakout = { dir: "up", i }; break; }
      if (c < lineAt(lower, i)) { breakout = { dir: "down", i }; break; }
    }
    if (!breakout && apex != null && cur >= apex) return none("돌파 없이 꼭짓점을 지남");
    if (breakout) Object.assign(breakout, { ago: cur - breakout.i, close: bars[breakout.i].close });

    const bias = PATTERN_BIAS[type];
    const dir = breakout?.dir ?? (bias === "both" ? null : bias);
    const move = pole ?? height; // 목표가 거리: 패턴 높이 (플래그는 깃대 길이)
    const at = breakout ? breakout.i : cur; // 돌파했으면 돌파한 봉 기준, 아니면 지금 기준
    const scenario = (d) => {
      const brk = d === "up" ? lineAt(upper, at) : lineAt(lower, at);
      const inv = d === "up" ? lineAt(lower, at) : lineAt(upper, at);
      return { dir: d, breakoutPrice: brk, invalid: inv, target: d === "up" ? brk + move : brk - move };
    };
    return {
      type, name: PATTERN_NAMES[type], bias, dir, upper, lower, start: s, end: e,
      height, pole, move, apex, remain: apex == null ? null : Math.max(0, Math.round(apex - cur)),
      breakout,
      upperNow: lineAt(upper, cur), lowerNow: lineAt(lower, cur),
      scenarios: dir ? [scenario(dir)] : [scenario("up"), scenario("down")],
    };
  }

  // 가장 최근 패턴 1개. 확정된 스윙 고점 2개로 위 선, 저점 2개로 아래 선을 긋고 판정한다.
  // 가장 최근 점들부터 시도하고, 안 맞으면 한 점 더 앞의 점으로 조금 길게 다시 본다.
  function chartPattern(bars, n = 5) {
    const sw = swings(bars, n).filter((s) => s.confirmed);
    const H = sw.filter((s) => s.type === "H"), L = sw.filter((s) => s.type === "L");
    if (H.length < 2 || L.length < 2) return { type: null, reason: "확정된 고점·저점이 2개씩 안 됨" };
    const mk = (a, b) => ({ ia: a.i, pa: a.price, ib: b.i, pb: b.price });
    const tries = [[2, 2], [3, 2], [2, 3], [3, 3]];
    let first = null;
    for (const [h, l] of tries) {
      if (H.length < h || L.length < l) continue;
      const upper = mk(H.at(-h), H.at(-1)), lower = mk(L.at(-l), L.at(-1));
      // 위 선과 아래 선이 같은 기간에 걸쳐 있어야 한다
      if (Math.max(upper.ia, lower.ia) >= Math.min(upper.ib, lower.ib)) continue;
      const r = classifyPattern(bars, upper, lower);
      if (r.type) return r;
      first ??= r;
    }
    return first ?? { type: null, reason: "고점 선과 저점 선의 기간이 겹치지 않음" };
  }

  // ---------- ABC (12단계) ----------
  // 세 점 A, B, C: A→B 한 번 움직이고, B→C 일부 되돌린 뒤, C에서 AB와 같은 길이(1.0, 1.618)만큼 간다고 보는 목표가.
  //  - 상승 ABC: A 저점 → B 고점 → C 저점 (C > A). 하락 ABC: A 고점 → B 저점 → C 고점 (C < A).
  //  - B 되돌림 비율 = BC 길이 / AB 길이. 100% 이상(C가 A를 넘음)이면 ABC가 아니다.
  //  - 무효 가격 = A. C 뒤 마감 봉 종가가 A를 넘어 이탈하면 무효.
  //  - 목표가 도달은 C 뒤 마감 봉의 고가(하락은 저가)가 닿았는지로 본다.
  // 점은 { i, p } (봉 위치, 가격). 반환: { type: null, reason } 또는 { dir, A, B, C, retrace, t1, t1618, ... }
  function abcFrom(bars, A, B, C) {
    const none = (reason) => ({ type: null, reason, A, B, C });
    if (!(A.i < B.i && B.i < C.i)) return none("A → B → C 시간 순서가 아님");
    const dir = B.p > A.p ? "up" : "down";
    const sign = dir === "up" ? 1 : -1;
    if (sign * (B.p - C.p) <= 0) return none("C가 B 쪽으로 되돌리지 않음");
    const ab = Math.abs(B.p - A.p), bc = Math.abs(B.p - C.p);
    const retrace = bc / ab;
    if (retrace >= 1) return none(`C가 A를 넘어 되돌림 (${(retrace * 100).toFixed(0)}%)`);

    const t1 = C.p + sign * ab, t1618 = C.p + sign * ab * 1.618;
    const lastClosed = bars.length - 2;
    let invalidated = null, reached1 = null, reached1618 = null;
    for (let i = C.i + 1; i <= lastClosed; i++) {
      const b = bars[i];
      const ext = dir === "up" ? b.high : b.low;
      if (!reached1 && sign * (ext - t1) >= 0) reached1 = i;
      if (!reached1618 && sign * (ext - t1618) >= 0) reached1618 = i;
      if (sign * (b.close - A.p) < 0) { invalidated = i; break; }
    }
    return { type: "abc", dir, A, B, C, retrace, t1, t1618, invalid: A.p,
      reached1, reached1618, invalidated };
  }

  // 가장 최근 ABC 1개: 확정된 스윙 점을 고점/저점이 번갈아 나오게 정리한 뒤 마지막 세 점.
  // (같은 종류가 연달아 나오면 더 높은 고점 / 더 낮은 저점 하나만 남긴다)
  function altSwings(bars, n) {
    const alt = [];
    for (const s of swings(bars, n).filter((x) => x.confirmed)) {
      const last = alt.at(-1);
      if (last && last.type === s.type) {
        if (s.type === "H" ? s.price >= last.price : s.price <= last.price) alt[alt.length - 1] = s;
      } else alt.push(s);
    }
    return alt;
  }

  function abc(bars, n = 5) {
    const alt = altSwings(bars, n);
    if (alt.length < 3) return { type: null, reason: "확정된 고점·저점이 3개 안 됨" };
    const pick = (end) => alt.slice(end - 3, end).map((s) => ({ i: s.i, p: s.price }));
    const latest = abcFrom(bars, ...pick(alt.length));
    if (latest.type || alt.length < 4) return latest;
    // 마지막 세 점에서 C가 A를 넘었다면(추세가 이어짐) 한 점 앞의 세 점이 가장 최근 ABC다
    const prev = abcFrom(bars, ...pick(alt.length - 1));
    return prev.type ? prev : latest;
  }

  // ---------- 엘리어트 파동 (13단계) ----------
  // 점 0~5 = 상승(하락) 5파의 시작과 각 파동 끝, 그 뒤 최대 3점 = 조정 A, B, C.
  // 기본 규칙 (하나라도 어긋나면 후보로 보여주지 않는다):
  //  1) 2파는 1파 시작점(0)을 넘어 되돌리지 않는다.
  //  2) 3파는 1, 3, 5파 중 가장 짧지 않다.
  //  3) 4파는 1파 가격대와 겹치지 않는다 (4파 끝이 1파 끝을 넘지 않음).
  // 점은 { i, p }. 반환: { type: null, reason, pts } 또는 { type: "elliott", dir, pts, len, ratio, abc }
  const ELLIOTT_LABELS = ["0", "1", "2", "3", "4", "5", "A", "B", "C"];

  function elliottFrom(bars, pts) {
    const none = (reason) => ({ type: null, reason, pts });
    if (pts.length < 6) return none("점이 6개 미만");
    for (let k = 1; k < pts.length; k++) if (!(pts[k - 1].i < pts[k].i)) return none("점의 시간 순서가 맞지 않음");
    const dir = pts[1].p > pts[0].p ? "up" : "down";
    const s = dir === "up" ? 1 : -1;
    // 홀수 번째(1, 3, 5파, B)는 추세 방향, 짝수 번째(2, 4파, A, C)는 반대 방향
    for (let k = 1; k < pts.length; k++) {
      const withTrend = s * (pts[k].p - pts[k - 1].p) > 0;
      if (withTrend !== (k % 2 === 1)) return none(`${ELLIOTT_LABELS[k]} 점의 방향이 맞지 않음`);
    }
    const [p0, p1, p2, p3, p4, p5] = pts.map((q) => q.p);
    const len = [Math.abs(p1 - p0), Math.abs(p3 - p2), Math.abs(p5 - p4)]; // 1, 3, 5파 길이
    if (!(s * (p2 - p0) > 0)) return none("규칙 1 위반: 2파가 1파 시작점을 넘어 되돌림");
    if (len[1] < len[0] && len[1] < len[2]) return none("규칙 2 위반: 3파가 1, 3, 5파 중 가장 짧음");
    if (!(s * (p4 - p1) > 0)) return none("규칙 3 위반: 4파가 1파 가격대와 겹침");

    const ratio = {
      w2: Math.abs(p2 - p1) / len[0], // 2파 되돌림 (1파 대비)
      w3: len[1] / len[0],            // 3파 길이 (1파 대비)
      w4: Math.abs(p4 - p3) / len[1], // 4파 되돌림 (3파 대비)
      w5: len[2] / len[0],            // 5파 길이 (1파 대비)
    };
    const [A, B, C] = pts.slice(6).map((q) => q.p);
    const abcInfo = {
      count: pts.length - 6,
      a: A == null ? null : Math.abs(A - p5) / Math.abs(p5 - p0), // A파 되돌림 (1~5파 전체 대비)
      b: B == null ? null : Math.abs(B - A) / Math.abs(A - p5),   // B파 되돌림 (A파 대비)
      c: C == null ? null : Math.abs(C - B) / Math.abs(A - p5),   // C파 길이 (A파 대비)
    };
    return { type: "elliott", dir, pts, len, ratio, abc: abcInfo, next: elliottNext(bars, pts, s) };
  }

  // 다음 파동 예상 (마지막으로 확정된 점에 따라 하나). 모두 '후보'.
  //  - 5파 끝 → A파: 1~5파 전체의 38.2 / 50 / 61.8% 되돌림
  //  - A 끝 → B파: A파의 50 / 61.8% 되돌림
  //  - B 끝 → C파: B에서 A파 길이의 0.618 / 1.0 / 1.618배
  //  - C 끝 → 예상 없음 (조정 끝 후보)
  //  무효 가격 = 5파 끝 (마감 봉 종가가 넘으면 조정 해석 무효, 5파 연장 가능성)
  //  각 예상 가격에 닿았는지는 마지막 점 뒤 마감 봉의 고가/저가로 본다.
  function elliottNext(bars, pts, s) {
    const p0 = pts[0].p, p5 = pts[5].p;
    const [A, B] = [pts[6]?.p, pts[7]?.p];
    const count = pts.length - 6;
    if (count >= 3) return null;
    let wave, toward, targets;
    if (count === 0) {
      wave = "A"; toward = -s;
      targets = [0.382, 0.5, 0.618].map((r) => ({ r, label: `전체의 ${(r * 100).toFixed(1)}% 되돌림`, p: p5 - s * Math.abs(p5 - p0) * r }));
    } else if (count === 1) {
      wave = "B"; toward = s;
      targets = [0.5, 0.618].map((r) => ({ r, label: `A파의 ${(r * 100).toFixed(1)}% 되돌림`, p: A + s * Math.abs(p5 - A) * r }));
    } else {
      wave = "C"; toward = -s;
      targets = [0.618, 1, 1.618].map((r) => ({ r, label: `A파 길이의 ${r}배`, p: B - s * Math.abs(p5 - A) * r }));
    }
    const from = pts.at(-1).i, lastClosed = bars.length - 2;
    let invalidated = null;
    for (let i = from + 1; i <= lastClosed; i++) {
      const b = bars[i];
      const ext = toward > 0 ? b.high : b.low;
      for (const t of targets) if (t.hit == null && toward * (ext - t.p) >= 0) t.hit = i;
      if (s * (b.close - p5) > 0) { invalidated = i; break; }
    }
    return { wave, from, targets, invalid: p5, invalidated };
  }

  // 가장 최근 후보 1개: 번갈아 나오는 확정 스윙 점에서 5파(점 6개)를 찾는다.
  // 5파 뒤 점이 0~3개(A, B, C)인 경우만 '가장 최근 구조'로 보고, 뒤 점이 적은 것부터 시도한다.
  function elliott(bars, n = 5) {
    const alt = altSwings(bars, n).map((s) => ({ i: s.i, p: s.price }));
    if (alt.length < 6) return { type: null, reason: "확정된 고점·저점이 6개 안 됨" };
    let first = null;
    for (let after = 0; after <= 3; after++) {
      const e = alt.length - 1 - after; // 5파 끝 점
      if (e < 5) break;
      const r = elliottFrom(bars, alt.slice(e - 5));
      if (r.type) return r;
      first ??= r;
    }
    return { type: null, reason: `규칙에 맞는 후보 없음 (가장 최근 후보: ${first.reason})` };
  }

  // 상승 다이버전스 (일반형): 가격 저점은 낮아졌는데 그때 RSI 저점은 높아짐.
  //  - 저점 = 스윙 저점 (좌우 n봉). 앞 저점은 확정된 것만, 뒤 저점은 미확정도 보고 표시한다
  //  - 그때 RSI = 저점 봉 앞뒤 2봉 안의 가장 낮은 RSI (꼬리 저점과 종가 저점이 한두 봉 어긋나는 경우)
  //  - 앞 저점 RSI ≤ rsiMax, 두 저점 간격 ≤ maxGap봉, 두 저점 사이에 뒤 저점보다 낮은 봉이 없음
  //  - 뒤 저점이 maxAgo봉 안, 그 뒤 종가가 뒤 저점 아래로 마감하지 않음 (마감하면 무효)
  // bars는 마감된 봉만 넘긴다. 가장 최근 1개.
  const DIV_DEFAULTS = { rsiMax: 40, maxGap: 60, maxAgo: 10 };

  function divFrom(bars, i1, i2, opt = {}, rsis = rsi(bars.map((b) => b.close), 14)) {
    const { rsiMax, maxGap } = { ...DIV_DEFAULTS, ...opt };
    const last = bars.length - 1;
    const rsiLow = (i) => {
      let k = null;
      for (let j = Math.max(0, i - 2); j <= Math.min(last, i + 2); j++) {
        if (rsis[j] != null && (k == null || rsis[j] < rsis[k])) k = j;
      }
      return k == null ? null : { i: k, v: rsis[k] };
    };
    const a = { i: i1, p: bars[i1].low, rsi: rsiLow(i1) }, b = { i: i2, p: bars[i2].low, rsi: rsiLow(i2) };
    const r = { type: null, a, b, gap: i2 - i1, ago: last - i2, invalid: b.p };
    if (i1 >= i2) return { ...r, reason: "앞 저점이 뒤 저점보다 왼쪽이어야 함" };
    if (!a.rsi || !b.rsi) return { ...r, reason: "RSI를 계산할 봉 부족" };
    if (b.p >= a.p) return { ...r, reason: "가격 저점이 낮아지지 않음" };
    if (b.rsi.v <= a.rsi.v) return { ...r, reason: "RSI 저점이 높아지지 않음" };
    if (a.rsi.v > rsiMax) return { ...r, reason: `앞 저점 RSI가 ${rsiMax}보다 높음` };
    if (i2 - i1 > maxGap) return { ...r, reason: `두 저점 간격이 ${maxGap}봉보다 김` };
    for (let i = i1 + 1; i < i2; i++) if (bars[i].low < b.p) return { ...r, reason: "두 저점 사이에 더 낮은 봉이 있음" };
    for (let i = i2 + 1; i <= last; i++) if (bars[i].close < b.p) return { ...r, reason: "뒤 저점 아래로 마감해 무효" };
    return { ...r, type: "bullDiv" };
  }

  function bullDivergence(bars, n = 5, opt = {}) {
    const { maxGap, maxAgo } = { ...DIV_DEFAULTS, ...opt };
    const last = bars.length - 1;
    const rsis = rsi(bars.map((b) => b.close), 14);
    const lows = swings(bars, n).filter((s) => s.type === "L");
    for (let k = lows.length - 1; k > 0 && last - lows[k].i <= maxAgo; k--) {
      for (let m = k - 1; m >= 0 && lows[k].i - lows[m].i <= maxGap; m--) {
        if (lows[m].i < 30) break; // RSI 초반 값은 부정확
        const r = divFrom(bars, lows[m].i, lows[k].i, opt, rsis);
        if (r.type) return { ...r, confirmed: lows[k].confirmed };
      }
    }
    return { type: null, reason: `최근 ${maxAgo}봉 안에 조건에 맞는 저점 쌍이 없음` };
  }

  // 검증용: 과거의 상승 다이버전스를 '그때 알 수 있었던 시점'의 신호로 바꾼다. (뒷날 봉은 쓰지 않는다)
  //  - bullDiv: 뒤 저점이 확정된 봉 (저점 + n봉)
  //  - bullDivEarly: 저점 다음 봉 마감 = 추천 탭에 '미확정'으로 처음 보이는 때 (나중에 더 낮아져 사라진 것도 포함)
  function divSignals(bars, n = 5, opt = {}, cooldown = 10) {
    const { maxGap } = { ...DIV_DEFAULTS, ...opt };
    const rsis = rsi(bars.map((b) => b.close), 14);
    const lows = swings(bars, n).filter((s) => s.type === "L" && s.confirmed).map((s) => s.i);
    const out = [];
    for (const [kind, name, right] of [["bullDiv", "상승 다이버전스 (확정)", n], ["bullDivEarly", "상승 다이버전스 (미확정)", 1]]) {
      let lastAt = -Infinity;
      for (let i = 30 + right; i <= bars.length - 2; i++) {
        const i2 = i - right;
        if (i - lastAt < cooldown) continue;
        let low = i2 >= n;
        for (let k = 1; k <= n && low; k++) if (bars[i2 - k].low <= bars[i2].low) low = false;
        for (let k = 1; k <= right && low; k++) if (bars[i2 + k].low < bars[i2].low) low = false;
        if (!low) continue;
        const seen = bars.slice(0, i + 1);
        for (let m = lows.length - 1; m >= 0; m--) {
          const i1 = lows[m];
          if (i1 + n > i || i1 >= i2) continue; // 그때 아직 확정되지 않은 앞 저점
          if (i1 < 30 || i2 - i1 > maxGap) break;
          const d = divFrom(seen, i1, i2, opt, rsis);
          if (!d.type) continue;
          out.push({ i, side: "buy", kind, name, price: bars[i].close, div: d,
            reason: `저점 ${d.a.p} → ${d.b.p}, RSI ${d.a.rsi.v.toFixed(1)} → ${d.b.rsi.v.toFixed(1)}` });
          lastAt = i;
          break;
        }
      }
    }
    return out;
  }

  return { DIV_DEFAULTS, divFrom, bullDivergence, divSignals, rsi, sma, vwma, volumeZones, slope, volumeRatio, swings, signals, candidateSignals, trendState, lastClosedBefore, comboBreakout, atr, breakout, lineAt, classifyPattern, chartPattern,
    abcFrom, abc, altSwings, ELLIOTT_LABELS, elliottFrom, elliott };
})();
