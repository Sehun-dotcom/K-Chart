// 외국인 수급 (추천 탭 주식 [외국인 수급]). 2022년부터 지금까지 코스피·코스닥 외국인 순매수를 그래프 하나로
//  - 막대: 기간(일·주·월)별 외국인 순매수 (억원, 빨강 매수 / 파랑 매도)
//  - 굵은 선: 보는 범위 시작부터 누적 순매수 / 회색 선: 지수 (오른쪽 눈금) / 점선: 외국인 선물 누적 (받아 둔 날만)
//  - 연도별 합계 표, 최근 흐름 요약 (5일·20일 합, 연속 순매수/순매도 일수)
// 데이터: 다음 일별 투자자별 순매수 (확정치, 오늘은 잠정). 하루보다 잘게(12시간 등)는 과거 출처가 없다 → 장중은 [장중 수급]
// 해석·예측 없음.

const ForFlow = (() => {
  const FROM = "2022-01-01";
  const MK = { KOSPI: "코스피", KOSDAQ: "코스닥" };
  const UNITS = [["d", "일"], ["w", "주"], ["m", "월"]];
  const RANGES = [["all", "2022년부터"], ["1y", "1년"], ["6m", "6개월"], ["3m", "3개월"]];

  async function run(onProgress) {
    const startedAt = new Date();
    const data = {};
    let n = 0;
    const errors = {};
    for (const m of ["KOSPI", "KOSDAQ"]) {
      try {
        data[m] = await Api.getInvestorDays(m, FROM, (msg) => onProgress(n++, 30, { korean_name: msg }));
      } catch (e) { // 한 시장이 안 돼도 다른 시장은 보여준다 (예: 코스닥 주소를 모르는 예전 서버)
        if (m === "KOSPI") throw e;
        data[m] = [];
        errors[m] = /422/.test(e.message) ? "서버가 예전 코드입니다. run.bat 창을 닫고 다시 켜면 코스닥도 나옵니다" : e.message;
      }
    }
    onProgress(30, 30, null);
    return { mode: "forflow", data, errors, excluded: {}, checked: data.KOSPI.length + data.KOSDAQ.length, startedAt, finishedAt: new Date() };
  }

  // ---------- 묶기 ----------
  const kstToday = () => Api.kstNow().toISOString().slice(0, 10);
  // 주 = 그 주 월요일, 월 = 그 달 1일
  function keyOf(d, unit) {
    if (unit === "m") return d.slice(0, 7);
    if (unit === "d") return d;
    const t = new Date(`${d}T00:00:00Z`), wd = (t.getUTCDay() + 6) % 7;
    return new Date(t.getTime() - wd * 86400000).toISOString().slice(0, 10);
  }
  function group(rows, unit, fut) {
    const out = [];
    for (const r of rows) {
      const k = keyOf(r.date, unit);
      let g = out.at(-1);
      if (!g || g.key !== k) { g = { key: k, from: r.date, to: r.date, foreign: 0, inst: 0, ind: 0, fut: 0, futN: 0, open: null, close: r.close, days: 0 }; out.push(g); }
      g.to = r.date; g.close = r.close; g.days++;
      g.foreign += r.foreign; g.inst += r.inst; g.ind += r.ind;
      const f = fut?.[r.date]; if (f) { g.fut += f[0]; g.futN++; }
    }
    return out;
  }
  function rangeStart(range, last) {
    if (range === "all") return FROM;
    const mo = { "1y": 12, "6m": 6, "3m": 3 }[range];
    const t = new Date(`${last}T00:00:00Z`); t.setUTCMonth(t.getUTCMonth() - mo);
    return t.toISOString().slice(0, 10);
  }

  // ---------- 그래프 (SVG) ----------
  const fmtE = (v) => `${v > 0 ? "+" : ""}${Math.round(v).toLocaleString("ko-KR")}`;
  const fmtJo = (v) => (Math.abs(v) >= 10000 ? `${v > 0 ? "+" : ""}${(v / 10000).toFixed(1)}조` : `${fmtE(v)}억`);
  function chart(groups, unit) {
    const W = 900, H = 320, L = 64, R = 60, T = 14, B = 26;
    const n = groups.length;
    if (n < 2) return `<p class="dim">기간이 너무 짧습니다</p>`;
    const X = (i) => L + (i + 0.5) / n * (W - L - R);
    const bw = Math.max(1, (W - L - R) / n * 0.7);
    // 왼쪽 눈금: 누적과 막대를 같은 억원 축에. 막대는 누적보다 훨씬 작아서 아래 1/3 칸에 따로 그린다
    let cum = 0, fcum = 0;
    const cums = groups.map((g) => (cum += g.foreign));
    const hasFut = groups.some((g) => g.futN);
    const fcums = groups.map((g) => (fcum += g.fut));
    const cv = [0, ...cums, ...(hasFut ? fcums : [])];
    const clo = Math.min(...cv), chi = Math.max(...cv), cp = (chi - clo) * 0.08 || 100;
    const top = T, mid = T + (H - T - B) * 0.66, bot = H - B;
    const Yc = (v) => top + (chi + cp - v) / (chi - clo + 2 * cp) * (mid - 8 - top);
    const bmax = Math.max(...groups.map((g) => Math.abs(g.foreign)), 1);
    const yb0 = (mid + bot) / 2;
    const Yb = (v) => yb0 - v / bmax * (bot - mid) / 2;
    const closes = groups.map((g) => g.close);
    const klo = Math.min(...closes), khi = Math.max(...closes), kp = (khi - klo) * 0.08 || 1;
    const Yk = (v) => top + (khi + kp - v) / (khi - klo + 2 * kp) * (mid - 8 - top);
    const path = (vals, yf) => vals.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${yf(v).toFixed(1)}`).join("");
    const lab = (g) => unit === "m" ? g.key : unit === "w" ? `${g.from}~${g.to.slice(5)}` : g.from;
    const bars = groups.map((g, i) => {
      const y = Yb(g.foreign), h = Math.abs(y - yb0);
      return `<rect x="${(X(i) - bw / 2).toFixed(1)}" y="${Math.min(y, yb0).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(h, 0.5).toFixed(1)}"
        fill="${g.foreign >= 0 ? "#d92b2b" : "#1e5bd8"}" opacity="0.75"><title>${lab(g)}  외국인 ${fmtE(g.foreign)}억 · 누적 ${fmtJo(cums[i])} · 지수 ${g.close.toFixed(2)}</title></rect>`;
    }).join("");
    // 가로 눈금: 해(전체·1년) 또는 달
    const ticks = [];
    let prevLab = "";
    groups.forEach((g, i) => {
      const span = Date.parse(groups.at(-1).to) - Date.parse(groups[0].from);
      const lb = span > 400 * 86400000 ? g.from.slice(0, 4) : g.from.slice(0, 7).replace("-", ".");
      if (lb !== prevLab) { ticks.push([i, lb]); prevLab = lb; }
    });
    const tick = ticks.map(([i, lb]) => `<line x1="${X(i)}" x2="${X(i)}" y1="${top}" y2="${bot}" stroke="#eef1f4"/>
      <text x="${X(i)}" y="${H - 8}" font-size="10.5" fill="#66707c">${lb}</text>`).join("");
    const yt = [chi, 0, clo].filter((v, i, a) => a.indexOf(v) === i).map((v) => `<text x="${L - 6}" y="${Yc(v) + 3}" font-size="10.5" text-anchor="end" fill="#66707c">${fmtJo(v)}</text>`).join("");
    const kt = [khi, klo].map((v) => `<text x="${W - R + 6}" y="${Yk(v) + 3}" font-size="10.5" fill="#9aa3ae">${v.toFixed(0)}</text>`).join("");
    const bt = `<text x="${L - 6}" y="${Yb(bmax) + 3}" font-size="10" text-anchor="end" fill="#9aa3ae">${fmtE(bmax)}</text>
      <text x="${L - 6}" y="${Yb(-bmax) + 3}" font-size="10" text-anchor="end" fill="#9aa3ae">${fmtE(-bmax)}</text>`;
    return `<svg viewBox="0 0 ${W} ${H}" class="intra-chart" role="img" aria-label="외국인 순매수 흐름">
      ${tick}<line x1="${L}" x2="${W - R}" y1="${Yc(0)}" y2="${Yc(0)}" stroke="#dde2e8"/>
      <line x1="${L}" x2="${W - R}" y1="${yb0}" y2="${yb0}" stroke="#dde2e8"/>
      <path d="${path(closes, Yk)}" fill="none" stroke="#9aa3ae" stroke-width="1.2"/>
      ${hasFut ? `<path d="${path(fcums, Yc)}" fill="none" stroke="#b07800" stroke-width="1.5" stroke-dasharray="5 3"/>` : ""}
      <path d="${path(cums, Yc)}" fill="none" stroke="#1c2026" stroke-width="2.2"/>
      ${bars}${yt}${kt}${bt}</svg>
      <div class="intra-legend"><span><i style="background:#1c2026"></i>외국인 현물 누적 (왼쪽 위 눈금)</span>
        ${hasFut ? `<span><i style="background:#b07800"></i>외국인 선물 누적 (받아 둔 날만)</span>` : ""}
        <span><i style="background:#9aa3ae"></i>지수 (오른쪽 눈금)</span>
        <span><i style="background:#d92b2b"></i><i style="background:#1e5bd8;margin-left:-3px"></i>${{ d: "하루", w: "한 주", m: "한 달" }[unit]} 순매수 (아래 칸, 막대에 마우스를 올리면 값)</span></div>`;
  }

  // ---------- 화면 ----------
  const won = (v) => (v == null ? "-" : `<span class="${v > 0 ? "up" : v < 0 ? "down" : ""}">${fmtJo(v)}</span>`);
  const pctS = (a, b) => (a && b ? `<span class="${b > a ? "up" : b < a ? "down" : ""}">${fmtPct(b / a - 1)}</span>` : "-");

  function streak(rows) {
    let n = 0; const s = Math.sign(rows.at(-1)?.foreign ?? 0);
    for (let i = rows.length - 1; i >= 0 && s && Math.sign(rows[i].foreign) === s; i--) n++;
    return { n, s };
  }

  function render(r, opts) {
    const mkt = opts.mkt in MK ? opts.mkt : "KOSPI";
    const all = r.data?.[mkt] ?? [];
    const mkBtns = `<div class="ff-bar"><span class="intra-dates">${Object.entries(MK).map(([v, n]) => `<button data-ff-mkt="${v}" class="${v === mkt ? "on" : ""}">${n}</button>`).join("")}</span></div>`;
    if (!all.length) return `${mkBtns}<p class="none">${MK[mkt]} 자료 없음</p>${r.errors?.[mkt] ? `<p class="dim">${r.errors[mkt]}</p>` : ""}`;
    const last = all.at(-1).date;
    const start = rangeStart(opts.range, last);
    const rows = all.filter((x) => x.date >= start);
    const before = all.filter((x) => x.date < start).at(-1);
    const futCache = mkt === "KOSPI" ? Api.futFlowCached(rows.map((x) => x.date)) : null;
    const groups = group(rows, opts.unit, futCache?.cache);
    const btn = (attr, list, cur) => list.map(([v, n]) => `<button ${attr}="${v}" class="${v === cur ? "on" : ""}">${n}</button>`).join("");
    const bar = `<div class="ff-bar"><span class="intra-dates">${btn("data-ff-mkt", Object.entries(MK), mkt)}</span>
      <span class="intra-dates">${btn("data-ff-range", RANGES, opts.range)}</span>
      <span class="intra-dates">${btn("data-ff-unit", UNITS, opts.unit)}</span></div>`;

    const sum = (arr, k) => arr.reduce((a, x) => a + x[k], 0);
    const st = streak(all);
    const isToday = last === kstToday();
    const box = `<div class="brief-box"><b>${MK[mkt]} 외국인</b> · ${rows[0].date} ~ ${last}${isToday ? " (오늘 잠정)" : ""}
      <br>이 기간 누적 ${won(sum(rows, "foreign"))} · 기관 ${won(sum(rows, "inst"))} · 개인 ${won(sum(rows, "ind"))}
      · 지수 ${pctS(before?.close ?? rows[0].close, rows.at(-1).close)}
      <br>최근 하루 ${won(all.at(-1).foreign)} · 5일 ${won(sum(all.slice(-5), "foreign"))} · 20일 ${won(sum(all.slice(-20), "foreign"))}
      · ${st.n}일 연속 순${st.s > 0 ? "매수" : "매도"}</div>`;

    // 연도별 (전체 기간 기준, 범위와 무관)
    const years = group(all, "m").reduce((acc, g) => {
      const y = g.key.slice(0, 4); const a = acc.at(-1);
      if (!a || a.y !== y) acc.push({ y, foreign: 0, inst: 0, ind: 0, first: g.from, close: g.close });
      const b = acc.at(-1); b.foreign += g.foreign; b.inst += g.inst; b.ind += g.ind; b.close = g.close;
      return acc;
    }, []);
    const yRows = years.map((y, i) => {
      const prevClose = i ? years[i - 1].close : all[0].close;
      return `<tr class="nohover"><td>${y.y}${y.y === last.slice(0, 4) ? " <small class=\"dim\">진행 중</small>" : ""}${i === 0 ? ` <small class="dim">${all[0].date.slice(5)}~</small>` : ""}</td>
        <td class="num"><b>${won(y.foreign)}</b></td><td class="num">${won(y.inst)}</td><td class="num">${won(y.ind)}</td>
        <td class="num">${pctS(prevClose, y.close)}</td></tr>`;
    }).join("");
    const yTable = `<table class="reco-table intra-seg"><thead><tr><th>해</th><th class="num">외국인</th><th class="num">기관</th><th class="num">개인</th><th class="num">지수</th></tr></thead><tbody>${yRows}</tbody></table>`;

    const futNote = mkt !== "KOSPI" ? "" : futCache.missing.length
      ? `<p class="dim">외국인 선물(코스피200)은 네이버에서 하루씩 받아야 해서 따로 받습니다. 이 범위에 안 받은 날 ${futCache.missing.length}일
          <button type="button" id="ff-fut" class="mini">선물도 받기 (약 ${Math.max(1, Math.round(futCache.missing.length * 0.25 / 60))}분, 기기에 저장)</button> <span id="ff-fut-msg"></span></p>`
      : `<p class="dim">외국인 선물 누적 = 점선 (네이버, 기기에 저장된 값).</p>`;

    const recent = all.slice(-20).reverse().map((x) => `<tr class="nohover"><td>${x.date}${x.date === kstToday() ? " <small class=\"dim\">잠정</small>" : ""}</td>
      <td class="num"><b>${won(x.foreign)}</b></td><td class="num">${won(x.inst)}</td><td class="num">${won(x.ind)}</td><td class="num">${x.close.toFixed(2)}</td></tr>`).join("");

    return `${bar}${box}<div class="intra-card">${chart(groups, opts.unit)}</div>${futNote}
      <h4 class="kr-h">해마다 <small class="dim">억원 · 조 = 1만 억</small></h4>${yTable}
      <details class="creports"><summary>최근 20일</summary><table class="reco-table intra-seg"><thead><tr><th>날짜</th><th class="num">외국인</th><th class="num">기관</th><th class="num">개인</th><th class="num">지수</th></tr></thead><tbody>${recent}</tbody></table></details>
      <p class="dim">다음 금융 일별 투자자별 순매수 (키 없음, 비공식). 하루보다 잘게(12시간 등) 나눈 과거 값은 무료 출처가 없습니다 — 장중 흐름은 [장중 수급] (PC 서버 기록).</p>`;
  }

  return { run, render, group };
})();
