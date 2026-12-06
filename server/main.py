"""PC용 서버: 화면 파일 제공 + 업비트 공개 시세 중계.

브라우저가 업비트를 직접 부르면 Origin 헤더 때문에 10초 1회로 제한되므로
반드시 이 서버를 거쳐서 조회한다. 127.0.0.1에서만 접속한다.
"""
import asyncio
import json
import logging
from datetime import datetime, timedelta, timezone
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
    timeout=httpx.Timeout(10, connect=3),
    headers={"Accept": "application/json"},
)
_lock = asyncio.Lock()  # 요청을 한 줄로 세워 제한 초과를 줄인다
log = logging.getLogger("uvicorn.error")  # 실행 창에 보이도록 uvicorn 로그에 함께 쓴다
TRIES = 6  # 이 PC는 서버를 켠 직후 약 10초 동안 업비트 연결이 시간 초과된다


@app.on_event("startup")
async def warm_up():
    """서버가 켜지자마자 업비트 연결을 미리 열어 둔다 (첫 화면이 덜 기다리도록)."""
    async def run():
        try:
            await upbit_get("market/all", {"isDetails": "false"})
            log.info("Upbit connection ready")
        except Exception as e:  # 실패해도 화면 요청 때 다시 시도한다
            log.warning("Upbit warm-up failed: %s", e)
    asyncio.create_task(run())


async def upbit_get(path: str, params: dict):
    """업비트 GET. 429(요청 초과)나 연결 실패면 잠시 기다린 뒤 재시도."""
    async with _lock:
        for attempt in range(1, TRIES + 1):
            try:
                r = await client.get(f"{UPBIT}/{path}", params=params)
            except httpx.TransportError as e:
                # 이 PC의 네트워크에서 가끔 업비트 연결이 멈춘다. 다시 시도한다.
                log.warning("Upbit connect failed (%s) %s - retry %d/%d",
                            type(e).__name__, path, attempt, TRIES)
                await asyncio.sleep(0.5)
                continue
            if r.status_code == 429:
                log.warning("Upbit rate limit (429) %s - retry %d/%d", path, attempt, TRIES)
                await asyncio.sleep(0.5 * attempt)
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


