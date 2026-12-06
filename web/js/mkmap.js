// 시장 지도 (추천 탭 [시장 지도]). 업종(네이버 79개) 상자 안에 종목 상자. 크기 = 시가총액, 색 = 고른 값.
//  - 오늘 등락: 모든 종목 (업종별 종목 목록에 시가총액·등락이 함께 옴, 79개 업종 약 3초)
//  - 5일 등락 / 외국인+기관 5일 순매수(시가총액 대비): [국내 수급] 검색으로 받은 시가총액 상위 약 190종목만 (나머지는 회색)
//  - 업종마다 시가총액 상위 TOP개만 그리고 나머지는 '그 외 N개' 상자. 업종 색 = 그 안 종목 값의 시가총액 가중 평균
// 키 없음, 비공식 (네이버). 참고용이며 매수/매도 권유가 아니다.

const MarketMap = (() => {
  const TOP = 15;

  async function run(onProgress, isCancelled) {
    const startedAt = new Date();
    const excluded = {};
    const industries = await Api.getKrIndustries();
    const sectors = [];
    for (let k = 0; k < industries.length; k++) {
      if (isCancelled()) return null;
      const g = industries[k];
      onProgress(k, industries.length, { korean_name: g.name });
      try {
        const list = (await Api.getKrIndustryStocks(g.no)).filter((s) => s.mv > 0);
        if (!list.length) continue;
        list.sort((a, b) => b.mv - a.mv);
        const cap = list.reduce((a, s) => a + s.mv, 0);
        const rest = list.slice(TOP);
        sectors.push({ no: g.no, name: g.name, cap, n: list.length, rise: g.rise, fall: g.fall,
          d1: list.reduce((a, s) => a + s.mv * (s.changeRate ?? 0), 0) / cap,
          top: list.slice(0, TOP).map((s) => ({ code: s.code, name: s.name, mv: s.mv, d1: s.changeRate, kr: s.kr })),
          rest: { n: rest.length, mv: rest.reduce((a, s) => a + s.mv, 0),
            d1: rest.length ? rest.reduce((a, s) => a + s.mv * (s.changeRate ?? 0), 0) / Math.max(1, rest.reduce((a, s) => a + s.mv, 0)) : null } });
      } catch {
        excluded["업종 조회 실패"] = (excluded["업종 조회 실패"] ?? 0) + 1;
      }
    }
    onProgress(industries.length, industries.length, null);
    sectors.sort((a, b) => b.cap - a.cap);
    return { mode: "mkmap", sectors, excluded, checked: industries.length, startedAt, finishedAt: new Date() };
  }

  // ---------- 상자 나누기 (squarified treemap) ----------
  // values: 내림차순 숫자, rect: {x, y, w, h} → 같은 순서의 사각형들
  function squarify(values, rect) {
    const total = values.reduce((a, v) => a + v, 0);
    const out = [];
    if (!(total > 0)) return values.map(() => ({ x: rect.x, y: rect.y, w: 0, h: 0 }));
    let { x, y, w, h } = rect;
    const scale = (w * h) / total;
    const areas = values.map((v) => v * scale);
    const worst = (row, len) => {
      const s = row.reduce((a, v) => a + v, 0), mx = Math.max(...row), mn = Math.min(...row);
      return Math.max((len * len * mx) / (s * s), (s * s) / (len * len * mn));
    };
    const layout = (row) => {
      const s = row.reduce((a, v) => a + v, 0);
      if (w >= h) {
        const cw = s / h; let yy = y;
        for (const a of row) { out.push({ x, y: yy, w: cw, h: a / cw }); yy += a / cw; }
        x += cw; w -= cw;
      } else {
        const rh = s / w; let xx = x;
        for (const a of row) { out.push({ x: xx, y, w: a / rh, h: rh }); xx += a / rh; }
        y += rh; h -= rh;
      }
    };
    let row = [], i = 0;
    while (i < areas.length) {
      const len = Math.min(w, h), cand = [...row, areas[i]];
      if (!row.length || worst(cand, len) <= worst(row, len)) { row = cand; i++; }
      else { layout(row); row = []; }
    }
    if (row.length) layout(row);
    return out;
  }

  // ---------- 색 ----------
  // 오늘·5일 등락: ±1·2·3% 단계 / 외국인+기관 5일: 시가총액 대비 ±0.1·0.3·0.6%
  const STEPS = { d1: [0.01, 0.02, 0.03], d5: [0.02, 0.05, 0.1], flow: [0.001, 0.003, 0.006] };
  const UP = ["#f2b8b8", "#e06666", "#c62828"], DOWN = ["#b9cbf0", "#5f86de", "#1e4fbf"], FLAT = "#d9dde3", NONE = "#eef0f3";
  function color(v, mode) {
    if (v == null || !Number.isFinite(v)) return NONE;
    const s = STEPS[mode], a = Math.abs(v);
    if (a < s[0] * 0.3) return FLAT;
    const k = a >= s[2] ? 2 : a >= s[1] ? 1 : 0;
    return v > 0 ? UP[k] : DOWN[k];
  }
  const ink = (bg) => ([UP[1], UP[2], DOWN[1], DOWN[2]].includes(bg) ? "#fff" : "#1c2026");

  // 종목 값 (모드별). stats = 국내 수급 결과의 종목별 값
  function stockVal(s, mode, stats) {
    if (mode === "d1") return s.d1;
    const t = stats?.[s.code];
    if (!t) return null;
    return mode === "d5" ? t.chg5 : s.mv > 0 ? t.amt5 / s.mv : null;
  }
  function sectorVal(sec, mode, stats) {
    if (mode === "d1") return sec.d1;
    let w = 0, v = 0;
    for (const s of sec.top) { const x = stockVal(s, mode, stats); if (x != null) { w += s.mv; v += s.mv * x; } }
    return w > 0 ? v / w : null;
  }
  const fmtVal = (v, mode) => (v == null ? "-" : mode === "flow" ? `${v > 0 ? "+" : ""}${(v * 100).toFixed(2)}%` : fmtPct(v));
  const fmtCap = (won) => (won >= 1e12 ? `${(won / 1e12).toFixed(won >= 1e14 ? 0 : 1)}조` : `${Math.round(won / 1e8).toLocaleString("ko-KR")}억`);

  // ---------- 그리기 ----------
  const W = 1000, H = 600; // 계산용 크기 (화면에는 %로 늘려 그린다)
  const MODES = [["d1", "오늘 등락"], ["d5", "5일 등락"], ["flow", "외국인+기관 5일"]];

  function render(r, opts, stats) {
    const mode = opts.mode ?? "d1";
    const needStats = mode !== "d1" && !stats;
    const ctrl = `<div class="map-ctrl">
        <div class="seg">${MODES.map(([k, n]) => `<button data-map-mode="${k}" class="${k === mode ? "on" : ""}">${n}</button>`).join("")}</div>
        ${opts.focus != null ? `<button class="map-back" data-map-back>← 전체 업종</button>` : ""}
        <div class="map-legend">${legend(mode)}</div>
      </div>
      ${needStats ? `<div class="btc warn">'${MODES.find((m) => m[0] === mode)[1]}'은 [국내 수급] 검색 결과의 종목별 값을 씁니다. [국내 수급]에서 '검색 시작'을 한 번 누르세요. 지금은 회색으로 보입니다.</div>`
        : mode !== "d1" ? `<p class="dim">[국내 수급] 검색으로 받은 시가총액 상위 약 190종목만 색이 있습니다 (나머지 회색).</p>` : ""}`;
    const secs = opts.focus != null ? r.sectors.filter((s) => s.no === opts.focus) : r.sectors;
    return ctrl + `<div class="map-box">${treemapHtml(secs, mode, stats, opts.focus != null)}</div>`
      + listHtml(r.sectors, mode, stats, opts.open)
      + `<p class="dim">크기 = 시가총액, 업종마다 상위 ${TOP}종목 + '그 외'. 업종 이름을 누르면 그 업종만, 종목을 누르면 차트로 갑니다.
        데이터: 네이버 (비공식). 참고용이며 매수/매도 권유가 아닙니다.</p>`;
  }

  function legend(mode) {
    const s = STEPS[mode], f = (v) => (mode === "flow" ? `${(v * 100).toFixed(1)}%` : `${(v * 100).toFixed(0)}%`);
    return [...DOWN].reverse().map((c, i) => `<span style="background:${c};color:${i < 2 ? "#fff" : "#1c2026"}">−${f(s[2 - i])}</span>`).join("")
      + `<span style="background:${FLAT}">0</span>`
      + UP.map((c, i) => `<span style="background:${c};color:${i > 0 ? "#fff" : "#1c2026"}">+${f(s[i])}</span>`).join("");
  }

  function treemapHtml(secs, mode, stats, focused) {
    const rects = squarify(secs.map((s) => s.cap), { x: 0, y: 0, w: W, h: H });
    const pct = (v, total) => `${(v / total * 100).toFixed(3)}%`;
    return secs.map((sec, i) => {
      const R = rects[i];
      if (R.w < 2 || R.h < 2) return "";
      const head = R.h > 34 && R.w > 50 ? 18 : 0; // 업종 이름 띠 (계산 단위)
      const sv = sectorVal(sec, mode, stats);
      const items = sec.top.map((s) => ({ ...s, val: s.mv })).concat(sec.rest.n ? [{ rest: true, val: sec.rest.mv, n: sec.rest.n, d1: sec.rest.d1 }] : []);
      // 종목 상자는 업종 칸 안에 그리므로 업종 칸 기준 좌표로 계산하고 %도 업종 칸 기준
      const inner = squarify(items.map((x) => x.val), { x: 1, y: head + 1, w: R.w - 2, h: R.h - head - 2 });
      const tiles = items.map((s, k) => {
        const q = inner[k];
        if (q.w < 1 || q.h < 1) return "";
        const v = s.rest ? (mode === "d1" ? s.d1 : null) : stockVal(s, mode, stats);
        const bg = color(v, mode), big = q.w > 46 && q.h > 26, huge = q.w > 90 && q.h > 46;
        const label = s.rest ? `그 외 ${s.n}` : s.name;
        return `<div class="map-tile${s.rest ? " rest" : ""}" ${s.rest ? "" : `data-map-go="${s.code}" data-name="${esc(s.name)}" data-kr="${s.kr}"`}
          title="${esc(label)} · ${fmtCap(s.val)} · ${fmtVal(v, mode)}"
          style="left:${pct(q.x, R.w)};top:${pct(q.y, R.h)};width:${pct(q.w, R.w)};height:${pct(q.h, R.h)};background:${bg};color:${ink(bg)}">
          ${big ? `<b style="font-size:${huge ? 13 : 11}px">${esc(label)}</b><span>${fmtVal(v, mode)}</span>` : ""}</div>`;
      }).join("");
      return `<div class="map-sec" style="left:${pct(R.x, W)};top:${pct(R.y, H)};width:${pct(R.w, W)};height:${pct(R.h, H)}">
          ${head ? `<div class="map-head" style="height:${pct(head, R.h)}" data-focus="${sec.no}" title="${esc(sec.name)} 업종만 보기"><b>${esc(sec.name)}</b> <span class="${sv > 0 ? "up" : sv < 0 ? "down" : ""}">${fmtVal(sv, mode)}</span></div>` : ""}
          ${tiles}</div>`;
    }).join("");
  }

  // 폰: 업종 목록 + 막대. 누르면 상위 종목 펼침
  function listHtml(secs, mode, stats, open) {
    const vals = secs.map((s) => sectorVal(s, mode, stats));
    const mx = Math.max(0.0001, ...vals.filter((v) => v != null).map(Math.abs));
    const rows = secs.map((s, i) => {
      const v = vals[i], w = v == null ? 0 : Math.abs(v) / mx * 50;
      const detail = open === s.no ? `<div class="map-list-stocks">${s.top.map((t) => {
        const tv = stockVal(t, mode, stats);
        return `<div data-map-go="${t.code}" data-name="${esc(t.name)}" data-kr="${t.kr}"><span>${esc(t.name)}</span><small>${fmtCap(t.mv)}</small>
          <b class="${tv > 0 ? "up" : tv < 0 ? "down" : ""}">${fmtVal(tv, mode)}</b></div>`;
      }).join("")}</div>` : "";
      return `<div class="map-list-row" data-map-open="${s.no}"><span class="nm">${esc(s.name)}<small>${fmtCap(s.cap)} · ${s.n}종목</small></span>
          <span class="bar"><i style="${v >= 0 ? "left:50%" : `right:50%`};width:${w}%;background:${v >= 0 ? UP[1] : DOWN[1]}"></i></span>
          <b class="${v > 0 ? "up" : v < 0 ? "down" : ""}">${fmtVal(v, mode)}</b></div>${detail}`;
    }).join("");
    return `<div class="map-list">${rows}</div>`;
  }

  return { run, render, squarify };
})();
