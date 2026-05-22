"""
Pluggable data source layer.

Add a new broker by writing ONE function with this signature:

    def fetch_<broker>(symbol: str, timeframe: str, limit: int = 500) -> list[dict]:
        # return [{"time": <unix_seconds>, "open":..,"high":..,"low":..,"close":..,"volume":..}, ...]

Then register it in the SOURCES dict at the bottom.
The Flask layer (app.py) and the websocket layer (hyperliquid_ws.py) only
talk to this module — swap brokers without touching anything else.
"""

from __future__ import annotations
import time
from typing import Callable

import yfinance as yf
import requests


# --------------------------------------------------------------------------
# Timeframe helpers
# --------------------------------------------------------------------------
# Canonical timeframes used by the frontend dropdown
TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "1d"]

_YF_INTERVAL = {
    "1m":  ("1m",  "7d"),
    "5m":  ("5m",  "60d"),
    "15m": ("15m", "60d"),
    "1h":  ("60m", "730d"),
    "4h":  ("60m", "730d"),   # resampled below
    "1d":  ("1d",  "5y"),
}

_HL_INTERVAL = {
    "1m": "1m", "5m": "5m", "15m": "15m",
    "1h": "1h", "4h": "4h", "1d": "1d",
}


# --------------------------------------------------------------------------
# yfinance — Indian stocks (NSE/BSE). Pass symbols like "RELIANCE.NS", "TCS.NS"
# --------------------------------------------------------------------------
def fetch_yfinance(symbol: str, timeframe: str, limit: int = 500) -> list[dict]:
    interval, period = _YF_INTERVAL.get(timeframe, ("1d", "1y"))
    df = yf.download(
        symbol, interval=interval, period=period,
        progress=False, auto_adjust=False, threads=False,
    )
    if df is None or df.empty:
        return []

    if timeframe == "4h":
        df = df.resample("4h").agg({
            "Open": "first", "High": "max", "Low": "min",
            "Close": "last", "Volume": "sum",
        }).dropna()

    df = df.tail(limit)
    out = []
    for ts, row in df.iterrows():
        out.append({
            "time": int(ts.timestamp()),
            "open":  float(row["Open"]),
            "high":  float(row["High"]),
            "low":   float(row["Low"]),
            "close": float(row["Close"]),
            "volume": float(row.get("Volume", 0) or 0),
        })
    return out


# --------------------------------------------------------------------------
# Hyperliquid — crypto perps. Pass coin symbols like "BTC", "ETH", "SOL"
# REST is used for the initial candle history; live ticks stream over WS.
# --------------------------------------------------------------------------
HL_REST = "https://api.hyperliquid.xyz/info"

def fetch_hyperliquid(symbol: str, timeframe: str, limit: int = 500) -> list[dict]:
    interval = _HL_INTERVAL.get(timeframe, "1h")
    # Hyperliquid wants ms timestamps for start/end
    now_ms = int(time.time() * 1000)
    span_ms = {
        "1m": 60_000, "5m": 5*60_000, "15m": 15*60_000,
        "1h": 60*60_000, "4h": 4*60*60_000, "1d": 24*60*60_000,
    }[interval] * limit
    body = {
        "type": "candleSnapshot",
        "req": {
            "coin": symbol.upper(),
            "interval": interval,
            "startTime": now_ms - span_ms,
            "endTime": now_ms,
        },
    }
    r = requests.post(HL_REST, json=body, timeout=10)
    r.raise_for_status()
    candles = r.json() or []
    out = []
    for c in candles:
        out.append({
            "time": int(c["t"] // 1000),
            "open":  float(c["o"]),
            "high":  float(c["h"]),
            "low":   float(c["l"]),
            "close": float(c["c"]),
            "volume": float(c.get("v", 0) or 0),
        })
    return out


# --------------------------------------------------------------------------
# Stub example — copy this to add Alpaca / Binance / Zerodha / Polygon ...
# --------------------------------------------------------------------------
def fetch_stub(symbol: str, timeframe: str, limit: int = 500) -> list[dict]:
    return []


# --------------------------------------------------------------------------
# Registry — the ONLY place to add new brokers
# --------------------------------------------------------------------------
SOURCES: dict[str, Callable[[str, str, int], list[dict]]] = {
    "yfinance":    fetch_yfinance,
    "hyperliquid": fetch_hyperliquid,
    # "alpaca":    fetch_alpaca,
    # "binance":   fetch_binance,
    # "zerodha":   fetch_zerodha,
    # "polygon":   fetch_polygon,
}


def fetch(source: str, symbol: str, timeframe: str, limit: int = 500) -> list[dict]:
    if source not in SOURCES:
        raise ValueError(f"Unknown source '{source}'. Available: {list(SOURCES)}")
    return SOURCES[source](symbol, timeframe, limit)
