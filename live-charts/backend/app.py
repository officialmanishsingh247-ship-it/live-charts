"""
Flask backend.
- Serves the static frontend at /
- /api/candles?source=...&symbol=...&tf=...   -> historical OHLCV (yfinance, hyperliquid, ...)
- /api/quote?source=yfinance&symbol=...       -> latest price (used to poll yfinance live ticks)

Run:   python app.py     (http://localhost:5000)
"""
from __future__ import annotations
import os
from flask import Flask, jsonify, request, send_from_directory
from flask_cors import CORS

import yfinance as yf
from data_source import fetch, SOURCES, TIMEFRAMES

FRONTEND = os.path.join(os.path.dirname(__file__), "..", "frontend")

app = Flask(__name__, static_folder=None)
CORS(app)


@app.get("/api/sources")
def sources():
    return jsonify({"sources": list(SOURCES.keys()), "timeframes": TIMEFRAMES})


@app.get("/api/candles")
def candles():
    source = request.args.get("source", "yfinance")
    symbol = request.args.get("symbol", "RELIANCE.NS")
    tf     = request.args.get("tf", "1d")
    limit  = int(request.args.get("limit", 500))
    try:
        data = fetch(source, symbol, tf, limit)
        return jsonify({"ok": True, "candles": data})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 500


@app.get("/api/quote")
def quote():
    """Lightweight last-price poll for yfinance (Indian stocks). Hyperliquid
    streams over WS directly from the browser."""
    symbol = request.args.get("symbol", "RELIANCE.NS")
    try:
        t = yf.Ticker(symbol)
        info = t.fast_info
        price = float(info.last_price)
        return jsonify({"ok": True, "symbol": symbol, "price": price})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 500


# ---- Static frontend ------------------------------------------------------
@app.get("/")
def index():
    return send_from_directory(FRONTEND, "index.html")

@app.get("/<path:path>")
def static_proxy(path):
    return send_from_directory(FRONTEND, path)


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True)
