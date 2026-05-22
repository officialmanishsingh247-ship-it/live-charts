// Live trading charts dashboard
// - Lightweight Charts for rendering
// - Hyperliquid WS for crypto live ticks
// - Flask /api/quote polling for yfinance (Indian stocks)
// - Per-pane symbol + timeframe, count selector persisted in localStorage

const LAYOUTS = [1, 2, 4, 6, 8];
const TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "1d"];
const SOURCES = ["hyperliquid", "yfinance"];

const DEFAULTS = [
  { source: "hyperliquid", symbol: "BTC", tf: "15m" },
  { source: "hyperliquid", symbol: "ETH", tf: "15m" },
  { source: "hyperliquid", symbol: "SOL", tf: "15m" },
  { source: "yfinance",    symbol: "RELIANCE.NS", tf: "1d" },
  { source: "yfinance",    symbol: "TCS.NS",      tf: "1d" },
  { source: "yfinance",    symbol: "INFY.NS",     tf: "1d" },
  { source: "hyperliquid", symbol: "ARB", tf: "1h" },
  { source: "hyperliquid", symbol: "AVAX", tf: "1h" },
];

const grid = document.getElementById("grid");
const tpl  = document.getElementById("paneTpl");
const picker = document.getElementById("countPicker");

const state = {
  count: Number(localStorage.getItem("chart-count")) || 4,
  panes: JSON.parse(localStorage.getItem("chart-panes") || "null") || DEFAULTS.slice(0, 8),
};

let hlSocket = null;
const hlSubs = new Map(); // coin -> Set(paneId)
const panes = new Map();  // paneId -> { chart, series, cfg, lastPrice, ticker, lastCandle }

// -------------------------------------------------------------------------
function persist() {
  localStorage.setItem("chart-count", String(state.count));
  localStorage.setItem("chart-panes", JSON.stringify(state.panes));
}

function setCount(n) {
  state.count = n;
  persist();
  [...picker.querySelectorAll("button")].forEach(b =>
    b.classList.toggle("active", Number(b.dataset.n) === n));
  grid.className = `grid n-${n}`;
  render();
}

picker.addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  setCount(Number(b.dataset.n));
});

// -------------------------------------------------------------------------
function render() {
  // teardown
  for (const [, p] of panes) p.chart.remove();
  panes.clear();
  hlSubs.clear();
  grid.innerHTML = "";

  for (let i = 0; i < state.count; i++) {
    const cfg = state.panes[i] || DEFAULTS[i] || DEFAULTS[0];
    state.panes[i] = cfg;
    mountPane(i, cfg);
  }
  persist();
  // re-subscribe HL after teardown
  resyncHyperliquid();
}

function mountPane(id, cfg) {
  const node = tpl.content.firstElementChild.cloneNode(true);
  grid.appendChild(node);

  const srcSel = node.querySelector(".src");
  const symInp = node.querySelector(".sym");
  const tfSel  = node.querySelector(".tf");
  const chartEl = node.querySelector(".chart");
  const ticker = node.querySelector(".ticker");
  const tSym = node.querySelector(".t-sym");
  const tPrice = node.querySelector(".t-price");
  const tChg = node.querySelector(".t-chg");

  SOURCES.forEach(s => srcSel.add(new Option(s, s)));
  TIMEFRAMES.forEach(t => tfSel.add(new Option(t, t)));
  srcSel.value = cfg.source;
  symInp.value = cfg.symbol;
  tfSel.value  = cfg.tf;

  const chart = LightweightCharts.createChart(chartEl, {
    layout: { background: { color: "#121722" }, textColor: "#cbd5e1" },
    grid:   { vertLines: { color: "#1f2738" }, horzLines: { color: "#1f2738" } },
    timeScale: { borderColor: "#1f2738", timeVisible: true, secondsVisible: false },
    rightPriceScale: { borderColor: "#1f2738" },
    crosshair: { mode: 1 },
    autoSize: true,
  });
  const series = chart.addCandlestickSeries({
    upColor: "#16c784", downColor: "#ea3943",
    borderUpColor: "#16c784", borderDownColor: "#ea3943",
    wickUpColor: "#16c784", wickDownColor: "#ea3943",
  });

  const p = { chart, series, cfg, ticker, tSym, tPrice, tChg,
              lastPrice: null, lastCandle: null, pollTimer: null };
  panes.set(id, p);
  tSym.textContent = cfg.symbol;

  const reload = () => loadHistory(id);
  srcSel.addEventListener("change", () => { cfg.source = srcSel.value; persist(); reload(); resyncHyperliquid(); });
  symInp.addEventListener("change", () => { cfg.symbol = symInp.value.trim().toUpperCase(); symInp.value = cfg.symbol; tSym.textContent = cfg.symbol; persist(); reload(); resyncHyperliquid(); });
  tfSel .addEventListener("change", () => { cfg.tf = tfSel.value; persist(); reload(); });

  reload();
}

