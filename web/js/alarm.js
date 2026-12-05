// 가격 알람 · 종목 메모 (오른쪽 패널 '그리기' 탭). 앱이 열려 있을 때만 확인한다 (CLAUDE.md '앱이 열려 있을 때만').
//  - 알람: 종목·가격·방향(이 가격 이상이 되면 / 이하가 되면). 한 번 울리면 '울림'으로 남고 다시 켤 수 있다.
//  - 가격 확인: 코인은 목록이 10초마다 받는 현재가(state.tickers), 주식은 알람이 걸린 종목만 1분마다 조회.
//  - 알림: PC = 브라우저 알림 + 화면 안 알림창 + 짧은 소리 / 폰 = Capacitor 로컬 알림.
//  - 차트: 지금 종목의 켜진 알람 가격에 얇은 점선 (가격 라벨 없음, 값은 패널에 글로).
//  - 메모: 종목마다 글 하나, 기기에 저장. 관심 점검 표에도 첫 줄이 보인다.
// 저장은 기기별 (localStorage): alarms, memo:<종목>

const Alarm = (() => {
  const KEY = "alarms";
  const COIN_MS = 10000, STOCK_MS = 60000;
  const load = () => store.get(KEY, []);
  const save = (list) => store.set(KEY, list);
  const memoKey = (m) => `memo:${m}`;
  const getMemo = (m) => store.get(memoKey(m), "");
  const nameOf = (m) => marketInfo(m)?.korean_name ?? m;

  // ---------- 알림 ----------
  let toastBox = null;
  function toast(title, body) {
    if (!toastBox) {
      toastBox = document.createElement("div");
      toastBox.id = "alarm-toasts";
      document.body.appendChild(toastBox);
    }
    const t = document.createElement("div");
    t.className = "alarm-toast";
    t.innerHTML = `<b>${title}</b><span>${body}</span><button title="닫기">✕</button>`;
    t.querySelector("button").onclick = () => t.remove();
    toastBox.appendChild(t);
    setTimeout(() => t.remove(), 60000);
  }

  function beep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      for (const [f, at] of [[880, 0], [1175, 0.18]]) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = f;
        g.gain.setValueAtTime(0.15, ctx.currentTime + at);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + at + 0.16);
        o.connect(g).connect(ctx.destination);
        o.start(ctx.currentTime + at);
        o.stop(ctx.currentTime + at + 0.17);
      }
    } catch { /* 소리를 못 내도 알림은 간다 */ }
  }

  const localNotif = () => window.Capacitor?.Plugins?.LocalNotifications;

  // 알람을 처음 만들 때 알림 권한을 받아 둔다
  async function askPermission() {
    try {
      if (Api.isNative) await localNotif()?.requestPermissions();
      else if ("Notification" in window && Notification.permission === "default") await Notification.requestPermission();
    } catch { /* 권한을 못 받아도 화면 안 알림창은 뜬다 */ }
  }

  async function notify(title, body) {
    toast(title, body);
    beep();
    try {
      if (Api.isNative) {
        await localNotif()?.schedule({ notifications: [{ id: Date.now() % 2147483647, title, body }] });
      } else if ("Notification" in window && Notification.permission === "granted") {
        new Notification(title, { body });
      }
    } catch { /* 시스템 알림이 막혀도 화면 안 알림창은 떴다 */ }
  }

  // ---------- 확인 ----------
  const stockPrice = new Map(); // 주식 알람 종목 -> { price, at }
  let stockBusy = false;

  async function refreshStocks() {
    if (stockBusy || document.hidden) return;
    const markets = [...new Set(load().filter((a) => !a.firedAt && Api.isStock(a.market)).map((a) => a.market))];
    if (!markets.length) return;
    stockBusy = true;
    try {
      for (const m of markets) {
        try { stockPrice.set(m, { price: (await Api.getKrBasic(m)).price, at: Date.now() }); } catch { /* 다음에 다시 */ }
      }
    } finally {
      stockBusy = false;
    }
    check();
  }

  function priceOf(m) {
    if (Api.isStock(m)) return stockPrice.get(m)?.price ?? state.tickers.get(m)?.price ?? null;
    return state.tickers.get(m)?.price ?? null;
  }

  function check() {
    const list = load();
    let fired = false;
    for (const a of list) {
      if (a.firedAt) continue;
      const p = priceOf(a.market);
      if (p == null) continue;
      if (a.dir === "up" ? p >= a.price : p <= a.price) {
        a.firedAt = Date.now();
        a.firedPrice = p;
        fired = true;
        notify(`가격 알람 · ${a.name}`, `${fmtPrice(p)} — ${fmtPrice(a.price)} ${a.dir === "up" ? "이상이 됨" : "이하가 됨"}`);
      }
    }
    if (fired) { save(list); render(); refreshLines(); }
  }

  // ---------- 차트 점선 ----------
  let lines = [], linesKey = "";
  function refreshLines() {
    const mine = load().filter((a) => a.market === state.market && !a.firedAt);
    const key = state.market + "|" + mine.map((a) => a.id).join(",");
    if (key === linesKey) return;
    linesKey = key;
    for (const l of lines) candles.removePriceLine(l);
    lines = mine.map((a) => candles.createPriceLine({
      price: a.price, color: "rgba(176, 120, 0, 0.7)", lineWidth: 1, lineStyle: LightweightCharts.LineStyle.Dotted,
      axisLabelVisible: false, title: "",
    }));
  }

  // ---------- 패널 ----------
  function render() {
    const box = $("alarm-box");
    if (!box) return;
    const m = state.market;
    const price = state.bars.at(-1)?.close ?? priceOf(m);
    const all = load();
    const mine = all.filter((a) => a.market === m);
    const others = all.filter((a) => a.market !== m && !a.firedAt);
    const fmtT = (ms) => { const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()} ${d.toTimeString().slice(0, 5)}`; };
    const row = (a, showName) => `<div class="alarm-row${a.firedAt ? " fired" : ""}">
        <span>${showName ? `<b>${esc(a.name)}</b> ` : ""}${a.dir === "up" ? "↑" : "↓"} ${fmtPrice(a.price)} ${a.dir === "up" ? "이상" : "이하"}
          ${a.firedAt ? `<small>울림 ${fmtT(a.firedAt)} · ${fmtPrice(a.firedPrice)}</small>`
            : price != null && !showName ? `<small>현재가에서 ${fmtPct(a.price / price - 1)}</small>` : ""}</span>
        ${a.firedAt ? `<button data-rearm="${a.id}" title="다시 켜기">↻</button>` : ""}
        <button data-del="${a.id}" title="지우기">✕</button></div>`;
    box.innerHTML = `
      <div class="alarm-add">
        <input id="alarm-price" type="number" step="any" placeholder="가격" value="${price != null ? price : ""}">
        <button id="alarm-addbtn">알람 추가</button>
      </div>
      <div class="alarm-quick">${[-5, -3, -1, 1, 3, 5].map((p) => `<button data-q="${p}">${p > 0 ? "+" : ""}${p}%</button>`).join("")}</div>
      <small class="note">현재가보다 높으면 '이상이 되면', 낮으면 '이하가 되면'으로 걸립니다.</small>
      <div class="alarm-list">${mine.length ? mine.map((a) => row(a, false)).join("") : `<small class="dim">이 종목 알람 없음</small>`}</div>
      ${others.length ? `<details class="alarm-others"><summary>다른 종목 알람 ${others.length}개</summary>${others.map((a) => row(a, true)).join("")}</details>` : ""}
      <label class="memo-label">메모 <small>이 종목 · 기기에 저장</small></label>
      <textarea id="memo-text" rows="3" placeholder="이 종목에 대한 메모 (지지선, 이유, 계획 등)">${esc(getMemo(m))}</textarea>`;
  }

  function add(priceText) {
    const level = Number(priceText);
    const now = state.bars.at(-1)?.close ?? priceOf(state.market);
    if (!(level > 0) || now == null) return;
    const list = load();
    list.push({ id: Date.now(), market: state.market, name: nameOf(state.market), price: level,
      dir: level >= now ? "up" : "down", at: Date.now(), firedAt: null });
    save(list);
    askPermission();
    render();
    refreshLines();
  }

  // ---------- 조작 ----------
  $("alarm-box").addEventListener("click", (e) => {
    const t = e.target;
    if (t.id === "alarm-addbtn") return add($("alarm-price").value);
    if (t.dataset.q) {
      const base = state.bars.at(-1)?.close ?? priceOf(state.market);
      if (base != null) $("alarm-price").value = Number((base * (1 + Number(t.dataset.q) / 100)).toPrecision(6));
      return;
    }
    if (t.dataset.del) { save(load().filter((a) => String(a.id) !== t.dataset.del)); render(); refreshLines(); return; }
    if (t.dataset.rearm) {
      const list = load();
      const a = list.find((x) => String(x.id) === t.dataset.rearm);
      if (a) {
        const now = priceOf(a.market);
        a.firedAt = null; a.firedPrice = null;
        if (now != null) a.dir = a.price >= now ? "up" : "down"; // 지금 가격 기준으로 방향을 다시 정한다
      }
      save(list); render(); refreshLines();
    }
  });
  $("alarm-box").addEventListener("keydown", (e) => { if (e.target.id === "alarm-price" && e.key === "Enter") add(e.target.value); });
  let memoTimer = null;
  $("alarm-box").addEventListener("input", (e) => {
    if (e.target.id !== "memo-text") return;
    const m = state.market, v = e.target.value;
    clearTimeout(memoTimer);
    memoTimer = setTimeout(() => { v.trim() ? store.set(memoKey(m), v) : localStorage.removeItem(memoKey(m)); }, 400);
  });

  // 종목이 바뀌면 패널과 점선을 다시 (차트를 다시 받을 때마다 불린다)
  let lastMarket = null;
  function onChart() {
    if (state.market !== lastMarket) { lastMarket = state.market; render(); }
    refreshLines();
  }

  setInterval(check, COIN_MS);
  setInterval(refreshStocks, STOCK_MS);
  refreshStocks();

  return { onChart, render, getMemo, check };
})();
