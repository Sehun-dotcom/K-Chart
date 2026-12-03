"""PC용 서버: 화면 파일 제공 + 업비트 공개 시세 중계.

브라우저가 업비트를 직접 부르면 Origin 헤더 때문에 10초 1회로 제한되므로
반드시 이 서버를 거쳐서 조회한다. 127.0.0.1에서만 접속한다.
"""
import asyncio
from pathlib import Path

import httpx
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

UPBIT = "https://api.upbit.com/v1"
WEB_DIR = Path(__file__).resolve().parent.parent / "web"

# 봉 이름 -> 업비트 경로
UNITS = {
    "15m": "candles/minutes/15",
    "1h": "candles/minutes/60",
    "4h": "candles/minutes/240",
    "1d": "candles/days",
}

app = FastAPI()
client = httpx.AsyncClient(
    timeout=httpx.Timeout(10, connect=4),
    headers={"Accept": "application/json"},
)
_lock = asyncio.Lock()  # 요청을 한 줄로 세워 제한 초과를 줄인다


async def upbit_get(path: str, params: dict):
    """업비트 GET. 429(요청 초과)나 연결 실패면 잠시 기다린 뒤 재시도."""
    async with _lock:
        for attempt in range(4):
            try:
                r = await client.get(f"{UPBIT}/{path}", params=params)
            except httpx.TransportError:
                # 가끔 첫 연결이 시간 초과된다. 다시 시도한다.
                await asyncio.sleep(0.5)
                continue
            if r.status_code == 429:
                await asyncio.sleep(0.5 * (attempt + 1))
                continue
            await asyncio.sleep(0.11)  # 시세 조회는 초당 약 10회 제한
            if r.status_code != 200:
                raise HTTPException(r.status_code, r.text)
            return r.json(), r.headers.get("Remaining-Req")
    raise HTTPException(503, "업비트 연결 실패 또는 요청 제한 초과 (재시도 후에도 실패)")


@app.get("/api/candles")
async def candles(
    market: str = Query("KRW-BTC", pattern=r"^KRW-[A-Z0-9]+$"),
    unit: str = Query("4h"),
    count: int = Query(200, ge=1, le=200),
    to: str | None = None,
):
    if unit not in UNITS:
        raise HTTPException(400, f"지원하지 않는 봉: {unit}")
    params = {"market": market, "count": count}
    if to:
        params["to"] = to
    data, remaining = await upbit_get(UNITS[unit], params)
    return JSONResponse(data, headers={"X-Upbit-Remaining-Req": remaining or ""})


@app.get("/api/markets")
async def markets():
    """KRW 마켓 목록 (코드, 한글 이름, 영문 이름)."""
    data, _ = await upbit_get("market/all", {"isDetails": "false"})
    return [m for m in data if m["market"].startswith("KRW-")]


@app.get("/api/tickers")
async def tickers(markets: str = Query(..., pattern=r"^KRW-[A-Z0-9]+(,KRW-[A-Z0-9]+)*$")):
    """여러 코인의 현재가를 한 번에 조회."""
    data, _ = await upbit_get("ticker", {"markets": markets})
    return data


# 화면 파일 (맨 마지막에 등록해야 /api 경로를 가리지 않는다)
app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="web")