// -------------------------------------------------------------------------
async function loadHistory(id) {
  const p = panes.get(id); if (!p) return;
  const { source, symbol, tf } = p.cfg;
  try {
    const r = await fetch(`/api/candles?source=${source}&symbol=${encodeURIComponent(symbol)}&tf=${tf}&limit=500`);
    const j = await r.json();
    if (!j.ok) throw new Error(j.error);
    p.series.setData(j.candles);
    p.lastCandle = j.candles[j.candles.length - 1] || null;
    if (p.lastCandle) updateTicker(p, p.lastCandle.close, /*flash*/ false);
  } catch (e) {
    console.error("history failed", source, symbol, tf, e);
  }

  // live polling for yfinance
  clearInterval(p.pollTimer);
  if (p.cfg.source === "yfinance") {
    p.pollTimer = setInterval(() => pollQuote(id), 5000);
  }
}

async function pollQuote(id) {
  const p = panes.get(id); if (!p || p.cfg.source !== "yfinance") return;
  try {
    const r = await fetch(`/api/quote?symbol=${encodeURIComponent(p.cfg.symbol)}`);
    const j = await r.json();
    if (!j.ok) return;
    applyTick(p, j.price);
  } catch {}
}

// -------------------------------------------------------------------------
// Hyperliquid websocket
function ensureHL() {
  if (hlSocket && hlSocket.readyState <= 1) return hlSocket;
  hlSocket = new WebSocket("wss://api.hyperliquid.xyz/ws");
  hlSocket.addEventListener("open", () => {
    // re-subscribe everything
    for (const coin of hlSubs.keys()) sendHLSub(coin);
  });
  hlSocket.addEventListener("message", ev => {
    let msg; try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.channel !== "trades" || !Array.isArray(msg.data)) return;
    for (const t of msg.data) {
      const coin = t.coin; const price = parseFloat(t.px);
      const subs = hlSubs.get(coin); if (!subs) continue;
      for (const id of subs) {
        const p = panes.get(id); if (!p) continue;
        applyTick(p, price);
      }
    }
  });
  hlSocket.addEventListener("close", () => setTimeout(ensureHL, 1500));
  return hlSocket;
}
function sendHLSub(coin) {
  if (!hlSocket || hlSocket.readyState !== 1) return;
  hlSocket.send(JSON.stringify({ method: "subscribe", subscription: { type: "trades", coin } }));
}
function sendHLUnsub(coin) {
  if (!hlSocket || hlSocket.readyState !== 1) return;
  hlSocket.send(JSON.stringify({ method: "unsubscribe", subscription: { type: "trades", coin } }));
}
function resyncHyperliquid() {
  const desired = new Map(); // coin -> Set(id)
  for (const [id, p] of panes) {
    if (p.cfg.source !== "hyperliquid") continue;
    const c = p.cfg.symbol.toUpperCase();
    if (!desired.has(c)) desired.set(c, new Set());
    desired.get(c).add(id);
  }
  ensureHL();
  // unsubscribe removed
  for (const c of [...hlSubs.keys()]) if (!desired.has(c)) { sendHLUnsub(c); hlSubs.delete(c); }
  // subscribe added
  for (const [c, ids] of desired) {
    if (!hlSubs.has(c)) { hlSubs.set(c, ids); sendHLSub(c); }
    else hlSubs.set(c, ids);
  }
}

// -------------------------------------------------------------------------
function applyTick(p, price) {
  if (!Number.isFinite(price)) return;
  const prev = p.lastPrice;
  // update the last candle in place
  if (p.lastCandle) {
    const c = p.lastCandle;
    c.close = price;
    if (price > c.high) c.high = price;
    if (price < c.low)  c.low  = price;
    p.series.update(c);
  }
  const dir = prev == null ? 0 : Math.sign(price - prev);
  p.lastPrice = price;
  updateTicker(p, price, dir);
}

function updateTicker(p, price, dir) {
  p.tPrice.textContent = formatPrice(price);
  if (p.lastCandle) {
    const open = p.lastCandle.open;
    const pct = ((price - open) / open) * 100;
    p.tChg.textContent = (pct >= 0 ? "+" : "") + pct.toFixed(2) + "%";
  }
  if (dir === 0) return;
  p.ticker.classList.remove("up", "down");
  // force reflow so the same class re-triggers transition
  void p.ticker.offsetWidth;
  p.ticker.classList.add(dir > 0 ? "up" : "down");
}
function formatPrice(v) {
  if (v >= 1000) return v.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (v >= 1)    return v.toFixed(3);
  return v.toPrecision(4);
}

// -------------------------------------------------------------------------
setCount(state.count);
