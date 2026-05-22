# Live Trading Charts (Local)

Configurable split-screen dashboard of live trading charts using **Lightweight Charts**.

- **Crypto** via Hyperliquid websocket (live trades)
- **Indian stocks** via yfinance bridged through a small Flask backend
- **Pluggable** data layer — add Alpaca / Binance / Zerodha / Polygon by writing one function in `backend/data_source.py`
- Layouts: 1 / 2 / 4 (2×2) / 6 (3×2) / 8 (4×2), remembered across reloads
- Per-pane symbol + timeframe dropdowns
- Color-coded ticker bar that flashes green/red on every price change

## Run

```bash
cd backend
pip install -r requirements.txt
python app.py
```

Open <http://localhost:5000>.

## Symbols

- **Hyperliquid**: `BTC`, `ETH`, `SOL`, `ARB`, `AVAX`, ... (perp coin tickers)
- **yfinance / NSE**: `RELIANCE.NS`, `TCS.NS`, `INFY.NS`, `HDFCBANK.NS`, ... (any yfinance symbol works — US too: `AAPL`, `TSLA`)

## Add a broker

Open `backend/data_source.py`, write one function:

```python
def fetch_binance(symbol, timeframe, limit=500):
    # return [{"time": <unix_sec>, "open":..,"high":..,"low":..,"close":..,"volume":..}, ...]
    ...
```

Then register it:

```python
SOURCES = {
    "yfinance": fetch_yfinance,
    "hyperliquid": fetch_hyperliquid,
    "binance": fetch_binance,   # <- new
}
```

It immediately appears in every pane's source dropdown. For live ticks on a new
broker, either poll a `/api/quote` equivalent or open its websocket from
`frontend/app.js` following the Hyperliquid pattern.

## Files

```
backend/
  app.py            Flask server + /api/candles + /api/quote
  data_source.py    Pluggable broker registry  <-- single file to extend
  requirements.txt
frontend/
  index.html
  styles.css
  app.js            Grid, charts, WS, polling, ticker
```
