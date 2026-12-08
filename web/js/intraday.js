// 장중 수급 (추천 탭 주식 [장중 수급]). PC 서버가 장중 5분마다 기록한 '오늘 지금까지 누적' 값으로
//  - 흐름 그래프: 외국인 현물(코스피) 누적 순매수, 외국인 선물, 코스피 지수
//  - 구간 표: 장 초반 09:00~10:00 / 장중 10:00~14:30 / 장 마감 14:30~ 의 순매수 (구간 끝 누적 − 시작 누적)
//  - 전환 시점: 외국인 누적이 고점(저점)에서 TURN억 넘게 되돌린 곳. 그 뒤 30분 동안 같이 움직인 것 (선물·비차익·차익·달러/원·코스피)
// '같이 움직인 것'은 이유 후보일 뿐 원인을 확정하지 않는다. 값 단위 억원 (네이버 잠정).

const Intraday = (() => {
  const SEGS = [["장 초반", "09:00", "10:00"], ["장중", "10:00", "14:30"], ["장 마감", "14:30", "15:40"]];
  const TURN = 500;     // 억원: 이만큼 되돌리면 전환으로 본다
  const AFTER = 30;     // 분: 전환 뒤 함께 볼 구간
  const KEYS = [["kospiFor", "외국인 현물 (코스피)"], ["kosdaqFor", "외국인 현물 (코스닥)"], ["futFor", "외국인 선물"],
    ["progNon", "프로그램 비차익"], ["progArb", "프로그램 차익"], ["kospiOrg", "기관 (코스피)"], ["kospiInd", "개인 (코스피)"]];

  async function run(date, onProgress) {
    const startedAt = new Date();
    onProgress(0, 2, { korean_name: "기록 날짜" });
    const { dates } = await Api.getKrIntraday();
    const d = date && dates.includes(date) ? date : dates.at(-1);
    let rows = [], prev = null, day = null;
    if (d) {
      onProgress(1, 2, { korean_name: d });
      rows = (await Api.getKrIntraday(d)).rows;
      // 기록이 늦게 시작된 날 보정용: 전날(기록된 날) 마지막 값, 그날 코스피 일봉 시가·고가·저가
      const pd = dates.filter((x) => x < d).at(-1);
      if (pd) prev = { date: pd, row: (await Api.getKrIntraday(pd).catch(() => ({ rows: [] }))).rows.at(-1) ?? null };
      try {
        const bars = await Api.getKrIndex("KOSPI", 40);
        const t = Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), 9) / 1000;
        const i = bars.findIndex((b) => b.time === t);
        if (i >= 0) day = { open: bars[i].open, high: bars[i].high, low: bars[i].low, close: bars[i].close, prevClose: bars[i - 1]?.close ?? null };
      } catch { /* 지수 일봉이 안 되면 보정 표에서 코스피만 빠진다 */ }
    }
    onProgress(2, 2, null);
    return { mode: "intraday", date: d ?? null, dates, rows, prev, day, excluded: {}, checked: rows.length, startedAt, finishedAt: new Date() };
  }

  const mins = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
  // t 시각까지의 마지막 기록 (없으면 null)
  const at = (rows, t) => { let r = null; for (const x of rows) { if (mins(x.t) <= mins(t)) r = x; else break; } return r; };
  // 구간 시작 값: 장 초반은 0 (오늘 누적이 장 시작에 0), 나머지는 그 시각 기록
  function segDelta(rows, key, from, to, first) {
    const b = at(rows, to); if (!b || b[key] == null) return null;
    if (first) return b[key];
    const a = at(rows, from); if (!a || a[key] == null) return null;
    return b[key] - a[key];
  }
  function pctMove(rows, key, from, to) {
    const a = at(rows, from) ?? rows[0], b = at(rows, to);
    return a?.[key] && b?.[key] ? b[key] / a[key] - 1 : null;
  }

  // 지그재그로 전환 시점 찾기 (외국인 현물 코스피 누적)
  //  고점(hi)에서 TURN억 넘게 내려오면 '매수 → 매도 전환'(그 고점 시각), 저점(lo)에서 TURN억 넘게 올라가면 '매도 → 매수 전환'
  function turns(rows) {
    const pts = rows.filter((r) => r.kospiFor != null);
    if (pts.length < 2) return [];
    const out = [];
    let dir = 0, hi = pts[0], lo = pts[0];
    for (const r of pts.slice(1)) {
      const v = r.kospiFor;
      if (v > hi.kospiFor) hi = r;
      if (v < lo.kospiFor) lo = r;
      // 첫 기록(장 시작)에서 바로 한쪽으로 가는 것은 전환이 아니라 출발이므로 방향만 정하고 기록하지 않는다
      if (dir >= 0 && hi !== r && hi.kospiFor - v >= TURN) {
        if (hi !== pts[0]) out.push({ t: hi.t, value: hi.kospiFor, to: "sell" });
        dir = -1; hi = r; lo = r; continue;
      }
      if (dir <= 0 && lo !== r && v - lo.kospiFor >= TURN) {
        if (lo !== pts[0]) out.push({ t: lo.t, value: lo.kospiFor, to: "buy" });
        dir = 1; hi = r; lo = r;
      }
    }
    return out.map((tp) => ({ ...tp, along: alongWith(rows, tp) }));
  }

  // 전환 뒤 AFTER분 동안 함께 움직인 것
  function alongWith(rows, tp) {
    const endT = (() => { const m = mins(tp.t) + AFTER; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; })();
    const a = at(rows, tp.t), b = at(rows, endT);
    if (!a || !b || a === b) return { endT, items: [] };
    const d = (k) => (a[k] != null && b[k] != null ? b[k] - a[k] : null);
    const items = [];
    const f = d("kospiFor"); if (f != null) items.push(["외국인 현물", `${f > 0 ? "+" : ""}${Math.round(f).toLocaleString("ko-KR")}억`, f]);
    const fu = d("futFor");
    if (fu != null) items.push(["외국인 선물", `${fu > 0 ? "+" : ""}${Math.round(fu).toLocaleString("ko-KR")}억`, fu,
      Math.abs(fu) >= 300 && Math.sign(fu) === Math.sign(f) ? "같은 방향 (방향성 매매 쪽)" : Math.abs(fu) >= 300 ? "반대 방향 (헤지·차익 쪽)" : ""]);
    const pn = d("progNon"); if (pn != null) items.push(["프로그램 비차익", `${pn > 0 ? "+" : ""}${Math.round(pn).toLocaleString("ko-KR")}억`, pn,
      Math.abs(pn) >= 300 && Math.sign(pn) === Math.sign(f) ? "바스켓(여러 종목 한꺼번에) 매매와 함께" : ""]);
    const pa = d("progArb"); if (pa != null) items.push(["프로그램 차익", `${pa > 0 ? "+" : ""}${Math.round(pa).toLocaleString("ko-KR")}억`, pa,
      Math.abs(pa) >= 300 ? "현물·선물 가격 차이를 이용한 차익거래" : ""]);
    const fx = d("usdkrw"); if (fx != null) items.push(["달러/원", `${fx > 0 ? "+" : ""}${fx.toFixed(1)}원`, fx,
      fx >= 3 ? "원화 약세 (외국인 매도 압력)" : fx <= -3 ? "원화 강세" : ""]);
    if (a.kospi && b.kospi) { const k = b.kospi / a.kospi - 1; items.push(["코스피", fmtPct(k), k]); }
    return { endT, items };
  }

  // ---------- 그래프 (SVG) ----------
  function chart(rows, tps) {
    const W = 900, H = 260, L = 56, R = 56, T = 14, B = 24;
    const x0 = mins("09:00"), x1 = mins("15:40");
    const X = (t) => L + (mins(t) - x0) / (x1 - x0) * (W - L - R);
    const series = (k) => rows.filter((r) => r[k] != null).map((r) => [r.t, r[k]]);
    const sf = series("kospiFor"), sfu = series("futFor"), sk = series("kospi");
    const vals = [0, ...sf.map((p) => p[1]), ...sfu.map((p) => p[1])];
    const lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo) * 0.1 || 100;
    const Y = (v) => T + (hi + pad - v) / (hi - lo + 2 * pad) * (H - T - B);
    const klo = Math.min(...sk.map((p) => p[1])), khi = Math.max(...sk.map((p) => p[1])), kp = (khi - klo) * 0.1 || 1;
    const YK = (v) => T + (khi + kp - v) / (khi - klo + 2 * kp) * (H - T - B);
    const path = (pts, yf) => pts.map((p, i) => `${i ? "L" : "M"}${X(p[0]).toFixed(1)},${yf(p[1]).toFixed(1)}`).join("");
    const grid = SEGS.slice(1).map(([, from]) => `<line x1="${X(from)}" x2="${X(from)}" y1="${T}" y2="${H - B}" stroke="#c3cbd5" stroke-dasharray="3 3"/>`).join("");
    const ticks = ["09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "14:30", "15:30"].map((t) =>
      `<text x="${X(t)}" y="${H - 6}" font-size="10.5" text-anchor="middle" fill="#66707c">${t}</text>`).join("");
    const yt = [hi, (hi + lo) / 2, lo].map((v) => `<text x="${L - 6}" y="${Y(v) + 3}" font-size="10.5" text-anchor="end" fill="#66707c">${Math.round(v).toLocaleString("ko-KR")}</text>`).join("");
    const kt = sk.length ? [khi, klo].map((v) => `<text x="${W - R + 6}" y="${YK(v) + 3}" font-size="10.5" fill="#9aa3ae">${v.toFixed(0)}</text>`).join("") : "";
    const marks = tps.map((tp) => `<circle cx="${X(tp.t)}" cy="${Y(tp.value)}" r="5" fill="#fff" stroke="${tp.to === "sell" ? "#1e5bd8" : "#d92b2b"}" stroke-width="2"/>`).join("");
    return `<svg viewBox="0 0 ${W} ${H}" class="intra-chart" role="img" aria-label="외국인 누적 순매수 흐름">
      <line x1="${L}" x2="${W - R}" y1="${Y(0)}" y2="${Y(0)}" stroke="#dde2e8"/>${grid}
      ${sk.length > 1 ? `<path d="${path(sk, YK)}" fill="none" stroke="#9aa3ae" stroke-width="1.2"/>` : ""}
      ${sfu.length > 1 ? `<path d="${path(sfu, Y)}" fill="none" stroke="#b07800" stroke-width="1.6" stroke-dasharray="5 3"/>` : ""}
      ${sf.length > 1 ? `<path d="${path(sf, Y)}" fill="none" stroke="#1c2026" stroke-width="2.4"/>` : ""}
      ${marks}${ticks}${yt}${kt}</svg>
      <div class="intra-legend"><span><i style="background:#1c2026"></i>외국인 현물 (코스피, 억원)</span>
        <span><i style="background:#b07800"></i>외국인 선물 (억원)</span><span><i style="background:#9aa3ae"></i>코스피 (오른쪽 눈금)</span>
        <span><i class="ring"></i>전환 시점</span></div>`;
  }

  // ---------- 화면 ----------
  const won = (v) => (v == null ? "-" : `<span class="${v > 0 ? "up" : v < 0 ? "down" : ""}">${v > 0 ? "+" : ""}${Math.round(v).toLocaleString("ko-KR")}억</span>`);

  // 기록이 늦게 시작된 날 (첫 기록이 09:10 뒤): 시간대별 흐름은 되살릴 수 없으므로 아는 것만 나눠 보여준다.
  //  누적은 장 시작에 0이므로 09:00~첫 기록 = 첫 기록 값 (합계만, 그 안의 흐름은 모름), 첫 기록~마지막 = 차이.
  //  코스피는 그날 일봉 시가(09:00)로 앞 구간을 채운다. 전날 기록의 마지막 값(하루 누적)과 나란히.
  const ymdLabel = (d) => `${Number(d.slice(4, 6))}/${Number(d.slice(6))}`;
  function partial(r) {
    const rows = r.rows, first = rows[0], last = rows.at(-1);
    if (!first || mins(first.t) <= mins("09:10")) return "";
    const pv = r.prev?.row;
    const two = rows.length > 1;
    const head = `<th></th><th class="num">기록 전<small>09:00~${first.t} 합계만</small></th>
      ${two ? `<th class="num">기록<small>${first.t}~${last.t}</small></th>` : ""}<th class="num">하루 누적<small>${last.t} 기준</small></th>
      ${pv ? `<th class="num">전날 ${ymdLabel(r.prev.date)}<small>${pv.t} 기준</small></th>` : ""}`;
    const body = KEYS.map(([k, name]) => `<tr class="nohover"><td>${name}</td><td class="num">${won(first[k])}</td>
      ${two ? `<td class="num">${won(first[k] != null && last[k] != null ? last[k] - first[k] : null)}</td>` : ""}
      <td class="num"><b>${won(last[k])}</b></td>${pv ? `<td class="num">${won(pv[k])}</td>` : ""}</tr>`).join("");
    const pc = (a, b) => (a && b ? `<span class="${b > a ? "up" : b < a ? "down" : ""}">${fmtPct(b / a - 1)}</span>` : "-");
    const dy = r.day;
    const kRow = `<tr class="nohover"><td>코스피 <small class="dim">${dy ? `시가 ${dy.open.toFixed(2)}` : ""}</small></td>
      <td class="num">${pc(dy?.open, first.kospi)}</td>${two ? `<td class="num">${pc(first.kospi, last.kospi)}</td>` : ""}
      <td class="num"><b>${pc(dy?.prevClose, last.kospi)}</b><small class="dim"> 전일 대비</small></td>${pv ? `<td></td>` : ""}</tr>`;
    const range = dy ? `<p class="dim">그날 코스피 고가 ${dy.high.toFixed(2)} · 저가 ${dy.low.toFixed(2)} (일봉, 몇 시였는지는 모름)</p>` : "";
    return `<div class="brief-box warn"><b>${ymdLabel(r.date)}은 ${first.t}부터 기록됨</b> · 그 전에는 서버(run.bat)가 꺼져 있었습니다.
        09:00~${first.t} 사이는 언제 사고 팔았는지 알 수 없어 <b>합계만</b> 보여줍니다 (누적은 장 시작에 0이라 첫 기록 값 = 그 사이 합계).</div>
      <h4 class="kr-h">기록이 늦게 시작된 날 <small class="dim">아는 것만 나눔 · 억원</small></h4>
      <table class="reco-table intra-seg"><thead><tr>${head}</tr></thead><tbody>${body}${kRow}</tbody></table>${range}`;
  }

  function render(r) {
    const dates = r.dates.slice(-12).reverse().map((d) => `<button data-intra-date="${d}" class="${d === r.date ? "on" : ""}">${Number(d.slice(4, 6))}/${Number(d.slice(6))}</button>`).join("");
    const note = `<p class="dim">PC 서버(run.bat)가 켜져 있는 동안 장중 5분마다 기록합니다 (브라우저를 닫아도 서버만 켜져 있으면 쌓임, 폰에서는 기록 안 됨).
      값은 네이버 '오늘 지금까지 누적' 잠정치(억원). 지난 날짜의 시간대별 값은 무료 출처가 없어 기록을 시작한 날부터만 볼 수 있습니다.</p>`;
    if (!r.date) return `<p class="none">아직 기록 없음</p>${note}`;
    const rows = r.rows;
    const part = partial(r);
    if (rows.length < 2) return `<div class="intra-dates">${dates}</div>${part || `<p class="none">기록이 아직 ${rows.length}개뿐입니다</p>`}${note}`;
    const tps = turns(rows);
    const segRows = KEYS.map(([k, name]) => `<tr class="nohover"><td>${name}</td>${SEGS.map(([, from, to], i) => `<td class="num">${won(segDelta(rows, k, from, to, i === 0))}</td>`).join("")}
        <td class="num"><b>${won(at(rows, "15:40")?.[k] ?? rows.at(-1)[k])}</b></td></tr>`).join("");
    const pxRow = (k, name, fmt) => `<tr class="nohover"><td>${name}</td>${SEGS.map(([, from, to]) => {
        const a = at(rows, from) ?? rows[0], b = at(rows, to); const v = a?.[k] != null && b?.[k] != null ? (k === "usdkrw" ? b[k] - a[k] : b[k] / a[k] - 1) : null;
        return `<td class="num">${v == null ? "-" : fmt(v)}</td>`; }).join("")}<td></td></tr>`;
    const seg = `<table class="reco-table intra-seg"><thead><tr><th></th>${SEGS.map(([n, f, t]) => `<th class="num">${n}<small>${f}~${t === "15:40" ? "마감" : t}</small></th>`).join("")}<th class="num">하루 누적</th></tr></thead>
      <tbody>${segRows}${pxRow("kospi", "코스피", (v) => `<span class="${v > 0 ? "up" : v < 0 ? "down" : ""}">${fmtPct(v)}</span>`)}
        ${pxRow("usdkrw", "달러/원", (v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}원`)}</tbody></table>`;
    const tpHtml = tps.length ? tps.map((tp) => `<div class="intra-turn">
        <b class="${tp.to === "sell" ? "down" : "up"}">${tp.t} 외국인 ${tp.to === "sell" ? "매수 → 매도 전환" : "매도 → 매수 전환"}</b>
        <small>그때 누적 ${won(tp.value)} · 그 뒤 ${AFTER}분 (${tp.t}~${tp.along.endT}) 함께 움직인 것</small>
        <ul>${tp.along.items.map(([n, v, , why]) => `<li>${n} <b>${v}</b>${why ? ` <span class="dim">— ${why}</span>` : ""}</li>`).join("")}</ul></div>`).join("")
      : `<p class="dim">외국인 누적이 ${TURN.toLocaleString("ko-KR")}억 넘게 되돌린 전환 시점이 없습니다.</p>`;
    const last = rows.at(-1);
    return `<div class="intra-dates">${dates}</div>
      <div class="brief-box"><b>${Number(r.date.slice(4, 6))}/${Number(r.date.slice(6))} 마지막 기록 ${last.t}</b>
        · 외국인 코스피 ${won(last.kospiFor)} · 선물 ${won(last.futFor)} · 비차익 ${won(last.progNon)}</div>
      ${part}
      <div class="intra-card">${chart(rows, tps)}</div>
      <h4 class="kr-h">구간별 순매수</h4>${seg}
      <h4 class="kr-h">전환 시점과 함께 움직인 것 <small class="dim">이유 후보 · 원인 확정 아님</small></h4>${tpHtml}${note}`;
  }

  return { run, render, turns, segDelta };
})();