# ---------- 국내주식: 네이버 금융 모바일 (키·로그인 없음, 비공식) ----------
NAVER = "https://m.stock.naver.com/api"
_naver_lock = asyncio.Lock()
naver = httpx.AsyncClient(timeout=httpx.Timeout(10, connect=3),
                          headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"})


async def naver_get(path: str, params: dict, base: str = NAVER):
    """네이버 GET. 한 줄로 세우고 0.05초 간격, 실패하면 3번까지 재시도."""
    async with _naver_lock:
        for attempt in range(1, 4):
            try:
                r = await naver.get(f"{base}/{path}", params=params)
            except httpx.TransportError as e:
                log.warning("Naver connect failed (%s) %s - retry %d/3", type(e).__name__, path, attempt)
                await asyncio.sleep(0.5)
                continue
            await asyncio.sleep(0.05)
            if r.status_code == 429:
                await asyncio.sleep(1.0 * attempt)
                continue
            if r.status_code != 200:
                raise HTTPException(r.status_code, r.text[:200])
            return r.json()
    raise HTTPException(503, "네이버 연결 실패 (재시도 후에도 실패)")


@app.get("/api/kr/stocks")
async def kr_stocks(market: str = Query(..., pattern=r"^(KOSPI|KOSDAQ)$"),
                    page: int = Query(1, ge=1, le=50), size: int = Query(100, ge=1, le=100)):
    """시가총액 순 종목 목록."""
    return await naver_get(f"stocks/marketValue/{market}", {"page": page, "pageSize": size})


@app.get("/api/kr/industries")
async def kr_industries():
    """업종(섹터) 목록: 번호, 이름, 등락률, 상승·하락 종목 수."""
    return await naver_get("stocks/industry", {"page": 1, "pageSize": 100})


@app.get("/api/kr/industry")
async def kr_industry(no: int = Query(..., ge=1, le=9999), page: int = Query(1, ge=1, le=20)):
    """업종에 속한 종목 목록 (100개씩)."""
    return await naver_get(f"stocks/industry/{no}", {"page": page, "pageSize": 100})


@app.get("/api/kr/trend")
async def kr_trend(code: str = Query(..., pattern=r"^[0-9A-Z]{6}$"), size: int = Query(20, ge=1, le=60)):
    """종목의 날짜별 외국인·기관·개인 순매수 수량 (최신 날짜가 먼저)."""
    return await naver_get(f"stock/{code}/trend", {"pageSize": size})


NAVER_CHART = "https://api.stock.naver.com/chart/domestic/item"
NAVER_AC = "https://ac.stock.naver.com"


@app.get("/api/kr/candles")
async def kr_candles(code: str = Query(..., pattern=r"^[0-9A-Z]{6}$"),
                     unit: str = Query("day", pattern=r"^(day|week|month|minute|minute60)$"),
                     start: str = Query(..., pattern=r"^[0-9]{12}$"), end: str = Query(..., pattern=r"^[0-9]{12}$")):
    """종목 봉 (수정주가, 오래된 것 -> 최신). start/end = YYYYMMDDHHmm (한국 시간)."""
    return await naver_get(f"{code}/{unit}", {"startDateTime": start, "endDateTime": end}, base=NAVER_CHART)


@app.get("/api/kr/index")
async def kr_index(code: str = Query(..., pattern=r"^(KOSPI|KOSDAQ)$"),
                   start: str = Query(..., pattern=r"^[0-9]{12}$"), end: str = Query(..., pattern=r"^[0-9]{12}$")):
    """코스피·코스닥 지수 일봉 (비교·시장 추세용)."""
    return await naver_get(f"{code}/day", {"startDateTime": start, "endDateTime": end},
                           base="https://api.stock.naver.com/chart/domestic/index")


@app.get("/api/kr/idx")
async def kr_idx(code: str = Query(..., pattern=r"^(FUT|KOSPI|KPI200)$"),
                 kind: str = Query(..., pattern=r"^(integration|price|trend)$"),
                 size: int = Query(20, ge=1, le=60), bizdate: str = Query("", pattern=r"^([0-9]{8})?$"),
                 page: int = Query(1, ge=1, le=100)):
    """네이버 지수 정보: integration(오늘 투자자별·프로그램), price(일별 종가), trend(그날 투자자별 억원)."""
    params = {"pageSize": size, "page": page} if kind == "price" else ({"bizdate": bizdate} if bizdate else {})
    return await naver_get(f"index/{code}/{kind}", params)


DAUM = "https://m.finance.daum.net/api"
DAUM_HEADERS = {"Referer": "https://m.finance.daum.net/", "User-Agent": "Mozilla/5.0 (Linux; Android 14) Mobile"}


@app.get("/api/kr/daum")
async def kr_daum(kind: str = Query(..., pattern=r"^(masters|futdays|kospidays)$"),
                  code: str = Query("", pattern=r"^([A-Z0-9]{12})?$"), size: int = Query(20, ge=1, le=100),
                  page: int = Query(1, ge=1, le=200)):
    """다음 금융 (키 없음, 비공식). masters = 코스피200 선물 월물 목록, futdays = 월물 일별
    (투자자별 순매수 계약·미결제약정), kospidays = 코스피 일별 (투자자별 순매수 원)."""
    if kind == "masters":
        path, params = "futures/masters", {}
    elif kind == "futdays":
        if not code:
            raise HTTPException(400, "code 필요")
        path, params = f"future/{code}/days", {"page": page, "perPage": size, "pagination": "true"}
    else:
        path, params = "market_index/days", {"market": "KOSPI", "page": page, "perPage": size, "pagination": "true"}
    async with _naver_lock:
        for attempt in range(1, 4):
            try:
                r = await naver.get(f"{DAUM}/{path}", params=params, headers=DAUM_HEADERS)
            except httpx.TransportError:
                await asyncio.sleep(0.5)
                continue
            await asyncio.sleep(0.05)
            if r.status_code == 429:
                await asyncio.sleep(1.0 * attempt)
                continue
            if r.status_code != 200:
                raise HTTPException(r.status_code, r.text[:200])
            return r.json()
    raise HTTPException(503, "다음 연결 실패 (재시도 후에도 실패)")


YAHOO_CHART = "https://query1.finance.yahoo.com/v8/finance/chart"


@app.get("/api/us/chart")
async def us_chart(symbol: str = Query(..., pattern=r"^[A-Z0-9^.=\-]{1,12}$"),  # =·- : 환율(KRW=X)·선물(CL=F)·달러지수(DX-Y.NYB)
                   range_: str = Query("1y", alias="range", pattern=r"^(5d|3mo|6mo|1y|2y|730d)$"),
                   interval: str = Query("1d", pattern=r"^(1d|60m)$")):
    """야후 차트 (키 없음, 비공식). 미국 ETF 일봉(테마 비교) / 국내 주식 1시간봉(005930.KS, 약 2년)."""
    return await naver_get(symbol, {"interval": interval, "range": range_}, base=YAHOO_CHART)


DATA_GO_KR = "https://apis.data.go.kr/1220000/Itemtrade/getItemtradeList"
DATA_GO_KR_CTY = "https://apis.data.go.kr/1220000/nitemtrade/getNitemtradeList"  # 품목별 국가별 (나라 안 정하면 전체)
KEYS_FILE = Path(__file__).resolve().parent / "keys.local.json"


def data_go_kr_key() -> str:
    """공공데이터포털 인증키 (server/keys.local.json, 저장소 제외). Encoding 키여도 풀어서 쓴다."""
    import json
    from urllib.parse import unquote
    try:
        key = json.loads(KEYS_FILE.read_text(encoding="utf-8")).get("dataGoKr", "").strip()
    except (OSError, ValueError):
        key = ""
    return unquote(key)


def data_go_kr_keys() -> list[str]:
    """금융위원회 API용 키 목록: dataGoKr, 그다음 dataGoKr2 (있으면). 앞 키가 '등록되지 않은 키'면 다음 키로."""
    import json
    from urllib.parse import unquote
    try:
        j = json.loads(KEYS_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        j = {}
    keys = []
    for name in ("dataGoKr", "dataGoKr2"):
        k = unquote(str(j.get(name, "")).strip())
        if k and k not in keys:
            keys.append(k)
    return keys


@app.get("/api/kr/export")
async def kr_export(hs: str = Query(..., pattern=r"^[0-9]{2,10}$"),
                    start: str = Query(..., pattern=r"^[0-9]{6}$"), end: str = Query(..., pattern=r"^[0-9]{6}$"),
                    by: str = Query("item", pattern=r"^(item|country)$")):
    """관세청 품목별 수출입실적 (월별, XML 그대로 돌려줌. 조회 기간 1년 이내). by=country 면 나라별."""
    key = data_go_kr_key()
    if not key:
        raise HTTPException(400, "공공데이터포털 키 없음 (server/keys.local.json 의 dataGoKr)")
    for attempt in range(1, 4):
        try:
            r = await naver.get(DATA_GO_KR_CTY if by == "country" else DATA_GO_KR,
                                params={"serviceKey": key, "strtYymm": start, "endYymm": end,
                                        "hsSgn": hs, "numOfRows": 20000}, timeout=60)
        except httpx.TransportError:
            await asyncio.sleep(1.0 * attempt)
            continue
        if r.status_code != 200 or "<resultCode>00</resultCode>" not in r.text:
            msg = r.text.replace(key, "<KEY>")[:300]
            raise HTTPException(502, f"관세청 조회 실패 ({r.status_code}): {msg}")
        return {"xml": r.text}
    raise HTTPException(503, "관세청 연결 실패 (재시도 후에도 실패)")


# 금융위원회 (공공데이터포털, 같은 키): 상장종목정보(종목코드 -> 법인등록번호), 기업 요약 재무정보
FSC = {
    # KRX상장종목정보·주식시세정보는 V2 주소 (/service 없음, 기능 이름도 _V2). 예전 주소는 '등록되지 않은 서비스키'가 남
    # V2 KRX상장종목정보의 srtnCd는 'A005930'처럼 A가 붙어 온다 (앱에서 떼고 비교)
    "krx": "https://apis.data.go.kr/1160100/GetKrxListedInfoService_V2/getItemInfo_V2",
    "summ": "https://apis.data.go.kr/1160100/service/GetFinaStatInfoService_V2/getSummFinaStat_V2",
    "price": "https://apis.data.go.kr/1160100/GetStockSecuritiesInfoService_V2/getStockPriceInfo_V2",
}


@app.get("/api/kr/fsc")
async def kr_fsc(op: str = Query(..., pattern=r"^(krx|summ|price)$"),
                 likeSrtnCd: str | None = Query(None, pattern=r"^[0-9A-Z]{6}$"),
                 crno: str | None = Query(None, pattern=r"^[0-9]{13}$"),
                 bizYear: str | None = Query(None, pattern=r"^[0-9]{4}$"),
                 beginBasDt: str | None = Query(None, pattern=r"^[0-9]{8}$"),
                 endBasDt: str | None = Query(None, pattern=r"^[0-9]{8}$"),
                 numOfRows: int = Query(20, ge=1, le=3000)):
    """금융위원회 API 중계 (JSON 그대로). 키가 두 개면 앞 키가 막힐 때(401/403) 다음 키로 다시 시도."""
    keys = data_go_kr_keys()
    if not keys:
        raise HTTPException(400, "공공데이터포털 키 없음 (server/keys.local.json 의 dataGoKr)")
    base = {"resultType": "json", "numOfRows": numOfRows}
    for k, v in (("likeSrtnCd", likeSrtnCd), ("crno", crno), ("bizYear", bizYear),
                 ("beginBasDt", beginBasDt), ("endBasDt", endBasDt)):
        if v:
            base[k] = v
    last = ""
    for i, key in enumerate(keys):
        r = None
        for attempt in range(1, 4):
            try:
                r = await naver.get(FSC[op], params={**base, "serviceKey": key}, timeout=30)
                break
            except httpx.TransportError:
                await asyncio.sleep(1.0 * attempt)
        if r is None:
            raise HTTPException(503, "금융위원회 연결 실패 (재시도 후에도 실패)")
        if r.status_code == 200:
            if i > 0:
                log.info("FSC %s: key #%d worked", op, i + 1)
            return r.json()
        text = r.text
        for k in keys:
            text = text.replace(k, "<KEY>")
        last = f"키 {i + 1}번 ({r.status_code}): {text[:300]}"
        if r.status_code not in (401, 403):
            break
    raise HTTPException(502, f"금융위원회 조회 실패 · {last}")


@app.get("/api/kr/search")
async def kr_search(q: str = Query(..., min_length=1, max_length=30)):
    """종목 이름·코드 검색 (네이버 자동완성)."""
    return await naver_get("ac", {"q": q, "target": "stock"}, base=NAVER_AC)


@app.get("/api/kr/basic")
async def kr_basic(code: str = Query(..., pattern=r"^[0-9A-Z]{6}$")):
    """종목 현재가·등락률·장 상태."""
    return await naver_get(f"stock/{code}/basic", {})


@app.middleware("http")
async def no_stale_files(request, call_next):
    """화면 파일은 매번 바뀌었는지 확인하게 한다 (git pull 뒤 예전 JS가 캐시에서 실행되는 것 방지)."""
    response = await call_next(request)
    if not request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-cache"
    return response


# ---------- 장중 수급 기록 (외국인 시간대별) ----------
# 지난 날짜의 시간대별 투자자 매매는 무료 출처가 없어서, 서버가 켜져 있는 동안 장중 5분마다 직접 기록한다.
# 값은 '오늘 지금까지 누적' (네이버, 억원). 구간 순매수 = 구간 끝 누적 − 구간 시작 누적.
# 저장: server/data/intraday/YYYYMMDD.json (저장소 제외). 평일 08:55~15:45 (한국 시간), 네이버 날짜가 오늘일 때만.
KST = timezone(timedelta(hours=9))
INTRADAY_DIR = Path(__file__).resolve().parent / "data" / "intraday"
INTRADAY_EVERY = 300  # 초


def _num(s):
    try:
        return float(str(s).replace(",", "").replace("+", ""))
    except (TypeError, ValueError):
        return None


async def intraday_snapshot() -> dict | None:
    """지금 값 한 줄. 네이버 날짜가 오늘이 아니면(휴장·장 전) None."""
    today = datetime.now(KST).strftime("%Y%m%d")
    kospi = await naver_get("index/KOSPI/integration", {})
    deal = kospi.get("dealTrendInfo") or {}
    if deal.get("bizdate") != today:
        return None
    kosdaq = (await naver_get("index/KOSDAQ/integration", {})).get("dealTrendInfo") or {}
    fut = (await naver_get("index/FUT/integration", {})).get("dealTrendInfo") or {}
    prog = kospi.get("programTrendInfo") or {}
    row = {
        "t": datetime.now(KST).strftime("%H:%M"),
        "kospiFor": _num(deal.get("foreignValue")), "kospiOrg": _num(deal.get("institutionalValue")),
        "kospiInd": _num(deal.get("personalValue")),
        "kosdaqFor": _num(kosdaq.get("foreignValue")) if kosdaq.get("bizdate") == today else None,
        "futFor": _num(fut.get("foreignValue")) if fut.get("bizdate") == today else None,
        "progArb": _num(prog.get("indexDifferenceReal")), "progNon": _num(prog.get("indexBiDifferenceReal")),
    }
    for key, code in (("kospi", "KOSPI"), ("fut", "FUT")):
        try:
            p = await naver_get(code, {}, base="https://polling.finance.naver.com/api/realtime/domestic/index")
            row[key] = _num(p["datas"][0].get("closePriceRaw"))
        except Exception:
            row[key] = None
    try:
        y = await naver_get("KRW=X", {"interval": "1d", "range": "1d"}, base=YAHOO_CHART)
        row["usdkrw"] = y["chart"]["result"][0]["meta"].get("regularMarketPrice")
    except Exception:
        row["usdkrw"] = None
    return row


def _intraday_file(date: str) -> Path:
    return INTRADAY_DIR / f"{date}.json"


async def intraday_record_once() -> bool:
    row = await intraday_snapshot()
    if not row:
        return False
    date = datetime.now(KST).strftime("%Y%m%d")
    INTRADAY_DIR.mkdir(parents=True, exist_ok=True)
    f = _intraday_file(date)
    rows = json.loads(f.read_text(encoding="utf-8")) if f.exists() else []
    if rows and rows[-1].get("t") == row["t"]:
        rows[-1] = row  # 같은 분이면 덮어쓴다
    else:
        rows.append(row)
    f.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
    return True


@app.on_event("startup")
async def intraday_recorder():
    async def loop():
        while True:
            now = datetime.now(KST)
            # 다음 5분 경계까지 기다린다 (09:00, 09:05, ...)
            wait = INTRADAY_EVERY - (now.minute * 60 + now.second) % INTRADAY_EVERY
            await asyncio.sleep(wait + 2)
            now = datetime.now(KST)
            mins = now.hour * 60 + now.minute
            if now.weekday() < 5 and 8 * 60 + 55 <= mins <= 15 * 60 + 45:
                try:
                    if await intraday_record_once():
                        log.info("intraday flow recorded %s", now.strftime("%H:%M"))
                except Exception as e:  # 한 번 실패해도 다음 5분에 다시
                    log.warning("intraday record failed: %s", e)
    asyncio.create_task(loop())


@app.get("/api/kr/intraday")
async def kr_intraday(date: str = Query("", pattern=r"^([0-9]{8})?$")):
    """기록한 장중 수급. date 없으면 기록된 날짜 목록."""
    if not date:
        files = sorted(INTRADAY_DIR.glob("*.json")) if INTRADAY_DIR.exists() else []
        return {"dates": [p.stem for p in files], "recording": True}
    f = _intraday_file(date)
    if not f.exists():
        raise HTTPException(404, "그날 기록 없음")
    return {"date": date, "rows": json.loads(f.read_text(encoding="utf-8"))}


# 화면 파일 (맨 마지막에 등록해야 /api 경로를 가리지 않는다)
app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="web")
