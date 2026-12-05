// 10단계: 분석 도구 — 스윙 고점/저점, 추세선.
// 공통 규칙 (CLAUDE.md '분석 도구'):
//  - 전부 기본 꺼짐, 한 번에 하나만 켠다. 켜져 있는 동안 이동평균선을 숨길 수 있다.
//  - 가장 최근 구조 하나만 그린다. 판단 근거는 오른쪽 패널에 글로 쓴다.
//  - 자동 해석은 '후보'. 기준점은 직접 끌어서 고칠 수 있다.
// 이후 단계(차트 패턴, ABC, 엘리어트)도 TOOL_DEFS에 추가해 같은 틀을 쓴다.

const TOOL_DEFS = [
  { id: "trend", group: "ana", name: "추세선", desc: "최근 확정 저점 2개를 이은 지지선, 고점 2개를 이은 저항선" },
  { id: "pattern", group: "ana", name: "차트 패턴", desc: "삼각형·웨지·플래그·박스 중 가장 최근 패턴 1개 (추세선 2개 + 돌파/무효/목표가)" },
  { id: "abc", group: "ana", name: "ABC", desc: "최근 스윙 세 점 A·B·C와 목표가 (AB와 같은 길이 1.0, 1.618), 무효 가격 = A" },
  { id: "elliott", group: "ana", name: "엘리어트 파동", desc: "기본 규칙 3개를 지키는 가장 최근 1-5파와 뒤따르는 A-B-C" },
  { id: "fib", group: "draw", name: "피보나치 되돌림", desc: "가장 최근 스윙 고점↔저점 구간의 38.2 / 50 / 61.8% 되돌림 가격 (두 점을 눌러 직접 찍기 가능)" },
  { id: "rr", group: "draw", name: "손익비", desc: "진입·손절·목표 세 가격을 눌러 위험 %, 기대 %, 손익비, 그 뒤 어느 쪽에 먼저 닿았는지", plain: true },
  { id: "ruler", group: "draw", name: "자 (몇 % 움직였나)", desc: "가격 칸을 두 번 눌러 두 점 사이 변화율·가격 차이·봉 수·시간을 잰다", plain: true },
];

