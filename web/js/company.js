// 종목 분석 (추천 탭 주식 [종목 분석]). 한 종목의 실적·가치·주가·목표주가를 그래프 6개로.
// 데이터: 네이버 (키 없음, 비공식) — 연간·분기 실적(추정 E = 증권사 컨센서스), 종합 정보(평균 목표주가·투자의견),
//         증권사 리포트 목록(요약 글에 적힌 목표주가를 숫자로 뽑음, 없으면 빠짐), 일봉(수정주가).
// 해석·점수는 하지 않는다. 숫자를 그대로 그림으로 보여 줄 뿐이다. 현금흐름(CAPEX·FCF)은 키 없는 출처가 없어 넣지 않았다.

const Company = (() => {
  const num = (v) => {
    if (v == null) return null;
    const s = String(v).replace(/[,+%배원]/g, "").trim();
    if (!s || s === "-" || s === "N/A") return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  };

  // 네이버 실적 표 → { labels, est[], rows: { 이름: [값...] } }
  function finTable(j, quarter) {
    const fi = j?.financeInfo;
    if (!fi) return null;
    const cols = fi.trTitleList ?? [];
    const rows = {};
    for (const r of fi.rowList ?? []) rows[r.title] = cols.map((c) => num(r.columns?.[c.key]?.value));
    // 이름: 연간 "2025", 분기 "26.09"
    return { labels: cols.map((c) => (quarter ? `${c.key.slice(2, 4)}.${c.key.slice(4, 6)}` : c.key.slice(0, 4))), keys: cols.map((c) => c.key),
      est: cols.map((c) => c.isConsensus === "Y"), rows };
  }

  async function run(market, name, onProgress) {
    const startedAt = new Date();
    const code = market.slice(4);
    onProgress(0, 2, { korean_name: `${name} 실적·목표주가` });
    const c = await Api.getKrCompany(code);
    onProgress(1, 2, { korean_name: `${name} 일봉` });
    const bars = await Api.getCandles(market, "1d", 800);
    onProgress(2, 2, null);
    const integ = c.integ ?? {};
    const info = Object.fromEntries((integ.totalInfos ?? []).map((x) => [x.code, x.value]));
    const cons = integ.consensusInfo;
    // 리포트: 요약 글의 '목표주가 N원'만 숫자로 (증권사마다 가장 최근 것 1개)
    const seen = new Set(), reports = [];
    for (const r of Array.isArray(c.research) ? c.research : []) {
      // "목표주가 100,000원", "목표주가를 40만원으로" 둘 다
      const m = /목표\s*주가[^0-9]{0,12}([0-9][0-9,.]*)\s*(만)?\s*원/.exec(r.previewContent ?? "");
      const target = m ? num(m[1]) * (m[2] ? 10000 : 1) : null;
      if (!target || target < 100 || seen.has(r.brokerName)) continue;
      seen.add(r.brokerName);
      reports.push({ broker: r.brokerName, date: r.writeDate, title: r.title, target, id: r.researchId });
    }
    return {
      mode: "company", market, code, name: integ.stockName ?? name, startedAt, finishedAt: new Date(), checked: 1, excluded: {},
      annual: finTable(c.annual, false), quarter: finTable(c.quarter, true),
      info: { price: bars.at(-1)?.close, cap: info.marketValue, per: info.per, cnsPer: info.cnsPer, pbr: info.pbr,
        hi52: info.highPriceOf52Weeks, lo52: info.lowPriceOf52Weeks, foreign: info.foreignRate, div: info.dividendYieldRatio },
      cons: cons ? { target: num(cons.priceTargetMean), recomm: num(cons.recommMean), date: cons.createDate } : null,
      reports: reports.slice(0, 8),
      closes: bars.map((b) => [b.time, b.close]),
    };
  }

  // ---------- 그래프 (SVG 직접) ----------
  const W = 520, H = 230, PL = 52, PR = 46, PT = 14, PB = 30;
  const C = { sales: "#8b8fe8", op: "#2bb39a", margin: "#e8913a", eps: "#2bb39a", per: "#8b6fe0", pbr: "#e8913a",
    price: "#5a63d6", target: "#e8913a", q1: "#8b8fe8", q2: "#2bb39a" };
  // 보기 좋은 눈금
  function ticks(lo, hi, n = 4) {
    if (lo === hi) { lo -= 1; hi += 1; }
    const raw = (hi - lo) / n, mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
    const a = Math.floor(lo / step) * step, out = [];
    for (let v = a; v <= hi + step * 0.001; v += step) out.push(+v.toFixed(10));
    if (out.at(-1) < hi) out.push(out.at(-1) + step);
    return out;
  }
  const short = (v) => {
    const a = Math.abs(v);
    if (a >= 1e4) return `${(v / 1e4).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}만`;
    return v.toLocaleString("ko-KR", { maximumFractionDigits: a < 10 ? 1 : 0 });
  };
  const svgOpen = () => `<svg class="cchart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">`;
  const legend = (items) => `<div class="clegend">${items.map(([n, c, line]) =>
    `<span><i class="${line ? "ln" : ""}" style="background:${c}"></i>${n}</span>`).join("")}</div>`;

  // 막대 여러 개(왼쪽 눈금) + 선 하나(오른쪽 눈금). 추정(E) 칸은 옅게 + 'E'
  function barLine(t, bars, line) {
    if (!t) return `<p class="dim">실적 자료 없음</p>`;
    const n = t.labels.length, cw = (W - PL - PR) / n;
    const bv = bars.flatMap((b) => t.rows[b.key] ?? []).filter((v) => v != null);
    if (!bv.length) return `<p class="dim">실적 자료 없음</p>`;
    const yt = ticks(Math.min(0, ...bv), Math.max(0, ...bv));
    const y = (v) => PT + (1 - (v - yt[0]) / (yt.at(-1) - yt[0])) * (H - PT - PB);
    let s = svgOpen();
    for (const v of yt) s += `<line x1="${PL}" x2="${W - PR}" y1="${y(v)}" y2="${y(v)}" class="cg"/><text x="${PL - 6}" y="${y(v) + 4}" class="ct" text-anchor="end">${short(v)}</text>`;
    s += `<line x1="${PL}" x2="${W - PR}" y1="${y(0)}" y2="${y(0)}" class="c0"/>`;
    const bw = Math.min(26, (cw * 0.7) / bars.length);
    t.labels.forEach((lb, i) => {
      const cx = PL + cw * (i + 0.5);
      bars.forEach((b, k) => {
        const v = t.rows[b.key]?.[i];
        if (v == null) return;
        const x = cx - (bars.length * bw) / 2 + k * bw, y0 = y(Math.max(0, v)), y1 = y(Math.min(0, v));
        s += `<rect x="${x + 1}" y="${y0}" width="${bw - 2}" height="${Math.max(1, y1 - y0)}" rx="3" fill="${b.color}" opacity="${t.est[i] ? 0.4 : 0.9}"><title>${lb} ${b.name} ${v.toLocaleString("ko-KR")}</title></rect>`;
      });
      s += `<text x="${cx}" y="${H - 10}" class="ct" text-anchor="middle">${lb}${t.est[i] ? "E" : ""}</text>`;
    });
    if (line) {
      const lv = (t.rows[line.key] ?? []).map((v) => v);
      const ok = lv.filter((v) => v != null);
      if (ok.length) {
        const lt = ticks(Math.min(0, ...ok), Math.max(...ok));
        const ly = (v) => PT + (1 - (v - lt[0]) / (lt.at(-1) - lt[0])) * (H - PT - PB);
        for (const v of lt) s += `<text x="${W - PR + 6}" y="${ly(v) + 4}" class="ct" fill="${line.color}">${short(v)}${line.unit ?? ""}</text>`;
        const pts = lv.map((v, i) => (v == null ? null : [PL + cw * (i + 0.5), ly(v), v, i])).filter(Boolean);
        s += `<polyline points="${pts.map((p) => `${p[0]},${p[1]}`).join(" ")}" fill="none" stroke="${line.color}" stroke-width="2"/>`;
        for (const [x, yy, v, i] of pts) s += `<circle cx="${x}" cy="${yy}" r="3.5" fill="#fff" stroke="${line.color}" stroke-width="2"/>
          <text x="${x}" y="${yy - 8}" class="ct cv" text-anchor="middle" fill="${line.color}">${short(v)}${line.unit ?? ""}</text>`;
      }
    }
    return s + `</svg>` + legend([...bars.map((b) => [b.name, b.color]), ...(line ? [[line.name, line.color, true]] : [])]);
  }

  // 선 여러 개 (같은 눈금은 아님: 선마다 따로 정규화하지 않고 한 눈금). 값 글자 표시
  function lines(t, list, unit = "") {
    if (!t) return `<p class="dim">실적 자료 없음</p>`;
    const n = t.labels.length, cw = (W - PL - PR) / n;
    const all = list.flatMap((l) => t.rows[l.key] ?? []).filter((v) => v != null);
    if (!all.length) return `<p class="dim">자료 없음</p>`;
    const yt = ticks(Math.min(0, ...all), Math.max(...all));
    const y = (v) => PT + (1 - (v - yt[0]) / (yt.at(-1) - yt[0])) * (H - PT - PB);
    let s = svgOpen();
    for (const v of yt) s += `<line x1="${PL}" x2="${W - PR}" y1="${y(v)}" y2="${y(v)}" class="cg"/><text x="${PL - 6}" y="${y(v) + 4}" class="ct" text-anchor="end">${short(v)}</text>`;
    t.labels.forEach((lb, i) => { s += `<text x="${PL + cw * (i + 0.5)}" y="${H - 10}" class="ct" text-anchor="middle">${lb}${t.est[i] ? "E" : ""}</text>`; });
    for (const l of list) {
      const pts = (t.rows[l.key] ?? []).map((v, i) => (v == null ? null : [PL + cw * (i + 0.5), y(v), v])).filter(Boolean);
      if (!pts.length) continue;
      s += `<polyline points="${pts.map((p) => `${p[0]},${p[1]}`).join(" ")}" fill="none" stroke="${l.color}" stroke-width="2"/>`;
      for (const [x, yy, v] of pts) s += `<circle cx="${x}" cy="${yy}" r="3.5" fill="#fff" stroke="${l.color}" stroke-width="2"/>
        <text x="${x}" y="${yy - 8}" class="ct cv" text-anchor="middle" fill="${l.color}">${short(v)}${unit}</text>`;
    }
    return s + `</svg>` + legend(list.map((l) => [l.name, l.color, true]));
  }

  // 주가 (일봉 종가) + 평균 목표주가 점선
  const RANGES = { "1m": ["1개월", 22], "3m": ["3개월", 66], "6m": ["6개월", 130], "1y": ["1년", 250], "3y": ["3년", 800] };
  function priceChart(r, range) {
    const cl = r.closes.slice(-RANGES[range][1]);
    if (cl.length < 2) return `<p class="dim">주가 자료 없음</p>`;
    const vals = cl.map((x) => x[1]), tgt = r.cons?.target;
    const yt = ticks(Math.min(...vals), Math.max(...vals, ...(tgt && tgt < Math.max(...vals) * 1.6 ? [tgt] : [])));
    const y = (v) => PT + (1 - (v - yt[0]) / (yt.at(-1) - yt[0])) * (H - PT - PB);
    const x = (i) => PL + (i / (cl.length - 1)) * (W - PL - PR);
    let s = svgOpen();
    for (const v of yt) s += `<line x1="${PL}" x2="${W - PR}" y1="${y(v)}" y2="${y(v)}" class="cg"/><text x="${PL - 6}" y="${y(v) + 4}" class="ct" text-anchor="end">${short(v)}</text>`;
    const d = (t) => { const z = new Date(t * 1000); return `${String(z.getUTCFullYear()).slice(2)}.${z.getUTCMonth() + 1}${range === "1m" || range === "3m" ? `.${z.getUTCDate()}` : ""}`; };
    for (const i of [0, Math.round((cl.length - 1) / 3), Math.round((2 * (cl.length - 1)) / 3), cl.length - 1])
      s += `<text x="${x(i)}" y="${H - 10}" class="ct" text-anchor="${i === 0 ? "start" : i === cl.length - 1 ? "end" : "middle"}">${d(cl[i][0])}</text>`;
    const pts = vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
    s += `<polygon points="${x(0)},${H - PB} ${pts} ${x(cl.length - 1)},${H - PB}" fill="${C.price}" opacity="0.07"/>
      <polyline points="${pts}" fill="none" stroke="${C.price}" stroke-width="1.6"/>`;
    if (tgt && y(tgt) >= PT - 1) s += `<line x1="${PL}" x2="${W - PR}" y1="${y(tgt)}" y2="${y(tgt)}" stroke="${C.target}" stroke-dasharray="5 4"/>
      <text x="${W - PR + 4}" y="${y(tgt) + 4}" class="ct" fill="${C.target}">목표</text>`;
    const chg = vals.at(-1) / vals[0] - 1;
    return { svg: s + `</svg>`, chg };
  }

  // 목표주가: 증권사별 가로 막대 + 현재가 세로 점선
  function targetChart(r) {
    const list = r.reports.filter((x) => x.target);
    if (!list.length) return `<p class="dim">리포트 요약에서 목표주가를 찾지 못했습니다.</p>`;
    const price = r.info.price, max = Math.max(...list.map((x) => x.target), price) * 1.08;
    const rowH = 26, h = PT + list.length * rowH + 26, L = 96, R = 70;
    const x = (v) => L + (v / max) * (W - L - R);
    let s = `<svg class="cchart" viewBox="0 0 ${W} ${h}" preserveAspectRatio="xMidYMid meet">`;
    for (const v of ticks(0, max, 4)) if (v <= max) s += `<line x1="${x(v)}" x2="${x(v)}" y1="${PT}" y2="${h - 22}" class="cg"/><text x="${x(v)}" y="${h - 6}" class="ct" text-anchor="middle">${short(v)}</text>`;
    list.forEach((it, i) => {
      const yy = PT + i * rowH;
      s += `<text x="${L - 8}" y="${yy + 16}" class="ct" text-anchor="end">${esc(it.broker.replace(/증권|투자증권|금융투자/g, "") || it.broker)}</text>
        <rect x="${L}" y="${yy + 4}" width="${Math.max(2, x(it.target) - L)}" height="${rowH - 9}" rx="3" fill="${C.sales}" opacity="0.85"><title>${esc(it.broker)} ${it.date} ${esc(it.title)}</title></rect>
        <text x="${x(it.target) + 6}" y="${yy + 16}" class="ct">${it.target.toLocaleString("ko-KR")}</text>`;
    });
    s += `<line x1="${x(price)}" x2="${x(price)}" y1="${PT - 4}" y2="${h - 22}" stroke="${C.target}" stroke-width="1.5" stroke-dasharray="4 3"/>`;
    return s + `</svg>` + legend([["증권사 목표주가", C.sales], ["현재가", C.target, true]]);
  }

  const pct = (a, b) => (a != null && b ? `${a / b - 1 >= 0 ? "+" : ""}${((a / b - 1) * 100).toFixed(1)}%` : "-");
  const card = (title, unit, body, foot = "") => `<div class="ccard"><div class="cc-head"><b>${title}</b><small>${unit}</small></div>${body}
    ${foot ? `<small class="dim cc-foot">${foot}</small>` : ""}</div>`;

  // 위쪽: 종목 고르기 (관심 종목 칩 + 검색)
  function picker(cands, cur, results) {
    return `<div class="cpick">${cands.map((c) => `<button data-co="${c.market}" class="${c.market === cur ? "on" : ""}">${esc(c.name)}</button>`).join("")}
      <input id="co-q" type="search" placeholder="종목 검색 (이름·코드) 후 Enter" autocomplete="off">
      ${results.length ? `<div class="cres">${results.map((x) => `<button data-co="${x.market}" data-co-name="${esc(x.korean_name)}" data-co-kr="${x.kr}">${esc(x.korean_name)} <small>${x.market.slice(4)}</small></button>`).join("")}</div>` : ""}</div>`;
  }

  function render(r, opts, cands, results) {
    const top = picker(cands, r?.market ?? opts.cur, results);
    if (!r) return top + `<p class="dim">종목을 고르면 조회합니다.</p>`;
    const a = r.annual, q = r.quarter, i = r.info;
    const pc = priceChart(r, opts.range);
    const head = `<div class="chead"><div><h3>${esc(r.name)} <small>${r.code}</small></h3>
        <div class="chead-px"><b>${i.price?.toLocaleString("ko-KR") ?? "-"}원</b>
          ${r.cons?.target ? `<span class="dim">평균 목표주가</span> <b>${r.cons.target.toLocaleString("ko-KR")}원</b> <span class="chg ${r.cons.target > i.price ? "up" : "down"}">${pct(r.cons.target, i.price)}</span>` : ""}</div></div>
      <div class="chead-kv">${[["시가총액", i.cap], ["PER", i.per], ["추정 PER", i.cnsPer], ["PBR", i.pbr], ["52주 최고", i.hi52], ["52주 최저", i.lo52], ["외국인 소진율", i.foreign]]
        .filter(([, v]) => v).map(([k, v]) => `<div><small>${k}</small><b>${esc(v)}</b></div>`).join("")}
        <button data-co-chart="${r.market}" class="cgo">차트로 →</button></div></div>`;
    return top + head + `<div class="cgrid">
      ${card("매출 · 영업이익 · 영업이익률", "억원 / % · 연간", barLine(a, [{ key: "매출액", name: "매출액", color: C.sales }, { key: "영업이익", name: "영업이익", color: C.op }],
        { key: "영업이익률", name: "영업이익률", color: C.margin, unit: "%" }), "E = 증권사 추정(컨센서스), 옅은 막대")}
      ${card("분기 실적", "억원 · 최근 분기", barLine(q, [{ key: "매출액", name: "매출액", color: C.q1 }, { key: "영업이익", name: "영업이익", color: C.q2 }],
        { key: "영업이익률", name: "영업이익률", color: C.margin, unit: "%" }), "현금흐름(CAPEX·FCF)은 키 없는 출처가 없어 대신 분기 실적")}
      ${card("주당순이익 EPS", "원 · 연간", lines(a, [{ key: "EPS", name: "EPS", color: C.eps }]))}
      ${card("주가 추이", `원 · 일봉 · 기간 ${pc.chg != null ? `<b class="${pc.chg >= 0 ? "up" : "down"}">${pct(1 + pc.chg, 1)}</b>` : ""}`,
        `<div class="crange">${Object.entries(RANGES).map(([k, [n]]) => `<button data-co-range="${k}" class="${k === opts.range ? "on" : ""}">${n}</button>`).join("")}</div>${pc.svg ?? pc}`,
        "주황 점선 = 평균 목표주가 (그래프 범위 안일 때)")}
      ${card("PER 추이", "배 · 연간", lines(a, [{ key: "PER", name: "PER", color: C.per }]),
        `그해 말 주가 기준 (E는 추정 이익 기준). 이익이 아주 작으면 크게 튐.${a?.rows.PBR ? ` PBR ${a.labels.map((l, k) => a.rows.PBR[k] != null ? `${l}${a.est[k] ? "E" : ""} ${a.rows.PBR[k]}` : "").filter(Boolean).join(" · ")}` : ""}`)}
      ${card("목표주가", `원 · 증권사 ${r.reports.filter((x) => x.target).length}곳`, targetChart(r),
        `리포트 요약 글에서 '목표주가 N원'을 뽑은 값 (증권사마다 가장 최근). ${r.cons ? `네이버 평균 ${r.cons.target?.toLocaleString("ko-KR")}원 · 투자의견 ${r.cons.recomm?.toFixed(2)} (5 = 매수 쪽) · ${r.cons.date}` : ""}`)}
    </div>
    ${r.reports.length ? `<details class="creports"><summary>최근 리포트 ${r.reports.length}개</summary><ul>${r.reports.map((x) =>
      `<li><small>${x.date} · ${esc(x.broker)}</small> ${esc(x.title)}${x.target ? ` <b>${x.target.toLocaleString("ko-KR")}원</b>` : ""}</li>`).join("")}</ul></details>` : ""}
    <p class="dim">데이터: 네이버 금융 (비공식). 실적 단위 억원, 연결 기준(네이버 표 그대로). 추정치와 목표주가는 증권사 의견이며 이 앱의 판단이 아닙니다.</p>`;
  }

  return { run, render, RANGES };
})();
