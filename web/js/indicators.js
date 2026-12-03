// 지표 계산은 전부 이 파일에서만 한다 (PC/폰 공용, 추천 기능도 여기 함수를 쓴다).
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

  return { rsi };
})();