const Tools = (() => {
  const COLORS = { support: "#1e5bd8", resistance: "#d92b2b", manual: "#3a3f47",
    breakout: "#b07800", invalid: "#66707c", target: "#1f7a3a", abc: "#6b4fd8", wave: "#0e7c86", fib: "#c26a00" };
  const FIB_RATIOS = [0.382, 0.5, 0.618];
  const FIB_LOOKBACK = 200; // 피보나치 자동 구간은 최근 이 봉 수 안의 스윙에서만 (가장 최근 구조)
  const MEASURE_TOOLS = ["ruler", "fib"]; // 두 번 눌러 두 점을 찍는 도구
  const HIT_PX = 10;          // 기준점을 잡을 수 있는 거리
  const overrides = new Map(); // "코인|봉" -> { support: {a,b}, resistance: {a,b} } (끌어서 고친 자동 선)
  let model = { lines: [], points: [], info: null };
  let drawing = null;        // 직접 긋기 중: { a?: {t,p}, hover?: {x,y} }
  let drag = null;           // 끄는 중: { lineId, end }
  let measuring = null;      // 자: 첫 점을 누른 뒤 { a: {t,p}, hover?: {t,p} }
  let downAt = null;         // 누른 위치 (차트를 끌어 움직인 것은 클릭으로 보지 않기 위해)
  let dragged = false;
  let rrDraft = null;        // 손익비: 찍는 중 { entry, stop?, hover? }
  const RR_FEE = 0.001;      // 왕복 수수료 (업비트 0.05% × 2)       // 방금 점을 끌었음 (그 뒤 클릭은 무시)

  const key = () => `${state.market}|${state.unit}`;
  const ts = () => chart.timeScale();
  const loadManual = () => store.get(`manualLines:${key()}`, []);
  const saveManual = (list) => store.set(`manualLines:${key()}`, list);

  let indexOf = new Map(); // 봉 time -> 위치
  const at = (pt) => indexOf.get(pt.t);

  // 선 위의 가격: 봉 위치 기준 직선
  function lineValue(line, i) {
    const ia = at(line.a), ib = at(line.b);
    if (ia == null || ib == null || ia === ib) return null;
    return line.a.p + ((line.b.p - line.a.p) * (i - ia)) / (ib - ia);
  }

  // ---------- 계산 ----------
  function compute() {
    indexOf = new Map(state.bars.map((b, i) => [b.time, i]));
    model = { lines: [], points: [], levels: [], handles: [], info: null, pattern: null, abc: null, wave: null };
    if (state.tool === "pattern" && state.bars.length >= 10) return computePattern();
    if (state.tool === "abc" && state.bars.length >= 10) return computeAbc();
    if (state.tool === "elliott" && state.bars.length >= 10) return computeElliott();
    if (state.tool === "ruler") return computeRuler();
    if (state.tool === "fib") return computeFib();
    if (state.tool === "rr") return computeRR();
    if (state.tool !== "trend" || state.bars.length < 10) return;

    const bars = state.bars;
    const sw = Ind.swings(bars, state.swingN);
    const conf = (type) => sw.filter((s) => s.type === type && s.confirmed);
    const pt = (s) => ({ t: bars[s.i].time, p: s.price });
    const ov = overrides.get(key()) ?? {};

    const autoLine = (id, type) => {
      if (ov[id]) return { id, kind: id, auto: true, edited: true, ...ov[id] };
      const c = conf(type).slice(-2);
      if (c.length < 2) return null;
      return { id, kind: id, auto: true, edited: false, a: pt(c[0]), b: pt(c[1]) };
    };
    const support = autoLine("support", "L");
    const resistance = autoLine("resistance", "H");
    for (const l of [support, resistance]) if (l) model.lines.push(l);
    for (const m of loadManual()) model.lines.push({ ...m, kind: "manual", auto: false });

    // 기준점 (실선 원) + 마지막 확정 점 뒤의 미확정 후보 (점선 원)
    for (const l of model.lines) {
      model.points.push({ ...l.a, kind: l.kind, confirmed: true });
      model.points.push({ ...l.b, kind: l.kind, confirmed: true });
    }
    const unconfirmed = sw.filter((s) => !s.confirmed);
    for (const s of unconfirmed) model.points.push({ ...pt(s), kind: s.type === "H" ? "resistance" : "support", confirmed: false });

    model.info = { support, resistance, unconfirmed, lastConfirmed: { H: conf("H").at(-1), L: conf("L").at(-1) } };
  }

  // 차트 패턴: 가장 최근 패턴 1개 (Ind.chartPattern). 기준점을 끌어 고치면 그 선으로 다시 판정한다.
  function computePattern() {
    const bars = state.bars;
    const ov = overrides.get(key()) ?? {};
    let res = Ind.chartPattern(bars, state.swingN);
    const toIdx = (l) => {
      let a = { ia: at(l.a), pa: l.a.p }, b = { ia: at(l.b), pa: l.b.p };
      if (a.ia == null || b.ia == null) return null;
      if (a.ia > b.ia) [a, b] = [b, a]; // 끌다가 순서가 바뀌어도 왼쪽이 시작점
      return { ia: a.ia, pa: a.pa, ib: b.ia, pb: b.pa };
    };
    const edited = !!(ov.upper || ov.lower);
    if (edited) {
      const U = ov.upper ? toIdx(ov.upper) : res.upper, L = ov.lower ? toIdx(ov.lower) : res.lower;
      res = U && L ? Ind.classifyPattern(bars, U, L) : { type: null, reason: "기준점이 불러온 봉 범위 밖" };
    }
    model.pattern = { ...res, edited };
    // 해당 없음이면 아무것도 그리지 않는다. (직접 고치는 중이면 고칠 수 있게 선은 남긴다)
    if (!res.upper || !res.lower || (!res.type && !edited)) return;

    const last = bars.length - 1;
    const until = res.apex != null ? Math.min(res.apex, last + 3) : last + 3;
    const toLine = (id, kind, l) => ({ id, kind, auto: true, edited: !!ov[id], until,
      a: { t: bars[l.ia].time, p: l.pa }, b: { t: bars[l.ib].time, p: l.pb } });
    model.lines.push(toLine("upper", "resistance", res.upper), toLine("lower", "support", res.lower));
    for (const l of model.lines) {
      model.points.push({ ...l.a, kind: l.kind, confirmed: true });
      model.points.push({ ...l.b, kind: l.kind, confirmed: true });
    }
    if (!res.type) return;
    for (const sc of res.scenarios) {
      if (res.scenarios.length === 1) {
        model.levels.push({ p: sc.breakoutPrice, kind: "breakout" }, { p: sc.invalid, kind: "invalid" });
      }
      model.levels.push({ p: sc.target, kind: "target" });
    }
    model.levelFrom = res.end;
  }

  // ABC: 가장 최근 세 점 (Ind.abc). 점을 끌어 고치면 그 세 점으로 다시 계산한다.
  function computeAbc() {
    const bars = state.bars;
    const ov = (overrides.get(key()) ?? {}).abc;
    let res = Ind.abc(bars, state.swingN);
    if (ov) {
      const idx = (q) => ({ i: at(q), p: q.p });
      const [A, B, C] = ["A", "B", "C"].map((k) => idx(ov[k]));
      res = [A, B, C].every((q) => q.i != null) ? Ind.abcFrom(bars, A, B, C)
        : { type: null, reason: "점이 불러온 봉 범위 밖" };
    }
    model.abc = { ...res, edited: !!ov };
    if (!res.A || (!res.type && !ov)) return; // 해당 없음이면 그리지 않는다 (고치는 중이면 남긴다)
    ["A", "B", "C"].forEach((k, n) => {
      const q = res[k];
      // 저점 글자는 아래, 고점 글자는 위 (상승 ABC는 A·C가 저점)
      const low = (n !== 1) === (res.A.p < res.B.p);
      model.handles.push({ id: k, label: k, color: COLORS.abc, low, t: bars[q.i].time, p: q.p });
      model.points.push({ t: bars[q.i].time, p: q.p, kind: "abc", confirmed: true });
    });
    if (!res.type) return;
    model.levels.push({ p: res.t1, kind: "target" }, { p: res.t1618, kind: "target" }, { p: res.invalid, kind: "invalid" });
    model.levelFrom = res.C.i;
  }

  // 엘리어트 파동: 기본 규칙을 지키는 가장 최근 1-5파 (+ A-B-C). 점을 끌어 고치면 규칙을 다시 확인한다.
  function computeElliott() {
    const bars = state.bars;
    const ov = (overrides.get(key()) ?? {}).elliott;
    let res = Ind.elliott(bars, state.swingN);
    if (ov) {
      const pts = Object.keys(ov).sort((a, b) => Ind.ELLIOTT_LABELS.indexOf(a) - Ind.ELLIOTT_LABELS.indexOf(b))
        .map((k) => ({ i: at(ov[k]), p: ov[k].p }));
      res = pts.every((q) => q.i != null) ? Ind.elliottFrom(bars, pts) : { type: null, reason: "점이 불러온 봉 범위 밖", pts: null };
    }
    model.wave = { ...res, edited: !!ov };
    if (!res.pts || (!res.type && !ov)) return; // 규칙에 맞는 후보가 없으면 그리지 않는다
    const up = res.pts[1].p > res.pts[0].p;
    res.pts.forEach((q, k) => {
      const id = Ind.ELLIOTT_LABELS[k];
      model.handles.push({ id, label: k === 0 ? "" : id, color: k <= 5 ? COLORS.wave : COLORS.abc,
        low: (k % 2 === 0) === up, t: bars[q.i].time, p: q.p });
      model.points.push({ t: bars[q.i].time, p: q.p, kind: k <= 5 ? "wave" : "abc", confirmed: true });
    });
    // 다음 파동 예상: 예상 가격(녹색)과 무효 가격(회색)을 마지막 점부터 오른쪽으로 짧은 점선
    const nx = res.type && res.next;
    if (nx) {
      for (const t of nx.targets) model.levels.push({ p: t.p, kind: "target" });
      model.levels.push({ p: nx.invalid, kind: "invalid" });
      model.levelFrom = nx.from;
    }
  }

  // 자: 두 점 (첫 점을 누른 뒤에는 마우스 위치까지 미리 보기). 잰 값은 패널에 글로.
  function computeRuler() {
    const saved = (overrides.get(key()) ?? {}).ruler;
    const r = measuring ? { a: measuring.a, b: measuring.hover ?? null, live: true } : saved;
    if (!r?.a) return;
    model.ruler = r;
    if (r.live || !r.b) return;
    for (const id of ["a", "b"]) { // 끝점은 끌어서 고칠 수 있다
      model.handles.push({ id, label: "", color: COLORS.manual, t: r[id].t, p: r[id].p });
      model.points.push({ t: r[id].t, p: r[id].p, kind: "manual", confirmed: true });
    }
  }

  // 피보나치 되돌림: 자동 구간 = 지금 진행 중인 큰 다리 1개 (후보).
  //  - 최근 200봉 안의 확정 스윙만 본다
  //  - 하락 다리: 그 뒤로 한 번도 넘지 않은 확정 스윙 고점 중 가장 앞의 것(= 다리의 꼭대기) → 그 뒤 최저가
  //  - 상승 다리: 그 뒤로 한 번도 깨지지 않은 확정 스윙 저점 중 가장 앞의 것 → 그 뒤 최고가
  //  - 둘 중 현재가가 0~100% 되돌림 안에 있는 것, 그중 움직임이 큰 것 (둘 다 아니면 큰 것)
  //  - 끝점이 오른쪽 N봉 안이면 미확정. 두 번 눌러 직접 찍거나 끝점을 끌어 고칠 수 있다.
  function autoFibLeg(bars, n) {
    const last = bars.length - 1;
    const alt = Ind.altSwings(bars, n);
    const sufHi = [], sufLo = [];
    for (let i = last, hi = -Infinity, lo = Infinity; i >= 0; i--) {
      hi = Math.max(hi, bars[i].high); lo = Math.min(lo, bars[i].low);
      sufHi[i] = hi; sufLo[i] = lo;
    }
    const legs = [];
    for (const type of ["H", "L"]) {
      const s = alt.find((x) => x.type === type && x.i < last && x.i >= last - FIB_LOOKBACK
        && (type === "H" ? sufHi[x.i + 1] <= x.price : sufLo[x.i + 1] >= x.price));
      if (!s) continue;
      let ei = s.i + 1;
      for (let i = s.i + 1; i <= last; i++) {
        if (type === "H" ? bars[i].low <= bars[ei].low : bars[i].high >= bars[ei].high) ei = i;
      }
      const ep = type === "H" ? bars[ei].low : bars[ei].high;
      const now = (bars[last].close - ep) / (s.price - ep);
      legs.push({ s, ei, ep, size: Math.abs(s.price / ep - 1), inside: now >= 0 && now <= 1 });
    }
    if (!legs.length) return null;
    legs.sort((x, y) => (y.inside - x.inside) || (y.size - x.size));
    return legs[0];
  }

  function computeFib() {
    const bars = state.bars, last = bars.length - 1;
    const ov = (overrides.get(key()) ?? {}).fib;
    let a, b, extending = false;
    if (measuring) { a = measuring.a; b = measuring.hover ?? null; }
    else if (ov) { a = ov.a; b = ov.b; }
    else {
      const leg = autoFibLeg(bars, state.swingN);
      if (!leg) { model.fib = { reason: "기준이 될 확정 고점·저점이 없음" }; return; }
      a = { t: bars[leg.s.i].time, p: leg.s.price };
      b = { t: bars[leg.ei].time, p: leg.ep };
      extending = leg.ei > last - state.swingN;
    }
    model.fib = { a, b, extending, live: !!measuring, edited: !!ov };
    if (!b) return;
    const ia = at(a), ib = at(b);
    if (ia == null || ib == null || a.p === b.p) return;
    for (const r of FIB_RATIOS) {
      model.levels.push({ p: b.p + (a.p - b.p) * r, kind: "fib", label: (r * 100).toFixed(1).replace(".0", "") });
    }
    model.levelFrom = Math.min(ia, ib);
    if (measuring) return;
    for (const id of ["a", "b"]) {
      model.handles.push({ id, label: "", color: COLORS.invalid, t: model.fib[id].t, p: model.fib[id].p });
      model.points.push({ t: model.fib[id].t, p: model.fib[id].p, kind: "invalid", confirmed: true });
    }
  }

  // 손익비: 진입 → 손절 → 목표 순서로 찍는다. 찍는 중에는 마우스 위치가 다음 가격.
  function computeRR() {
    const d = rrDraft;
    const saved = (overrides.get(key()) ?? {}).rr;
    const r = d ? { entry: d.entry, stop: d.stop ?? d.hover ?? null, target: d.stop ? d.hover ?? null : null, live: true,
      step: d.stop ? "target" : "stop" } : saved;
    if (!r?.entry) return;
    model.rr = r;
    if (r.live || !r.stop || !r.target) return;
    for (const id of ["target", "entry", "stop"]) { // 세 가격 모두 끌어서 고칠 수 있다
      model.handles.push({ id, label: "", color: COLORS.manual, t: id === "entry" ? r.entry.t : r.entry.t, p: r[id].p });
    }
  }

  // ---------- 그리기 (프리미티브) ----------
  const prim = {
    requestUpdate: null,
    attached({ requestUpdate }) { this.requestUpdate = requestUpdate; },
    detached() {},
    updateAllViews() {},
    paneViews() {
      return [{
        zOrder: () => "top",
        renderer: () => ({
          draw(target) {
            target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => draw(ctx, mediaSize));
          },
        }),
      }];
    },
  };

  function xy(i, p) {
    const x = ts().logicalToCoordinate(i);
    const y = candles.priceToCoordinate(p);
    return x == null || y == null ? null : { x, y };
  }

  function draw(ctx, size) {
    if (!state.tool) return;
    const last = state.bars.length - 1;
    ctx.save();
    ctx.lineWidth = 1.5;
    for (const l of model.lines) {
      const ia = at(l.a), ib = at(l.b);
      if (ia == null || ib == null || ia === ib) continue;
      const from = Math.min(ia, ib);
      const p1 = xy(from, lineValue(l, from));
      const end = l.until ?? last + 3; // 오른쪽 끝까지 연장 (패턴은 꼭짓점까지)
      const p2 = xy(end, lineValue(l, end));
      if (!p1 || !p2) continue;
      ctx.strokeStyle = COLORS[l.kind];
      ctx.globalAlpha = l.auto ? 0.85 : 1;
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
    }
    // 패턴 가격 선 (돌파/무효/목표가): 마지막 기준점부터 오른쪽으로 짧은 점선. 값은 패널에 글로.
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = 1;
    const offscreen = { top: [], bottom: [] }; // 화면 밖 가격 선 (가장자리에 화살표로만 알림)
    for (const lv of model.levels) {
      const p1 = xy(model.levelFrom, lv.p), p2 = xy(last + 6, lv.p);
      if (!p1 || !p2) continue;
      if (p2.y < 0) { offscreen.top.push(lv); continue; }
      if (p2.y > size.height) { offscreen.bottom.push(lv); continue; }
      ctx.strokeStyle = COLORS[lv.kind];
      ctx.setLineDash(lv.kind === "target" ? [6, 3] : lv.kind === "fib" ? [4, 3] : [2, 3]);
      ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
      if (lv.label) { // 비율만 작게 (가격은 패널에)
        ctx.fillStyle = COLORS[lv.kind];
        ctx.font = "10px 'Malgun Gothic', sans-serif";
        ctx.textAlign = "right"; // 선 오른쪽 끝(화면 안) 바로 위
        ctx.textBaseline = "bottom";
        ctx.fillText(lv.label, Math.min(p2.x, size.width) - 4, p2.y - 1);
      }
    }
    // 화살표 + 개수. 색은 선 종류별 (목표 녹색, 무효 회색 …). 값은 패널에 글로.
    const ax = xy(last + 3, model.levels[0]?.p ?? 0)?.x;
    if (ax != null) {
      ctx.setLineDash([]);
      ctx.font = "bold 11px 'Malgun Gothic', sans-serif";
      ctx.textAlign = "left";
      for (const [edge, list] of Object.entries(offscreen)) {
        const kinds = [...new Set(list.map((l) => l.kind))];
        kinds.forEach((kind, k) => {
          const n = list.filter((l) => l.kind === kind).length;
          const y = edge === "top" ? 6 + k * 14 : size.height - 6 - k * 14;
          const dy = edge === "top" ? -1 : 1;
          ctx.fillStyle = COLORS[kind];
          ctx.beginPath(); // 위/아래를 가리키는 작은 삼각형
          ctx.moveTo(ax - 5, y - dy * 4); ctx.lineTo(ax + 5, y - dy * 4); ctx.lineTo(ax, y + dy * 4); ctx.closePath();
          ctx.fill();
          ctx.textBaseline = "middle";
          ctx.fillText(String(n), ax + 8, y);
        });
      }
    }
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = 1;
    // ABC, 엘리어트: 점을 차례로 잇는 선과 글자 (구간 색 = 끝 점의 색)
    if (model.handles.length >= 2 && state.tool !== "rr") {
      const cs = model.handles.map((h) => { const i = at(h); return i == null ? null : xy(i, h.p); });
      if (cs.every(Boolean)) {
        ctx.setLineDash([]);
        for (let k = 1; k < cs.length; k++) {
          ctx.strokeStyle = model.handles[k].color;
          ctx.beginPath(); ctx.moveTo(cs[k - 1].x, cs[k - 1].y); ctx.lineTo(cs[k].x, cs[k].y); ctx.stroke();
        }
        ctx.font = "bold 12px 'Malgun Gothic', sans-serif";
        ctx.textAlign = "center";
        model.handles.forEach((h, k) => {
          if (!h.label) return;
          ctx.fillStyle = h.color;
          ctx.textBaseline = h.low ? "top" : "bottom";
          ctx.fillText(h.label, cs[k].x, cs[k].y + (h.low ? 8 : -8));
        });
      }
    }
    if (model.ruler) drawRuler(ctx);
    if (model.rr) drawRR(ctx);
    for (const p of model.points) {
      const i = at(p);
      const c = i == null ? null : xy(i, p.p);
      if (!c) continue;
      ctx.beginPath();
      ctx.arc(c.x, c.y, p.confirmed ? 4 : 5, 0, Math.PI * 2);
      ctx.strokeStyle = COLORS[p.kind];
      if (p.confirmed) {
        ctx.setLineDash([]);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
      } else {
        ctx.setLineDash([2, 2]); // 미확정 점은 점선
      }
      ctx.stroke();
    }
    // 직접 긋기 미리보기
    if (drawing?.a && drawing.hover) {
      const i = at(drawing.a);
      const c = i == null ? null : xy(i, drawing.a.p);
      if (c) {
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = COLORS.manual;
        ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(drawing.hover.x, drawing.hover.y); ctx.stroke();
      }
    }
    ctx.restore();
  }

  // 자: 두 점을 잇는 화살표와 옅은 상자 (오르면 빨강, 내리면 파랑). 숫자는 패널에.
  function drawRuler(ctx) {
    const { a, b } = model.ruler;
    const ia = at(a);
    const ca = ia == null ? null : xy(ia, a.p);
    if (!ca) return;
    ctx.setLineDash([]);
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = COLORS.manual;
    ctx.beginPath(); ctx.arc(ca.x, ca.y, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    const ib = b ? at(b) : null;
    const cb = ib == null ? null : xy(ib, b.p);
    if (!cb) return;
    const color = b.p >= a.p ? COLORS.resistance : COLORS.support; // 상승 빨강 / 하락 파랑 (차트 색과 같음)
    ctx.globalAlpha = 0.08;
    ctx.fillStyle = color;
    ctx.fillRect(Math.min(ca.x, cb.x), Math.min(ca.y, cb.y), Math.abs(cb.x - ca.x), Math.abs(cb.y - ca.y));
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(ca.x, ca.y); ctx.lineTo(cb.x, cb.y); ctx.stroke();
    const ang = Math.atan2(cb.y - ca.y, cb.x - ca.x); // 끝점 화살촉
    ctx.beginPath();
    ctx.moveTo(cb.x, cb.y);
    ctx.lineTo(cb.x - 9 * Math.cos(ang - 0.4), cb.y - 9 * Math.sin(ang - 0.4));
    ctx.moveTo(cb.x, cb.y);
    ctx.lineTo(cb.x - 9 * Math.cos(ang + 0.4), cb.y - 9 * Math.sin(ang + 0.4));
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // 손익비: 진입가에서 목표까지 옅은 녹색, 손절까지 옅은 빨강 상자. 숫자는 패널에.
  function drawRR(ctx) {
    const { entry, stop, target } = model.rr;
    const ie = at(entry);
    if (ie == null) return;
    const last = state.bars.length - 1;
    const x1 = ts().logicalToCoordinate(ie), x2 = ts().logicalToCoordinate(Math.max(ie + 15, last + 3));
    const ye = candles.priceToCoordinate(entry.p);
    if (x1 == null || x2 == null || ye == null) return;
    ctx.setLineDash([]);
    for (const [q, color] of [[target, COLORS.target], [stop, COLORS.resistance]]) {
      const y = q ? candles.priceToCoordinate(q.p) : null;
      if (y == null) continue;
      ctx.globalAlpha = 0.1;
      ctx.fillStyle = color;
      ctx.fillRect(x1, Math.min(ye, y), x2 - x1, Math.abs(y - ye));
      ctx.globalAlpha = 0.8;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = COLORS.manual;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(x1, ye); ctx.lineTo(x2, ye); ctx.stroke();
    for (const q of [entry, stop, target]) { // 끌 수 있는 점 (왼쪽 끝)
      const y = q ? candles.priceToCoordinate(q.p) : null;
      if (y == null) continue;
      ctx.beginPath(); ctx.arc(x1, y, 4, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff"; ctx.fill(); ctx.strokeStyle = COLORS.manual; ctx.stroke();
    }
  }

  candles.attachPrimitive(prim);
  const redraw = () => prim.requestUpdate?.();

  // ---------- 패널 ----------
  function fmtBarTime(t) {
    const d = new Date(t * 1000); // 한국 시간을 UTC처럼 넣어 두었으므로 UTC로 읽는다
    const md = `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
    return !hasClock(state.unit) ? md : `${md} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  }

  const BOXES = { ana: "tool-box", draw: "draw-box" };
  const GROUP_TAB = { ana: "분석", draw: "그리기" };
  const groupOf = (id) => TOOL_DEFS.find((d) => d.id === id)?.group;

  // 분석 탭과 그리기 탭에 각자 도구를 둔다. 도구는 두 탭을 합쳐 한 번에 하나만 켜진다.
  // 설정·버튼·설명 글은 켜진 도구가 있는 탭에만 (아무것도 안 켜졌으면 분석 탭에 설정만).
  function renderControls() {
    const active = groupOf(state.tool) ?? "ana";
    for (const [g, boxId] of Object.entries(BOXES)) {
      const other = state.tool && groupOf(state.tool) !== g
        ? `<small class="note">지금 켜진 도구: ${TOOL_DEFS.find((d) => d.id === state.tool).name} (${GROUP_TAB[groupOf(state.tool)]} 탭).
            여기서 다른 도구를 켜면 그것은 꺼집니다.</small>` : "";
      $(boxId).innerHTML = TOOL_DEFS.filter((d) => d.group === g).map((d) => `<label class="tg" title="${d.desc}">
        <input type="checkbox" data-tool="${d.id}" ${state.tool === d.id ? "checked" : ""}> ${d.name}${d.plain ? "" : " <small>(후보)</small>"}
      </label>`).join("") + other + (g === active ? controlsHtml() : "");
    }
    renderText();
  }

  function controlsHtml() {
    return `<label class="tg"><input type="checkbox" id="tool-hide-ma" ${state.toolHideMA ? "checked" : ""}>
          도구 켜면 이동평균선 숨기기</label>`
      + (state.tool === "ruler" ? `<div class="tool-btns"><button id="ruler-clear">지우기</button></div>`
        : state.tool === "rr" ? `<div class="tool-btns"><button id="rr-now" title="진입가 = 지금 가격, 이어서 손절·목표를 누름">현재가에서 시작</button>
          <button id="rr-clear">지우기</button></div>
          <div class="rr-acct" title="매수 수량 계산용 (기기에 저장)">
            <label>계좌 <input id="rr-acct" type="number" min="0" step="10000" placeholder="금액" value="${store.get("rrAccount", "")}"> 원</label>
            <label>1회 최대 손실 <input id="rr-riskpct" type="number" min="0.1" max="20" step="0.1" value="${store.get("rrRiskPct", 1)}"> %</label>
            <label>예상 승률 <input id="rr-winpct" type="number" min="1" max="99" step="1" value="${store.get("rrWinPct", 40)}"> %</label>
            <label>거래 횟수 <input id="rr-trades" type="number" min="10" max="1000" step="10" value="${store.get("rrTrades", 100)}"> 번</label>
            <button id="rr-sim" title="지금 손익비·1회 손실·승률로 거래를 1만 번 모의로 돌려 본다">모의 계산 (1만 번)</button>
          </div>`
        : state.tool ? `<label class="tg">스윙 판정 좌우 <input type="number" id="swing-n" min="2" max="20"
          value="${state.swingN}"> 봉</label>
        <div class="tool-btns">
          ${state.tool === "trend" ? `<button id="tool-draw">${drawing ? "긋기 취소" : "직접 긋기"}</button>` : ""}
          <button id="tool-reset" title="끌어서 고친 자동 선을 원래대로">자동으로 되돌리기</button>
        </div>` : "")
      + `<div id="tool-text"></div>`;
  }

  function lineText(name, l, cls) {
    if (!l) return `<div><b class="${cls}">${name}</b> 확정된 점이 2개 미만</div>`;
    const last = state.bars.length - 1;
    const v = lineValue(l, last);
    if (v == null) return `<div><b class="${cls}">${name}</b> 기준점이 불러온 봉 범위 밖</div>`;
    const price = state.bars[last].close;
    const per = (lineValue(l, last) - lineValue(l, last - 1)) / v;
    return `<div><b class="${cls}">${name}</b>${l.edited ? ` <small class="edited">직접 고침</small>` : ""}
      <small>${fmtBarTime(l.a.t)} ${fmtPrice(l.a.p)} → ${fmtBarTime(l.b.t)} ${fmtPrice(l.b.p)}</small>
      <small>지금 위치 ${fmtPrice(v)} (현재가에서 ${fmtPct(v / price - 1)}) · 봉당 ${fmtPct(per)}</small></div>`;
  }

  function renderText() {
    const el = $("tool-text");
    if (!el) return;
    if (drawing) {
      el.innerHTML = `<p class="hint">${drawing.a ? "두 번째 점을 누르세요" : "가격 칸에서 첫 번째 점을 누르세요"} (Esc 취소)</p>`;
      return;
    }
    if (state.tool === "pattern") { el.innerHTML = patternText(); return; }
    if (state.tool === "abc") { el.innerHTML = abcText(); return; }
    if (state.tool === "elliott") { el.innerHTML = elliottText(); return; }
    if (state.tool === "ruler") { el.innerHTML = rulerText(); return; }
    if (state.tool === "fib") { el.innerHTML = fibText(); return; }
    if (state.tool === "rr") { el.innerHTML = rrText(); return; }
    if (state.tool !== "trend" || !model.info) { el.innerHTML = ""; return; }
    const { support, resistance, unconfirmed } = model.info;
    const unc = unconfirmed.map((s) => `<small>${s.type === "H" ? "고점" : "저점"} 후보 ${fmtBarTime(state.bars[s.i].time)}
      ${fmtPrice(s.price)} (오른쪽 ${state.bars.length - 1 - s.i}/${state.swingN}봉)</small>`).join("");
    const manual = loadManual();
    el.innerHTML = lineText("지지선", support, "down") + lineText("저항선", resistance, "up")
      + (unc ? `<div><b>미확정</b>${unc}</div>` : "")
      + (manual.length ? `<div><b>직접 그은 선 ${manual.length}개</b>
          ${manual.map((m, i) => `<small>${i + 1}. ${fmtBarTime(m.a.t)} → ${fmtBarTime(m.b.t)}
            <button class="x" data-del="${m.id}" title="지우기">✕</button></small>`).join("")}
          <button id="tool-clear">모두 지우기</button></div>` : "")
      + `<small class="note">자동 선은 '후보'입니다. 원(기준점)을 끌어서 고칠 수 있습니다.
          점선 원은 아직 오른쪽 ${state.swingN}봉이 안 지난 미확정 점.</small>`;
  }

  const DIR_TEXT = { up: "위로 돌파 예상", down: "아래로 이탈 예상", both: "방향 미정 (돌파하는 쪽을 따름)" };

  function patternText() {
    const r = model.pattern;
    const note = `<small class="note">'후보'입니다. 매수/매도 신호가 아닙니다. 원(기준점)을 끌어서 고칠 수 있습니다.</small>`;
    if (!r) return "";
    if (!r.type) {
      return `<div><b>해당 없음</b>${r.edited ? ` <small class="edited">직접 고침</small>` : ""}
        <small>${r.reason ?? ""}</small></div>${note}`;
    }
    const bars = state.bars, last = bars.length - 1, price = bars[last].close;
    const vs = (p) => `${fmtPrice(p)} <span class="dim">(현재가에서 ${fmtPct(p / price - 1)})</span>`;
    const brk = r.breakout
      ? `${r.breakout.dir === "up" ? "위로 돌파" : "아래로 이탈"} · ${r.breakout.ago}봉 전 (${fmtBarTime(bars[r.breakout.i].time)}, 종가 ${fmtPrice(r.breakout.close)})`
        + (r.bias !== "both" && r.breakout.dir !== r.bias ? ` <b class="up">예상과 반대 방향</b>` : "")
      : "아직 안 함 (두 선 안에서 진행 중)"
        + (price > r.upperNow ? " · 진행 중인 봉은 이미 위 선 위" : price < r.lowerNow ? " · 진행 중인 봉은 이미 아래 선 아래" : "");
    const sc = r.scenarios.map((s) => {
      const head = r.scenarios.length > 1 ? `<small><b>${s.dir === "up" ? "위로 돌파하면" : "아래로 이탈하면"}</b></small>` : "";
      return head
        + `<small><i class="lv" style="background:${COLORS.breakout}"></i>돌파 가격 ${vs(s.breakoutPrice)}</small>`
        + `<small><i class="lv" style="background:${COLORS.invalid}"></i>무효 가격 ${vs(s.invalid)}</small>`
        + `<small><i class="lv" style="background:${COLORS.target}"></i>목표가 ${vs(s.target)}</small>`;
    }).join("");
    return `<div><b>${r.name}</b> <small class="tag-c">후보</small>${r.edited ? ` <small class="edited">직접 고침</small>` : ""}
        <small>${DIR_TEXT[r.bias]}</small></div>
      <div><b>진행</b><small>${fmtBarTime(bars[r.start].time)} ~ ${fmtBarTime(bars[r.end].time)} (${r.end - r.start}봉)</small>
        ${r.remain != null ? `<small>꼭짓점까지 ${r.remain}봉 남음</small>` : ""}</div>
      <div><b>돌파</b><small>${brk}</small><small class="dim">마감된 봉 종가 기준</small></div>
      <div><b>선</b><small>위 선 지금 ${vs(r.upperNow)}</small><small>아래 선 지금 ${vs(r.lowerNow)}</small></div>
      <div><b>가격</b>${sc}
        <small class="dim">목표가 거리 = ${r.pole ? "깃대 길이" : "패턴 높이"} ${fmtPrice(r.move)}.
          무효 가격 = 반대쪽 추세선. ${r.breakout ? "돌파한 봉 기준." : "지금 봉 기준."}</small></div>${note}`;
  }

  function abcText() {
    const r = model.abc;
    const note = `<small class="note">'후보'입니다. 매수/매도 신호가 아닙니다. A·B·C 점을 끌어서 고칠 수 있습니다.</small>`;
    if (!r) return "";
    const edited = r.edited ? ` <small class="edited">직접 고침</small>` : "";
    if (!r.type) return `<div><b>해당 없음</b>${edited}<small>${r.reason ?? ""}</small></div>${note}`;
    const bars = state.bars, last = bars.length - 1, price = bars[last].close;
    const vs = (p) => `${fmtPrice(p)} <span class="dim">(현재가에서 ${fmtPct(p / price - 1)})</span>`;
    const pt = (k) => `<small>${k} ${fmtBarTime(bars[r[k].i].time)} · ${fmtPrice(r[k].p)}</small>`;
    const ago = (i) => `${last - i}봉 전 (${fmtBarTime(bars[i].time)})`;
    const status = r.invalidated != null ? `<b class="up">무효</b> · A 이탈 ${ago(r.invalidated)}`
      : r.reached1618 != null ? `1.618 목표 도달 · ${ago(r.reached1618)}`
      : r.reached1 != null ? `1.0 목표 도달 · ${ago(r.reached1)} · 1.618 남음`
      : "진행 중 (목표 미도달)";
    return `<div><b>${r.dir === "up" ? "상승 ABC" : "하락 ABC"}</b> <small class="tag-c">후보</small>${edited}
        <small>${r.dir === "up" ? "A 저점 → B 고점 → C 저점" : "A 고점 → B 저점 → C 고점"}</small></div>
      <div><b>점</b>${pt("A")}${pt("B")}${pt("C")}</div>
      <div><b>B 되돌림</b> ${(r.retrace * 100).toFixed(1)}%<small>BC 길이 / AB 길이 (${fmtPrice(Math.abs(r.B.p - r.C.p))} / ${fmtPrice(Math.abs(r.B.p - r.A.p))})</small></div>
      <div><b>가격</b>
        <small><i class="lv" style="background:${COLORS.target}"></i>목표가 1.0 ${vs(r.t1)}</small>
        <small><i class="lv" style="background:${COLORS.target}"></i>목표가 1.618 ${vs(r.t1618)}</small>
        <small><i class="lv" style="background:${COLORS.invalid}"></i>무효 가격 (A) ${vs(r.invalid)}</small>
        <small class="dim">목표가 = C에서 AB 길이의 1.0배, 1.618배</small></div>
      <div><b>상태</b><small>${status}</small><small class="dim">무효는 마감 봉 종가, 도달은 ${r.dir === "up" ? "고가" : "저가"} 기준</small></div>${note}`;
  }

  function elliottText() {
    const r = model.wave;
    const note = `<small class="note">'후보'입니다. 매수/매도 신호가 아닙니다. 점을 끌어서 고칠 수 있고, 고치면 규칙을 다시 확인합니다.</small>`;
    if (!r) return "";
    const edited = r.edited ? ` <small class="edited">직접 고침</small>` : "";
    if (!r.type) return `<div><b>해당 없음</b>${edited}<small>${r.reason ?? ""}</small></div>${note}`;
    const bars = state.bars, L = Ind.ELLIOTT_LABELS;
    const pct = (x) => `${(x * 100).toFixed(0)}%`;
    const pts = r.pts.map((q, k) => `<small>${k === 0 ? "시작(0)" : `${L[k]}${k <= 5 ? "파 끝" : ""}`}
      ${fmtBarTime(bars[q.i].time)} · ${fmtPrice(q.p)}</small>`).join("");
    const a = r.abc;
    const abcLine = a.count === 0 ? "<small>5파 뒤 확정된 조정 점이 아직 없음</small>"
      : [a.a != null && `<small>A파 되돌림 ${pct(a.a)} (1~5파 전체 대비)</small>`,
         a.b != null && `<small>B파 되돌림 ${pct(a.b)} (A파 대비)</small>`,
         a.c != null && `<small>C파 길이 ${pct(a.c)} (A파 대비)</small>`].filter(Boolean).join("")
        + (a.count < 3 ? `<small class="dim">${["A", "B", "C"][a.count]}파 진행 중일 수 있음</small>` : "");
    return `<div><b>${r.dir === "up" ? "상승 5파" : "하락 5파"}</b> <small class="tag-c">후보</small>${edited}
        <small>${a.count ? `조정 ${["A", "A-B", "A-B-C"][a.count - 1]}까지` : "5파까지"} 확정</small></div>
      <div><b>점</b>${pts}</div>
      <div><b>비율</b><small>2파 되돌림 ${pct(r.ratio.w2)} (1파 대비)</small>
        <small>3파 길이 ${pct(r.ratio.w3)} (1파 대비)</small>
        <small>4파 되돌림 ${pct(r.ratio.w4)} (3파 대비)</small>
        <small>5파 길이 ${pct(r.ratio.w5)} (1파 대비)</small></div>
      <div><b>규칙</b><small>✓ 2파가 1파 시작점을 넘지 않음</small>
        <small>✓ 3파가 가장 짧지 않음 (1·3·5파 ${r.len.map(fmtPrice).join(" · ")})</small>
        <small>✓ 4파가 1파 가격대와 겹치지 않음</small></div>
      <div><b>조정</b>${abcLine}</div>${nextText(r)}${note}`;
  }

  function nextText(r) {
    const nx = r.next;
    if (!nx) return `<div><b>다음 예상</b><small>A-B-C 조정까지 끝난 후보. 새 파동이 확정되기를 기다리는 중</small></div>`;
    const bars = state.bars, last = bars.length - 1, price = bars[last].close;
    const vs = (p) => `${fmtPrice(p)} <span class="dim">(현재가에서 ${fmtPct(p / price - 1)})</span>`;
    const name = { A: "A파 (5파 뒤 첫 조정)", B: "B파 (A파 되돌림)", C: "C파 (조정 마지막)" }[nx.wave];
    const dirText = (nx.wave === "B") === (r.dir === "up") ? "오름" : "내림";
    const rows = nx.targets.map((t) => `<small><i class="lv" style="background:${COLORS.target}"></i>${t.label} ${vs(t.p)}
      ${t.hit != null ? ` <b>도달</b> ${last - t.hit}봉 전` : ""}</small>`).join("");
    return `<div><b>다음 예상</b> ${name} · ${dirText} <small class="tag-c">후보</small>${rows}
      <small><i class="lv" style="background:${COLORS.invalid}"></i>무효 가격 (5파 끝) ${vs(nx.invalid)}</small>
      ${nx.invalidated != null ? `<small><b class="up">무효</b> · 5파 끝을 넘어 마감 ${last - nx.invalidated}봉 전 (5파 연장 가능성)</small>` : ""}
      <small class="dim">도달은 마감 봉 ${dirText === "오름" ? "고가" : "저가"}, 무효는 마감 봉 종가 기준</small></div>`;
  }

  function fmtSpan(sec) {
    const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
    return [d && `${d}일`, h && `${h}시간`, m && `${m}분`].filter(Boolean).join(" ") || "0분";
  }

  function rulerText() {
    const hint = `<small class="note">가격 칸을 두 번 누르면 잽니다 (시작 → 끝). 다시 누르면 새로 잽니다.
      끝점 원을 끌어 고칠 수 있고, Esc로 지웁니다.</small>`;
    const r = model.ruler;
    if (!r?.b) return `<p class="hint">${r?.a ? "끝점을 누르세요" : "가격 칸에서 시작점을 누르세요"}</p>${hint}`;
    const ia = at(r.a), ib = at(r.b);
    if (ia == null || ib == null) return `<div><b>잰 점이 불러온 봉 범위 밖</b></div>${hint}`;
    const bars = state.bars, chg = r.b.p / r.a.p - 1;
    const n = Math.abs(ib - ia);
    let hi = -Infinity, lo = Infinity;
    for (let i = Math.min(ia, ib); i <= Math.max(ia, ib); i++) { hi = Math.max(hi, bars[i].high); lo = Math.min(lo, bars[i].low); }
    const back = chg !== 0 ? r.a.p / r.b.p - 1 : 0; // 끝점에서 시작점으로 돌아가려면
    return `<div><b class="${chg > 0 ? "up" : chg < 0 ? "down" : ""}" style="font-size:16px">${fmtPct(chg)}</b>
        ${r.live ? `<small class="dim">재는 중 · 누르면 고정</small>` : ""}
        <small>가격 차이 ${chg >= 0 ? "+" : "-"}${fmtPrice(Math.abs(r.b.p - r.a.p))}</small></div>
      <div><b>두 점</b><small>시작 ${fmtBarTime(bars[ia].time)} · ${fmtPrice(r.a.p)}</small>
        <small>끝 ${fmtBarTime(bars[ib].time)} · ${fmtPrice(r.b.p)}</small></div>
      <div><b>기간</b><small>${n}봉 · ${fmtSpan(Math.abs(bars[ib].time - bars[ia].time))}</small></div>
      <div><b>그 사이 봉</b><small>최고가 ${fmtPrice(hi)} · 최저가 ${fmtPrice(lo)}</small>
        <small>최저 → 최고 ${fmtPct(hi / lo - 1)}</small>
        <small class="dim">끝점에서 시작점으로 되돌아가려면 ${fmtPct(back)}</small></div>${r.live ? "" : hint}`;
  }

  function fibText() {
    const r = model.fib;
    const note = `<small class="note">'후보'입니다. 매수/매도 신호가 아닙니다. 끝점 원을 끌어 고치거나,
      가격 칸을 두 번 눌러 새로 찍을 수 있습니다 (시작 → 끝, Esc 취소). [자동으로 되돌리기]로 원래대로.</small>`;
    if (!r) return "";
    if (r.reason) return `<div><b>해당 없음</b><small>${r.reason}</small></div>${note}`;
    if (!r.b) return `<p class="hint">끝점을 누르세요 (Esc 취소)</p>${note}`;
    const ia = at(r.a), ib = at(r.b);
    if (ia == null || ib == null) return `<div><b>점이 불러온 봉 범위 밖</b></div>${note}`;
    const bars = state.bars, last = bars.length - 1, price = bars[last].close;
    const down = r.b.p < r.a.p; // 내린 구간이면 되돌림 = 반등 (위쪽 선이 저항 후보)
    const vs = (p) => `${fmtPrice(p)} <span class="dim">(현재가에서 ${fmtPct(p / price - 1)})</span>`;
    const from = Math.max(ia, ib);
    const touched = (p) => { // 끝점 뒤 마감 봉이 처음 닿은 곳
      for (let i = from + 1; i < last; i++) if (down ? bars[i].high >= p : bars[i].low <= p) return i;
      return null;
    };
    const rows = FIB_RATIOS.map((x) => {
      const p = r.b.p + (r.a.p - r.b.p) * x, hit = touched(p);
      return `<small><i class="lv" style="background:${COLORS.fib}"></i>${(x * 100).toFixed(1)}% ${vs(p)}
        ${hit != null ? ` · <b>닿음</b> ${last - hit}봉 전` : ""}</small>`;
    }).join("");
    const now = (price - r.b.p) / (r.a.p - r.b.p); // 지금 되돌림 비율
    const nowText = now < 0 ? `끝점을 넘어 ${down ? "더 내림" : "더 오름"} (구간이 아직 진행 중일 수 있음)`
      : now > 1 ? "시작점까지 넘게 되돌림 → 이 구간의 되돌림으로 보기 어려움"
      : `${(now * 100).toFixed(1)}% 되돌림`;
    return `<div><b>${down ? "내린 구간의 반등" : "오른 구간의 눌림"}</b> <small class="tag-c">후보</small>
        ${r.edited ? `<small class="edited">직접 고침</small>` : ""}${r.live ? `<small class="dim">찍는 중 · 누르면 고정</small>` : ""}
        <small>${down ? "되돌림 선 = 위쪽 저항 후보" : "되돌림 선 = 아래쪽 지지 후보"}</small></div>
      <div><b>구간</b><small>시작 ${fmtBarTime(bars[ia].time)} · ${fmtPrice(r.a.p)}</small>
        <small>끝 ${fmtBarTime(bars[ib].time)} · ${fmtPrice(r.b.p)}${r.extending ? " <span class=\"dim\">(오른쪽 봉이 덜 지나 미확정, 더 나아갈 수 있음)</span>" : ""}</small>
        <small>움직임 ${fmtPct(r.b.p / r.a.p - 1)} · ${Math.abs(ib - ia)}봉</small></div>
      <div><b>되돌림 가격</b>${rows}<small class="dim">닿음 = 끝점 뒤 마감 봉 ${down ? "고가" : "저가"} 기준</small></div>
      <div><b>지금</b><small>${nowText}</small></div>${note}`;
  }

  // 매수 수량: 계좌 × 1회 최대 손실 % ÷ 1개(1주)당 손실 (진입~손절 차이 + 왕복 수수료).
  // 투자 금액이 계좌보다 크면 계좌 한도로 줄인다 (빌리지 않음). 주식은 정수 주로 내림.
  function sizeText(e, s, t) {
    const acct = Number(store.get("rrAccount", 0)), riskPct = Number(store.get("rrRiskPct", 1));
    if (!(acct > 0)) return `<div><b>매수 수량</b><small>위 '계좌' 칸에 금액을 넣으면 1회 최대 손실 ${riskPct}% 기준으로 계산합니다</small></div>`;
    const stock = isStock();
    const fee = e * RR_FEE;
    const perUnit = Math.abs(e - s) + fee;
    const budget = acct * riskPct / 100;
    let qty = budget / perUnit, capped = false;
    if (qty * e > acct) { qty = acct / e; capped = true; }
    qty = stock ? Math.floor(qty) : Math.floor(qty * 1e8) / 1e8;
    if (!(qty > 0)) return `<div><b>매수 수량</b> 0 <small>계좌가 1주 가격보다 작습니다</small></div>`;
    const won = (x) => `${Math.round(x).toLocaleString("ko-KR")}원`;
    const amount = qty * e, loss = qty * perUnit, gain = qty * (Math.abs(t - e) - fee);
    const qtyText = stock ? `${qty.toLocaleString("ko-KR")}주` : `${qty.toLocaleString("ko-KR", { maximumSignificantDigits: 6 })}개`;
    return `<div><b>매수 수량</b> <b style="font-size:15px">${qtyText}</b>
        <small>투자 금액 ${won(amount)} (계좌의 ${(amount / acct * 100).toFixed(0)}%)</small>
        <small>손절 시 손실 약 <b class="up">${won(loss)}</b> (계좌의 ${(loss / acct * 100).toFixed(2)}%) · 목표 시 이익 약 <b class="good">${won(gain)}</b></small>
        ${capped ? `<small class="dim">손절 폭이 좁아 계산된 금액이 계좌보다 커서 계좌 한도로 줄였습니다 (실제 손실은 ${riskPct}%보다 작음)</small>` : ""}
        <small class="dim">계좌 ${won(acct)} × ${riskPct}% = 손실 한도 ${won(budget)} ÷ 1${stock ? "주" : "개"}당 손실 ${fmtPrice(perUnit)} (수수료 왕복 ${(RR_FEE * 100).toFixed(1)}% 포함)</small></div>`;
  }

  // ---------- 연속 손실·최대 낙폭 모의 계산 (몬테카를로) ----------
  // 지금 손익비 R(수수료 반영)과 1회 손실 %, 예상 승률로 거래 N번을 1만 번 돌린다.
  // 이기면 계좌 × 손실% × R 만큼 늘고, 지면 계좌 × 손실% 만큼 준다 (매번 그때 계좌 기준 = 복리).
  // 결과는 '이 조건이 맞다면 운에 따라 이 정도 범위'라는 참고값. 예측이 아니다.
  let simResult = null; // { key, ... }
  function simulate(R, riskPct, winPct, trades, runs = 10000) {
    const f = riskPct / 100, p = winPct / 100;
    const streaks = new Int32Array(runs), dds = new Float64Array(runs), finals = new Float64Array(runs);
    let halved = 0;
    for (let k = 0; k < runs; k++) {
      let eq = 1, peak = 1, dd = 0, run = 0, maxRun = 0, low = 1;
      for (let i = 0; i < trades; i++) {
        if (Math.random() < p) { eq *= 1 + f * R; run = 0; }
        else { eq *= 1 - f; run++; if (run > maxRun) maxRun = run; }
        if (eq > peak) peak = eq;
        const d = 1 - eq / peak;
        if (d > dd) dd = d;
        if (eq < low) low = eq;
      }
      streaks[k] = maxRun; dds[k] = dd; finals[k] = eq;
      if (low <= 0.5) halved++;
    }
    const q = (arr, x) => { const s = Array.from(arr).sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(x * s.length))]; };
    return { streakMed: q(streaks, 0.5), streak95: q(streaks, 0.95), ddMed: q(dds, 0.5), dd95: q(dds, 0.95),
      finMed: q(finals, 0.5), fin05: q(finals, 0.05), fin95: q(finals, 0.95), halved: halved / runs,
      ev: p * f * R - (1 - p) * f }; // 1회 기대값 (계좌 대비)
  }

  function simText(R) {
    const riskPct = Number(store.get("rrRiskPct", 1)), winPct = Number(store.get("rrWinPct", 40)), trades = Number(store.get("rrTrades", 100));
    const key = `${R.toFixed(3)}|${riskPct}|${winPct}|${trades}`;
    if (!simResult || simResult.key !== key) {
      return `<div><b>모의 계산</b><small>승률 ${winPct}% · 1회 손실 ${riskPct}% · 손익비 1 : ${R.toFixed(2)} · ${trades}번 → [모의 계산 (1만 번)]을 누르세요</small></div>`;
    }
    const s = simResult;
    const acct = Number(store.get("rrAccount", 0));
    const money = (x) => (acct > 0 ? ` (${Math.round(acct * x).toLocaleString("ko-KR")}원)` : "");
    return `<div><b>모의 계산</b> <small class="dim">1만 번 · 승률 ${winPct}% · 1회 손실 ${riskPct}% · 1 : ${R.toFixed(2)} · ${trades}번</small>
        <small>1회 기대값 <b class="${s.ev > 0 ? "good" : "up"}">${fmtPct(s.ev)}</b> ${s.ev > 0 ? "(조건이 맞다면 길게 보면 이익)" : "(길게 보면 손해인 조건)"}</small>
        <small>최대 연속 손실 보통 <b>${s.streakMed}번</b> · 운이 나쁜 5% <b>${s.streak95}번</b></small>
        <small>최대 낙폭 보통 <b>${fmtPct(-s.ddMed)}</b> · 운이 나쁜 5% <b class="up">${fmtPct(-s.dd95)}</b></small>
        <small>${trades}번 뒤 계좌 중간 ${fmtPct(s.finMed - 1)}${money(s.finMed)} · 하위 5% ${fmtPct(s.fin05 - 1)}${money(s.fin05)} · 상위 5% ${fmtPct(s.fin95 - 1)}${money(s.fin95)}</small>
        <small>중간에 계좌가 반 이하로 줄어든 경우 <b>${(s.halved * 100).toFixed(1)}%</b></small>
        <small class="dim">매번 그때 계좌 기준 손실 %로 계산 (복리). 승률은 직접 넣은 예상값이라 실제와 다를 수 있습니다. 예측이 아닌 참고값</small></div>`;
  }

  function rrText() {
    const hint = `<small class="note">가격 칸을 차례로 누릅니다: 진입 → 손절 → 목표. [현재가에서 시작]은 진입가를 지금 가격으로 둡니다.
      세 점(상자 왼쪽 원)을 끌어 고칠 수 있고, 다시 누르면 새로 찍습니다 (Esc 취소). 매수/매도 신호가 아닙니다.</small>`;
    const r = model.rr;
    if (!r) return `<p class="hint">가격 칸에서 진입 가격을 누르세요</p>${hint}`;
    const bars = state.bars, last = bars.length - 1, price = bars[last].close;
    const ie = at(r.entry);
    if (ie == null) return `<div><b>진입 점이 불러온 봉 범위 밖</b></div>${hint}`;
    const e = r.entry.p;
    const head = `<div><b>진입</b> ${fmtPrice(e)}<small>${fmtBarTime(bars[ie].time)} 봉</small></div>`;
    if (!r.stop) return head + `<p class="hint">손절 가격을 누르세요</p>${hint}`;
    const s = r.stop.p;
    const stopLine = `<div><b class="up">손절</b> ${fmtPrice(s)} <small>위험 ${fmtPct(Math.abs(s / e - 1) * -1)}</small></div>`;
    if (!r.target) return head + stopLine + `<p class="hint">목표 가격을 누르세요</p>${hint}`;
    const t = r.target.p;
    const long = t > e;
    if ((long && s >= e) || (!long && s <= e)) {
      return head + stopLine + `<div><b>손절과 목표가 진입가 같은 쪽입니다</b><small>매수라면 손절은 아래, 목표는 위</small></div>${hint}`;
    }
    const risk = Math.abs(s / e - 1), reward = Math.abs(t / e - 1);
    const rr = reward / risk;
    const nRisk = risk + RR_FEE, nReward = reward - RR_FEE, nrr = nReward / nRisk;
    const be = nRisk / (nRisk + nReward); // 본전이 되는 맞는 비율
    // 진입 가격에 실제로 닿은 봉(체결)을 찾고, 그 다음 마감 봉부터 어느 쪽에 먼저 닿았나
    let fill = null;
    for (let i = ie; i < last; i++) if (bars[i].low <= e && e <= bars[i].high) { fill = i; break; }
    let outcome = fill == null ? "진입 가격에 아직 안 닿음 (마감 봉 기준)" : "아직 둘 다 안 닿음";
    const filled = fill != null && fill > ie ? `<small>진입 가격에 ${fill - ie}봉 뒤 닿음 (${fmtBarTime(bars[fill].time)})</small>` : "";
    for (let i = (fill ?? last) + 1; i < last; i++) {
      const hitT = long ? bars[i].high >= t : bars[i].low <= t;
      const hitS = long ? bars[i].low <= s : bars[i].high >= s;
      if (hitT && hitS) { outcome = `같은 봉에서 둘 다 닿음 (순서 모름) · ${fmtBarTime(bars[i].time)}`; break; }
      if (hitT) { outcome = `<b class="good">목표 먼저 도달</b> · 진입 ${i - fill}봉 뒤 (${fmtBarTime(bars[i].time)})`; break; }
      if (hitS) { outcome = `<b class="up">손절 먼저 도달</b> · 진입 ${i - fill}봉 뒤 (${fmtBarTime(bars[i].time)})`; break; }
    }
    const pnl = (long ? price / e - 1 : e / price - 1);
    return `${sizeText(e, s, t)}<div><b style="font-size:16px">1 : ${rr.toFixed(2)}</b> <small>${long ? "매수 쪽 (오르면 이익)" : "하락 쪽 (내리면 이익 · 업비트는 현물만)"}</small>
        <small>수수료 왕복 ${(RR_FEE * 100).toFixed(1)}% 반영하면 1 : ${nrr > 0 ? nrr.toFixed(2) : "0 (이익 없음)"}</small>
        ${r.live ? `<small class="dim">찍는 중 · 누르면 고정</small>` : ""}</div>
      ${head}
      <div><b class="good">목표</b> ${fmtPrice(t)} <small>기대 ${fmtPct(reward)} (${fmtPrice(Math.abs(t - e))})</small></div>
      <div><b class="up">손절</b> ${fmtPrice(s)} <small>위험 ${fmtPct(-risk)} (${fmtPrice(Math.abs(s - e))})</small></div>
      <div><b>본전 승률</b> ${nrr > 0 ? `${(be * 100).toFixed(0)}%` : "-"}
        <small>이 손익비로 여러 번 하면, 맞는 비율이 이보다 높아야 이익 (수수료 포함)</small></div>
      ${nrr > 0 ? simText(nrr) : ""}
      <div><b>그 뒤</b>${filled}<small>${ie >= last ? "진입 봉이 진행 중인 봉 (아직 결과 없음)" : outcome}</small>
        <small>지금 ${fmtPrice(price)} · 진입 대비 ${fmtPct(pnl)}</small>
        <small class="dim">마감 봉 고가/저가 기준. 진입이 닿은 봉 안에서의 순서는 모르므로 그 다음 봉부터 봅니다</small></div>${r.live ? "" : hint}`;
  }

  function refresh() {
    compute();
    redraw();
    renderText();
  }

  function setTool(id) {
    state.tool = id; // 한 번에 하나만: 다른 도구를 켜면 이전 것은 꺼진다
    if (id) setPanelTab(groupOf(id)); // 추천 탭에서 패턴을 켜고 오면 분석 탭을 보여준다
    drawing = null;
    measuring = null;
    rrDraft = null;
    renderLines();   // 이동평균선 숨기기/보이기
    renderControls();
    refresh();
  }

  // ---------- 조작: 패널 ----------
  const onBoxes = (type, fn) => Object.values(BOXES).forEach((id) => $(id).addEventListener(type, fn));
  // 매수 수량 계산 입력 (손익비 도구): 바꿀 때마다 저장하고 글만 다시
  onBoxes("input", (e) => {
    const t = e.target;
    if (t.id === "rr-acct") { store.set("rrAccount", t.value === "" ? "" : Number(t.value)); renderText(); }
    if (t.id === "rr-riskpct") { const v = Number(t.value); if (v > 0) { store.set("rrRiskPct", v); renderText(); } }
    if (t.id === "rr-winpct") { const v = Number(t.value); if (v > 0 && v < 100) store.set("rrWinPct", v); }
    if (t.id === "rr-trades") { const v = Math.round(Number(t.value)); if (v >= 10 && v <= 1000) store.set("rrTrades", v); }
  });
  onBoxes("change", (e) => {
    const t = e.target;
    if (t.dataset.tool) return setTool(t.checked ? t.dataset.tool : null);
    if (t.id === "tool-hide-ma") {
      state.toolHideMA = t.checked;
      store.set("toolHideMA", t.checked);
      renderLines();
    }
    if (t.id === "swing-n") {
      const n = Math.max(2, Math.min(20, Math.round(Number(t.value)) || 5));
      t.value = n;
      state.swingN = n;
      store.set("swingN", n);
      overrides.delete(key()); // 기준이 바뀌면 자동 선을 새로 잡는다
      refresh();
    }
  });

  onBoxes("click", (e) => {
    const t = e.target;
    if (t.id === "tool-draw") { drawing = drawing ? null : {}; renderControls(); redraw(); }
    if (t.id === "tool-reset") { overrides.delete(key()); refresh(); }
    if (t.id === "tool-clear") { saveManual([]); refresh(); }
    if (t.id === "ruler-clear") { clearRuler(); }
    if (t.id === "rr-clear") { clearRR(); }
    if (t.id === "rr-sim") { // 모의 계산: 지금 손익비(수수료 반영)로 1만 번
      const r = model.rr;
      if (!r?.stop || !r?.target) { simResult = null; renderText(); return; }
      const e = r.entry.p, risk = Math.abs(r.stop.p / e - 1), reward = Math.abs(r.target.p / e - 1);
      const R = (reward - RR_FEE) / (risk + RR_FEE);
      if (!(R > 0)) return;
      const riskPct = Number(store.get("rrRiskPct", 1)), winPct = Number(store.get("rrWinPct", 40)), trades = Number(store.get("rrTrades", 100));
      simResult = { key: `${R.toFixed(3)}|${riskPct}|${winPct}|${trades}`, ...simulate(R, riskPct, winPct, trades) };
      renderText();
    }
    if (t.id === "rr-now") {
      const last = state.bars.at(-1);
      if (last) { rrDraft = { entry: { t: last.time, p: last.close } }; refresh(); }
    }
    if (t.dataset.del) { saveManual(loadManual().filter((m) => String(m.id) !== t.dataset.del)); refresh(); }
  });

  // ---------- 조작: 차트 (직접 긋기, 기준점 끌기) ----------
  const chartEl = $("chart");

  function pointFrom(x, y) {
    const n = state.bars.length;
    const logical = ts().coordinateToLogical(x);
    const p = candles.coordinateToPrice(y);
    if (logical == null || p == null || !n) return null;
    const i = Math.max(0, Math.min(n - 1, Math.round(logical)));
    return { t: state.bars[i].time, p };
  }

  const inPricePane = (y) => y >= 0 && y <= chart.panes()[0].getHeight();

  // 클릭은 브라우저에서 직접 받는다. (차트 라이브러리는 두 번째 점을 빨리 누르면
  // 더블클릭으로 보고 클릭을 버리기 때문)
  function clearRR() {
    rrDraft = null;
    const ov = overrides.get(key());
    if (ov) delete ov.rr;
    refresh();
  }

  // 손익비: 진입 → 손절 → 목표. 다 찍은 뒤 다시 누르면 새로 진입부터.
  function rrClick(e) {
    const { x, y } = localXY(e);
    if (dragged) { dragged = false; return; }
    if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 4) return;
    if (x < 0 || x > chart.timeScale().width() || !inPricePane(y)) return;
    const pt = pointFrom(x, y);
    if (!pt) return;
    if (!rrDraft) { rrDraft = { entry: pt }; refresh(); return; }
    if (!rrDraft.stop) { rrDraft.stop = { t: rrDraft.entry.t, p: pt.p }; refresh(); return; }
    const ov = overrides.get(key()) ?? {};
    ov.rr = { entry: rrDraft.entry, stop: rrDraft.stop, target: { t: rrDraft.entry.t, p: pt.p } };
    overrides.set(key(), ov);
    rrDraft = null;
    refresh();
  }

  function clearRuler() {
    measuring = null;
    const ov = overrides.get(key());
    if (ov) delete ov.ruler;
    refresh();
  }

  chartEl.addEventListener("click", (e) => {
    if (MEASURE_TOOLS.includes(state.tool) && !drawing) return rulerClick(e);
    if (state.tool === "rr" && !drawing) return rrClick(e);
    if (!drawing) return;
    const { x, y } = localXY(e);
    if (x < 0 || x > chart.timeScale().width() || !inPricePane(y)) return;
    const pt = pointFrom(x, y);
    if (!pt) return;
    if (!drawing.a) { drawing.a = pt; renderText(); return; }
    if (pt.t === drawing.a.t) return; // 같은 봉 두 번은 선이 안 됨
    saveManual([...loadManual(), { id: Date.now(), a: drawing.a, b: pt }]);
    drawing = null;
    renderControls();
    refresh();
  });

  // 자: 첫 번째 클릭 = 시작점, 두 번째 = 끝점(고정), 세 번째 = 새로 시작
  function rulerClick(e) {
    const { x, y } = localXY(e);
    if (dragged) { dragged = false; return; } // 끝점을 끈 뒤의 클릭
    if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 4) return; // 차트를 끌어 움직임
    if (x < 0 || x > chart.timeScale().width() || !inPricePane(y)) return;
    const pt = pointFrom(x, y);
    if (!pt) return;
    if (!measuring) { measuring = { a: pt }; refresh(); return; }
    if (pt.t === measuring.a.t && pt.p === measuring.a.p) return;
    const ov = overrides.get(key()) ?? {};
    ov[state.tool] = { a: measuring.a, b: pt };
    overrides.set(key(), ov);
    measuring = null;
    refresh();
  }

  chart.subscribeCrosshairMove((param) => {
    if (rrDraft && state.tool === "rr") {
      const pt = param.point && inPricePane(param.point.y) ? pointFrom(param.point.x, param.point.y) : null;
      rrDraft.hover = pt && { t: rrDraft.entry.t, p: pt.p };
      refresh();
      return;
    }
    if (measuring && MEASURE_TOOLS.includes(state.tool)) {
      measuring.hover = param.point && inPricePane(param.point.y) ? pointFrom(param.point.x, param.point.y) : null;
      refresh();
      return;
    }
    if (!drawing?.a) return;
    drawing.hover = param.point && inPricePane(param.point.y) ? { ...param.point } : null;
    redraw();
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && drawing) { drawing = null; renderControls(); redraw(); }
    else if (e.key === "Escape" && measuring) { measuring = null; refresh(); }
    else if (e.key === "Escape" && rrDraft) { rrDraft = null; refresh(); }
    else if (e.key === "Escape" && state.tool === "ruler") clearRuler();
  });

  // 마우스 근처의 기준점 (자동 선 끝점, 직접 그은 선 끝점)
  function hitAnchor(x, y) {
    let best = null;
    for (const h of model.handles) { // ABC 점
      const i = at(h);
      const c = i == null ? null : xy(i, h.p);
      if (!c) continue;
      const d = Math.hypot(c.x - x, c.y - y);
      if (d <= HIT_PX && (!best || d < best.d)) best = { d, handle: h.id };
    }
    for (const l of model.lines) {
      for (const end of ["a", "b"]) {
        const i = at(l[end]);
        const c = i == null ? null : xy(i, l[end].p);
        if (!c) continue;
        const d = Math.hypot(c.x - x, c.y - y);
        if (d <= HIT_PX && (!best || d < best.d)) best = { d, lineId: l.id, end };
      }
    }
    return best;
  }

  const localXY = (e) => {
    const r = chartEl.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  // 차트가 화면을 끌어 움직이기 전에 먼저 가로챈다 (capture 단계)
  chartEl.addEventListener("pointerdown", (e) => {
    downAt = { x: e.clientX, y: e.clientY };
    dragged = false;
    if (!state.tool || drawing || measuring || rrDraft || e.button !== 0) return;
    const { x, y } = localXY(e);
    const hit = hitAnchor(x, y);
    if (!hit) return;
    drag = hit;
    chart.applyOptions({ handleScroll: false, handleScale: false });
    e.preventDefault();
    e.stopPropagation();
  }, true);
  chartEl.addEventListener("mousedown", (e) => { if (drag) { e.preventDefault(); e.stopPropagation(); } }, true);

  window.addEventListener("pointermove", (e) => {
    const { x, y } = localXY(e);
    if (!drag) {
      if (state.tool && !drawing) chartEl.style.cursor = hitAnchor(x, y) ? "grab" : "";
      return;
    }
    const pt = pointFrom(x, y);
    if (!pt) return;
    chartEl.style.cursor = "grabbing";
    dragged = true;
    if (drag.handle) { // ABC·엘리어트 점: 모든 점을 함께 고친 값으로 둔다 (도구별)
      const ov = overrides.get(key()) ?? {};
      const cur = Object.fromEntries(model.handles.map((h) => [h.id, { t: h.t, p: h.p }]));
      ov[state.tool] = { ...cur, [drag.handle]: pt };
      overrides.set(key(), ov);
      refresh();
      return;
    }
    const l = model.lines.find((m) => m.id === drag.lineId);
    if (l?.auto) { // 자동 선(추세선, 패턴 선)은 고친 값을 따로 둔다
      const ov = overrides.get(key()) ?? {};
      ov[drag.lineId] = { a: l.a, b: l.b, [drag.end]: pt };
      overrides.set(key(), ov);
    } else {
      saveManual(loadManual().map((m) => (m.id === drag.lineId ? { ...m, [drag.end]: pt } : m)));
    }
    refresh();
  });

  window.addEventListener("pointerup", () => {
    if (!drag) return;
    drag = null;
    chartEl.style.cursor = "";
    chart.applyOptions({ handleScroll: true, handleScale: true });
  });

  renderControls();
  return { refresh, renderControls, setTool };
})();
