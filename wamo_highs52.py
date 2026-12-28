#!/usr/bin/env python3
"""52주 신고가 공통 계산 (2026-10-31 사용자 결정: 노션 기록과 같은 기준 하나로 통일).

화면·노션·보고서가 각자 다른 종목 범위로 신고가를 세서 같은 날 숫자가 달랐다(미국 10/30: 노션 107, 레이더 70,
상황판 19). 이 모듈이 한 번만 계산해 wamo_highs52.json 으로 내놓고, 다른 곳은 이 결과를 읽는다.

기준은 노션 기록(global-high-radar claude-automations/state/notion-52w/n52.py)과 같다.
- 대상: 한국 KOSPI·KOSDAQ 보통주 시총 1,000억 원 이상(우선주·스팩 제외),
        미국 NYSE·NASDAQ·AMEX 보통주 시총 20억 달러 이상(ETF·우선주·워런트·SPAC 제외,
        같은 회사의 여러 주식 종류는 티커가 가장 짧은 하나만, BRK.A 제외).
- 신고가: 그날 장중 고가 ≥ 그 전 1년(365일) 동안의 최고가 × 0.9999. 신저가는 저가로 같은 방식.
- 종목 목록: 한국은 네이버 시가총액 순 목록(1,000억 원 밑으로 내려가면 멈춤), 미국은 나스닥 공식 스크리너.
  노션 기록은 TradingView 스크리너를 쓰지만, 무료 GitHub 작업에서는 쓸 수 없어 공식 목록으로 바꿨다.
- 가격: 야후 일봉(노션 기록의 예비 경로와 같은 판정).

  python3 wamo_highs52.py --market KR|US|auto [--day YYYY-MM-DD] [--out wamo_highs52.json]

처음에는 노션 기록과 나란히 돌려(shadow) 같은 날 결과를 비교한다(RADAR_READ_TOKEN 이 있으면 노션 기록의
history.json 을 읽어 shadow 칸에 겹침·차이를 남긴다). 비교가 맞으면 다른 곳이 이 파일을 읽게 바꾼다.
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'wamo_highs52.json'
UA = 'Mozilla/5.0 (WAMO daily market dashboard)'
KST = timezone(timedelta(hours=9))

KR_MIN_CAP = 1e11      # 1,000억 원
US_MIN_CAP = 2e9       # 20억 달러
# 나스닥 목록의 시총은 '목록을 받은 때의 가격' 기준이라, 그날 크게 오른 경계 종목(11/6 ARHS·REPL·VIR, 시총 20억 달러 안팎)이
# 빠졌다. 그래서 기준의 70%까지 넓게 받은 뒤, 그날 종가로 시총을 다시 계산해 기준을 본다(노션은 그날 마감 시총).
US_CAP_SLACK = 0.7
TOUCH = 0.9999         # 노션 기록과 같은 허용치(소수점 반올림 차이)
# 새로 상장한 종목(MSG Rangers 등)은 1년치가 없어도 있는 기간의 최고가로 본다. 노션 기록(트레이딩뷰)이 그렇게
# 센다(2026-11-03·04·06·09 노션에만 MSGR). 5거래일보다 짧으면 판단하지 않는다.
MIN_PRIOR_BARS = 5
INDEX = {'KR': '^KS11', 'US': '^GSPC'}
# 야후가 지수의 마지막 일봉만 잠깐 빼고 줄 때가 있어(2026-12-23 09:12 KST) 대표 종목으로도 거래일을 확인한다.
DAY_CHECK = {'KR': '005930.KS', 'US': 'AAPL'}
LABEL = {'KR': '한국', 'US': '미국'}
US_EXCLUDE = {'BRK.A', 'BRK-A'}
WORKERS = 8


# ------------------------------------------------------------------ http
def get_json(url, headers=None, data=None, retries=3, timeout=25):
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, data=data, headers={'User-Agent': UA, 'Accept': 'application/json', **(headers or {})})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode('utf-8'))
        except urllib.error.HTTPError as exc:
            if exc.code in (400, 401, 403, 404):
                raise
            last = exc
        except (OSError, ValueError) as exc:
            last = exc
        time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f'{type(last).__name__}: {url.split("?")[0]}')


# ------------------------------------------------------------------ universe
def kr_preferred(code, name):
    """우선주·스팩. 노션 기록과 같은 규칙(코드 끝자리 5·7·9·K)에 이름 검사를 더한다."""
    return code[-1] in '579K' or '스팩' in name or name.endswith(('우', '우B', '우C'))


def universe_kr(fetch=get_json):
    out = []
    for market, suffix in (('KOSPI', '.KS'), ('KOSDAQ', '.KQ')):
        for page in range(1, 81):
            payload = fetch(f'https://m.stock.naver.com/api/stocks/marketValue/{market}?page={page}&pageSize=100')
            stocks = payload.get('stocks') if isinstance(payload, dict) else None
            if not stocks:
                break
            below = False
            for s in stocks:
                code, name = str(s.get('itemCode') or ''), str(s.get('stockName') or '').strip()
                try:
                    cap = int(s.get('marketValueRaw'))
                except (TypeError, ValueError):
                    continue
                if cap < KR_MIN_CAP:
                    below = True  # 시가총액 순이라 여기부터는 모두 기준 밑
                    continue
                # ETF·ETN 같은 펀드는 주식이 아니다(stockEndType 'etf' 등). 노션 기록도 보통주만 본다.
                # 거래정지 종목은 야후에 같은 가격이 계속 찍혀 신고가로 잘못 잡힌다(삼부토건 10/30 등).
                halted = str(((s.get('tradeStopType') or {}).get('name')) or 'TRADING') != 'TRADING'
                if (halted or str(s.get('stockEndType') or 'stock') != 'stock'
                        or not re.fullmatch(r'[0-9A-Z]{6}', code) or kr_preferred(code, name)):
                    continue
                out.append({'code': code, 'yahoo': code + suffix, 'name': name, 'board': market, 'cap': cap})
            if below:
                break
    return out


CLASS_RE = re.compile(r'\s+(Class [A-Z]\b.*|Series [A-Z]\b.*|Common Stock.*|Ordinary Shares.*|Capital Stock.*|'
                      r'Common Shares.*|Subordinate Voting Shares.*|Voting Shares.*)$', re.I)


def company_key(name):
    """같은 회사의 여러 주식 종류를 하나로 묶는 열쇠(예: Alphabet Class A·Class C)."""
    return CLASS_RE.sub('', str(name or '')).strip().rstrip(',.').lower()


def us_excluded(symbol, name):
    symbol, upper = str(symbol or '').upper().strip(), f" {str(name or '').upper().strip()} "
    if not symbol or len(symbol) > 8 or any(c in symbol for c in '^=+/') or symbol in US_EXCLUDE:
        return True
    # 낱말 단위로 본다: 'SPAC' 이 'Extra SPACE Storage' 를 빼던 일(2026-11-06 노션 비교에서 EXR 누락)이 있었다.
    words = (' ETF', ' ETN', 'EXCHANGE TRADED', 'INDEX FUND', 'WARRANT', 'RIGHTS', ' RIGHT ', ' ACQUISITION', ' SPAC ', 'UNITS',
             ' UNIT ', 'PREFERRED', 'DEPOSITARY SHARE', 'DEPOSITARY RECEIPT', ' ADR ', ' ADS ', 'TEST STOCK', ' NOTES ')
    if any(w in upper for w in words):
        return True
    return bool(re.search(r'(?:[-./]W|WS|[-./]U)$', symbol))


US_CACHE = ROOT / 'wamo_highs52_universe_US.json'
US_CACHE_DAYS = 7
# 미국 종목 목록은 나스닥이 자동 접속용으로 공개한 상장 종목 파일을 쓴다. 나스닥 홈페이지 목록(api.nasdaq.com)은
# 2026-11-10 저녁부터 아카마이 봇 차단(403)으로 막혀, 2026-11-11 사용자 결정으로 바꿨다.
SYMDIR = ('https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt',
          'https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt')
US_EXCHANGES = {'N', 'A'}      # otherlisted 의 거래소: N=NYSE, A=NYSE American (P=Arca 는 거의 ETF)
CAP_FRESH_DAYS = 7             # 시총(야후)은 이 기간마다 다시 받는다
CAP_NEAR = (0.5, 2.0)          # 기준의 이 배수 사이(10억~40억 달러)는 매일 다시 받는다
CAP_WORKERS = 12
# 야후 시총 시계열(trailingMarketCap)이 2026-12-16 무렵부터 모든 종목에 빈 값을 돌려줘, 시총이 전부 0으로 저장되고
# 미국 대상이 0종목이 됐다(12/16·12/17 신고가 0건). 같은 주소에서 받히는 발행주식수(분기 보통주 수) × 최근 종가로
# 시총을 대신 잰다(2026-12-18 사용자: 알아서 조치). 사본 형식 번호를 올려 0으로 오염된 옛 사본은 한 번 버린다.
US_CACHE_VERSION = 2
SHARE_TYPES = ('quarterlyOrdinarySharesNumber', 'annualOrdinarySharesNumber')
SPARK_BATCH = 20               # 야후 spark 는 한 번에 20종목까지 받는다(50 이상은 400)
MIN_CAP_OK = 0.2               # 새로 받은 종목 가운데 시총을 얻은 비율이 이보다 낮으면 멈춘다(빈 결과를 올리지 않음)


def get_text(url, retries=3, timeout=30):
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read().decode('utf-8', 'replace')
        except urllib.error.HTTPError as exc:
            if exc.code in (400, 401, 403, 404):
                raise
            last = exc
        except OSError as exc:
            last = exc
        time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f'{type(last).__name__}: {url}')


def symdir_lines(url, text=get_text, retries=3):
    """상장 종목 파일의 줄. 나스닥이 가끔 정상 코드(200)로 봇 차단 HTML 을 보낸다(2026-12-28). 그러면 NYSE 나 나스닥 한쪽이
    통째로 빠지므로, 머리줄과 끝줄(File Creation Time)이 있는지 보고 아니면 다시 받는다."""
    for attempt in range(retries):
        body = text(url)
        if 'Security Name|' in body.split('\n', 1)[0] and 'File Creation Time' in body:
            return body.splitlines()
        if attempt < retries - 1:
            time.sleep(3 * (attempt + 1))
    raise RuntimeError(f'상장 종목 파일이 아닙니다: {url}')


def us_symbols(text=get_text):
    """나스닥·NYSE·NYSE American 보통주 [(티커, 이름)]. ETF·시험 종목·우선주($)·워런트·유닛은 뺀다."""
    out = []
    for url in SYMDIR:
        lines = symdir_lines(url, text)
        head = lines[0].split('|')
        for line in lines[1:]:
            if line.startswith('File Creation Time'):
                continue
            r = dict(zip(head, line.split('|')))
            if r.get('ETF') == 'Y' or r.get('Test Issue') == 'Y':
                continue
            if 'Exchange' in r and r['Exchange'] not in US_EXCHANGES:
                continue
            sym = str(r.get('Symbol') or r.get('ACT Symbol') or '').strip().upper()
            name = str(r.get('Security Name') or '').strip()
            if '$' in sym or us_excluded(sym, name):
                continue
            out.append((sym, name))
    if len(out) < 3000:
        raise RuntimeError(f'미국 상장 종목 목록이 비정상적으로 적습니다: {len(out)}')
    return out


def yahoo_cap(symbol, fetch=get_json, now=None):
    """야후의 최근 시가총액(trailingMarketCap)과 그 날짜, 그리고 발행주식수. 없으면 None.
    시총이 비어 있으면 발행주식수만 돌려주고, 시총은 universe_us 가 최근 종가를 곱해 만든다."""
    now = int((now or datetime.now(timezone.utc)).timestamp())
    types = ','.join(('trailingMarketCap',) + SHARE_TYPES)
    url = ('https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/'
           f'{urllib.parse.quote(symbol)}?type={types}&period1={now - 800 * 86400}&period2={now}')
    try:
        res = ((fetch(url).get('timeseries') or {}).get('result')) or []
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None, None, None
        raise

    def latest(key):
        vals = [v for r in res for v in (r.get(key) or []) if v and v.get('reportedValue')]
        return max(vals, key=lambda x: x.get('asOfDate') or '') if vals else None
    cap = latest('trailingMarketCap')
    shares = next((s for s in (latest(k) for k in SHARE_TYPES) if s), None)
    shares = float(shares['reportedValue']['raw']) if shares else None
    if cap:
        return float(cap['reportedValue']['raw']), cap.get('asOfDate'), shares
    return None, None, shares


def yahoo_last_closes(symbols, fetch=get_json):
    """{야후 티커: (최근 종가, 그 날짜)}. 야후 spark 로 20종목씩 받는다. 못 받은 종목은 빠진다."""
    out = {}

    def work(batch):
        q = urllib.parse.urlencode({'symbols': ','.join(batch), 'range': '5d', 'interval': '1d'})
        try:
            return fetch(f'https://query1.finance.yahoo.com/v8/finance/spark?{q}') or {}
        except (RuntimeError, urllib.error.HTTPError, OSError, ValueError):
            return {}
    batches = [symbols[i:i + SPARK_BATCH] for i in range(0, len(symbols), SPARK_BATCH)]
    with ThreadPoolExecutor(CAP_WORKERS) as pool:
        for got in pool.map(work, batches):
            for sym, r in got.items():
                pts = [(t, c) for t, c in zip((r or {}).get('timestamp') or [], (r or {}).get('close') or [])
                       if t and c]
                if pts:
                    t, c = pts[-1]
                    out[sym] = (float(c), datetime.fromtimestamp(t, timezone.utc).date().isoformat())
    return out


def universe_us(fetch=get_json, text=get_text, cache=None, today=None):
    """미국 대상 종목: 상장 종목 파일 + 야후 시총. 시총은 사본(data 브랜치)에 두고 7일마다, 기준 근처는 매일 다시 받는다.
    시총은 그날 종가로 다시 계산되므로(day_cap) 며칠 지난 시총이어도 기준 판정은 맞다."""
    test = cache is None and fetch is not get_json      # 시험용 가짜 자료는 사본을 쓰지도 읽지도 않는다
    cache = None if test else Path(cache or US_CACHE)
    today = today or datetime.now(timezone.utc).date()
    try:
        saved = json.loads(cache.read_text(encoding='utf-8')) if cache else {}
    except (OSError, ValueError):
        saved = {}
    # 옛 형식 사본의 시총은 12/16·12/17 에 0으로 덮였으므로 버리고 다시 받는다(종목 목록은 그대로 쓸 수 있다)
    caps = (saved.get('caps') or {}) if saved.get('version') == US_CACHE_VERSION else {}
    try:
        symbols = us_symbols(text)
    except (urllib.error.HTTPError, RuntimeError, OSError, ValueError) as exc:
        try:
            age = datetime.now(timezone.utc) - datetime.fromisoformat(saved['savedAt'])
            symbols = [tuple(x) for x in saved['symbols']]
        except (KeyError, TypeError, ValueError):
            raise exc
        if age > timedelta(days=US_CACHE_DAYS):
            raise
        print(f'상장 종목 목록을 받지 못해({type(exc).__name__}) {saved["savedAt"][:16]} 사본 {len(symbols)}종목을 씁니다', flush=True)

    def stale(sym):
        c = caps.get(sym)
        if not c:
            return True
        cap, _, checked = c
        try:
            age = (today - date.fromisoformat(checked)).days
        except (TypeError, ValueError):
            return True
        near = cap and CAP_NEAR[0] * US_MIN_CAP <= cap <= CAP_NEAR[1] * US_MIN_CAP
        return age >= CAP_FRESH_DAYS or (near and age >= 1)

    todo = [sym for sym, _ in symbols if stale(sym)]
    failed = 0

    def work(sym):
        try:
            return sym, yahoo_cap(sym.replace('.', '-'), fetch)
        except (RuntimeError, urllib.error.HTTPError, OSError, ValueError):
            return sym, None
    fresh, by_shares = {}, {}
    with ThreadPoolExecutor(CAP_WORKERS) as pool:
        for sym, got in pool.map(work, todo):
            if got is None:
                failed += 1
                continue
            cap, cap_date, shares = got
            if not cap and shares:
                by_shares[sym] = shares
            fresh[sym] = [cap or 0, cap_date, today.isoformat()]
    if by_shares:
        # 야후 시총이 비면 발행주식수 × 최근 종가. 그 종가 날짜를 시총 날짜로 두어 scan 이 그날 종가로 다시 환산한다.
        closes = yahoo_last_closes([s.replace('.', '-') for s in by_shares], fetch)
        for sym, shares in by_shares.items():
            px = closes.get(sym.replace('.', '-'))
            if px:
                fresh[sym] = [round(shares * px[0]), px[1], today.isoformat()]
    if todo:
        got_cap = sum(1 for v in fresh.values() if v[0])
        print(f'미국 시총 새로 받음 {len(todo) - failed}/{len(todo)} · 시총 있음 {got_cap} '
              f'(발행주식수×종가 {sum(1 for s in by_shares if fresh[s][0])}) · 사본 {len(caps)}종목', flush=True)
        if len(todo) > 500 and failed > len(todo) * 0.3:
            raise RuntimeError(f'야후 시총 조회 실패가 너무 많습니다: {failed}/{len(todo)}')
        if len(todo) > 500 and got_cap < len(todo) * MIN_CAP_OK:
            # 12/16·12/17 처럼 빈 시총을 0으로 저장하고 '대상 0'을 올리지 않도록, 사본도 쓰지 않고 멈춘다
            raise RuntimeError(f'야후 시총이 거의 비어 있습니다: {got_cap}/{len(todo)}')
    # 빈 응답으로 전에 받은 시총을 지우지 않는다. 확인한 날짜를 그대로 두어 다음 회차에 다시 받는다.
    caps.update({k: v for k, v in fresh.items() if v[0] or not (caps.get(k) or [0])[0]})
    if cache:
        try:
            keep = {sym for sym, _ in symbols}
            cache.write_text(json.dumps({'version': US_CACHE_VERSION,
                                         'savedAt': datetime.now(timezone.utc).isoformat(), 'symbols': symbols,
                                         'caps': {k: v for k, v in caps.items() if k in keep}},
                                        ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
        except OSError:
            pass
    # 노션 기록(트레이딩뷰)은 같은 회사의 주식 종류(LLYVA·LLYVK, BF.A)를 각각 센다(2026-11-06 비교).
    # 종류마다 따로 두고, 시총이 비어 있는 종류는 같은 회사 다른 종류의 시총으로 기준을 본다.
    company = {}
    for sym, name in symbols:
        key = company_key(name) or sym
        c = caps.get(sym) or [0, None, None]
        if (c[0] or 0) > company.get(key, (0, None))[0]:
            company[key] = (c[0], c[1])
    out = []
    for sym, name in symbols:
        c = caps.get(sym) or [0, None, None]
        cap, cap_date = (c[0], c[1]) if c[0] else company.get(company_key(name) or sym, (0, None))
        if cap and cap >= US_MIN_CAP * US_CAP_SLACK:
            out.append({'code': sym, 'yahoo': sym.replace('.', '-'), 'name': name, 'cap': cap,
                        'capDate': cap_date, 'minCap': US_MIN_CAP})
    return out


# ------------------------------------------------------------------ prices
def yahoo_bars(symbol, day, fetch=get_json):
    """day 까지 약 1년치 일봉 {date: (high, low, close)}. 없으면 {}. 거래량이 0인 날(거래정지)은 뺀다."""
    end = datetime(day.year, day.month, day.day, tzinfo=timezone.utc) + timedelta(days=2)
    start = end - timedelta(days=380)
    q = urllib.parse.urlencode({'period1': int(start.timestamp()), 'period2': int(end.timestamp()), 'interval': '1d'})
    last = None
    for host in ('query1', 'query2'):
        try:
            res = (fetch(f'https://{host}.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}?{q}')
                   .get('chart') or {}).get('result')
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return {}
            last = exc
            continue
        except RuntimeError as exc:
            last = exc
            continue
        if not res:
            return {}
        r = res[0]
        quote = (r.get('indicators') or {}).get('quote') or [{}]
        q0 = quote[0]
        meta = r.get('meta') or {}
        off = meta.get('gmtoffset') or 0
        # 야후는 마감 몇 시간 뒤 한동안 마지막 일봉의 종가만 비워 준다(고가·저가·거래량은 있음). 그날을 버리면 기준일이
        # 하루 밀리거나 '일봉 없음'이 되므로, 같은 날의 정규장 마지막 가격으로 채운다(2026-12-23 확인).
        last_t, last_px = meta.get('regularMarketTime'), meta.get('regularMarketPrice')
        last_day = datetime.fromtimestamp(last_t + off, timezone.utc).date() if last_t else None
        bars = {}
        vols = q0.get('volume') or []
        for i, (t, h, l, c) in enumerate(zip(r.get('timestamp') or [], q0.get('high') or [], q0.get('low') or [], q0.get('close') or [])):
            v = vols[i] if i < len(vols) else None
            d = datetime.fromtimestamp(t + off, timezone.utc).date()
            if c is None and d == last_day:
                c = last_px
            if h is None or c is None or v == 0:
                continue
            bars[d] = (h, l, c)
        return bars
    raise RuntimeError(f'야후 일봉 실패: {symbol} ({type(last).__name__})')


def judge(bars, day):
    """(신고가?, 신저가?, 종가, 등락률). 그날 봉이 없거나 이력이 짧으면 None."""
    if day not in bars:
        return None
    dates = sorted(bars)
    prior = [bars[d] for d in dates if day - timedelta(days=365) < d < day]
    if len(prior) < MIN_PRIOR_BARS:
        return None
    h, l, c = bars[day]
    pc = bars[[d for d in dates if d < day][-1]][2]
    hi = h >= max(p[0] for p in prior) * TOUCH
    lows = [p[1] for p in prior if p[1] is not None]
    lo = l is not None and bool(lows) and l <= min(lows) * (2 - TOUCH)
    return hi, lo, c, (c / pc - 1) * 100 if pc else None


# ------------------------------------------------------------------ session
# 그날 일봉을 '끝난 날'로 보는 시각(그 시장 현지 시각). 한국은 15:30 마감인데 야후 한국 시세가 약 20분 늦게
# 들어와 15:52 부터, 미국은 16:00 마감 뒤 종가가 자리 잡는 16:08 부터 쓴다(2026-10-31 사용자: 마감 뒤 최대한 빨리).
READY_AT = {'KR': (15, 52), 'US': (16, 8)}


def local_now(market, now=None):
    from zoneinfo import ZoneInfo
    now = now or datetime.now(timezone.utc)
    return now.astimezone(KST if market == 'KR' else ZoneInfo('America/New_York'))


def wait_until_ready(market, now=None, sleep=time.sleep, max_wait=25 * 60):
    """마감 직후(마감 ~ READY_AT 사이)에 시작했으면 READY_AT 까지 기다린다. 그 밖에는 바로 돌아간다."""
    local = local_now(market, now)
    close = (15, 30) if market == 'KR' else (16, 0)
    ready = local.replace(hour=READY_AT[market][0], minute=READY_AT[market][1], second=0, microsecond=0)
    if local.weekday() < 5 and (local.hour, local.minute) >= close and local < ready:
        wait = (ready - local).total_seconds()
        if wait <= max_wait:
            print(f'{market} 종가 자리 잡기를 기다림: {int(wait)}초', flush=True)
            sleep(wait)
            return wait
    return 0


def target_day(market, now=None, fetch=get_json):
    """그 시장의 가장 최근 '끝난' 거래일. 지수와 대표 종목 일봉에서 READY_AT 이 지난 날 중 마지막."""
    local, close_at = local_now(market, now), READY_AT[market]
    finished = local.date() if (local.hour, local.minute) >= close_at else local.date() - timedelta(days=1)
    days = []
    for symbol in (INDEX[market], DAY_CHECK[market]):
        try:
            days += [d for d in yahoo_bars(symbol, finished, fetch) if d <= finished]
        except (RuntimeError, urllib.error.HTTPError) as exc:
            print(f'{market} 거래일 확인 실패: {symbol} ({exc})', flush=True)
    if not days:
        raise RuntimeError(f'{market} 지수 일봉을 받지 못했습니다')
    return max(days)


# ------------------------------------------------------------------ run
def day_cap(item, close):
    """그날 종가로 다시 계산한 시총. 목록 가격(last)이 없으면 목록 시총 그대로."""
    last = item.get('last')
    if not last or not close:
        return item['cap']
    return round(item['cap'] * close / last)


def scan(market, day, universe, fetch=get_json, workers=WORKERS):
    def work(item):
        try:
            bars = yahoo_bars(item['yahoo'], day, fetch)
        except RuntimeError as exc:
            return item, None, str(exc)
        if item.get('capDate') and bars:
            # 시총을 잰 날의 종가(그날 봉이 없으면 그 전 마지막 봉)를 기준 가격으로 둔다 → day_cap 이 그날 종가로 환산
            try:
                cd = date.fromisoformat(item['capDate'])
                prev = [d for d in bars if d <= cd]
                if prev:
                    item = {**item, 'last': bars[max(prev)][2]}
            except ValueError:
                pass
        return item, judge(bars, day), None
    highs, lows, failed, missing = [], 0, [], 0
    with ThreadPoolExecutor(workers) as pool:
        for item, result, error in pool.map(work, universe):
            if error:
                failed.append(item['code'])
                continue
            if result is None:
                missing += 1
                continue
            hi, lo, close, chg = result
            cap = day_cap(item, close)
            if item.get('minCap') and cap < item['minCap']:
                continue
            lows += bool(lo)
            if hi:
                row = {k: item[k] for k in ('code', 'name') if k in item}
                row['cap'] = cap
                row.update({k: item[k] for k in ('board', 'sector', 'industry') if item.get(k)})
                row['close'] = round(close, 4)
                row['chgPct'] = None if chg is None else round(chg, 2)
                highs.append(row)
    highs.sort(key=lambda r: -r['cap'])
    return {'asOf': day.isoformat(), 'universe': len(universe), 'failed': len(failed), 'noBar': missing,
            'failedCodes': failed[:50], 'highs': highs, 'highCount': len(highs), 'lowCount': lows}


# ------------------------------------------------------------------ taxonomy
UNCLASSIFIED = '기타'


def classify_rows(market, rows, classifier):
    """신고가 행에 공통 업종 분류(wamo_taxonomy)를 붙이고 큰 업종별 개수를 돌려준다(업종 확산도의 바탕)."""
    groups = {}
    for row in rows:
        c = classifier.classify(market, row.get('code'))
        row.update({'group': c['group'], 'detail': c['industry'], 'baskets': c['baskets']})
        groups[c['group']] = groups.get(c['group'], 0) + 1
    return dict(sorted(groups.items(), key=lambda kv: (kv[0] == UNCLASSIFIED, -kv[1], kv[0])))


def notion_shadow(market, day, ours, fetch=None):
    """노션 기록(history.json)과 같은 날 비교. 읽을 열쇠가 없거나 실패하면 None(비교는 선택)."""
    token = os.environ.get('RADAR_READ_TOKEN')
    if not token and fetch is None:
        return None
    try:
        if fetch is None:
            url = ('https://api.github.com/repos/dhandori/global-high-radar/contents/'
                   'claude-automations/state/notion-52w/history.json?ref=main')
            payload = get_json(url, headers={'Authorization': f'Bearer {token}', 'Accept': 'application/vnd.github+json'})
            hist = json.loads(base64.b64decode(payload['content']).decode('utf-8'))
        else:
            hist = fetch()
        entry = (hist.get(LABEL[market]) or {}).get(day)
    except Exception as exc:  # noqa: BLE001 - 비교는 결과를 막지 않는다
        return {'error': type(exc).__name__}
    if not entry:
        return {'notion': None, 'note': '노션 기록에 그날 자료가 아직 없음'}
    theirs = {str(r.get('코드')).upper() for r in entry.get('rows') or []}
    mine = {r['code'].upper() for r in ours['highs']}
    return {'notion': len(theirs), 'ours': len(mine), 'both': len(theirs & mine),
            'onlyOurs': sorted(mine - theirs)[:40], 'onlyNotion': sorted(theirs - mine)[:40],
            'notionLows': entry.get('lows'), 'notionSource': entry.get('source')}


def run(market, day=None, out=OUT, fetch=get_json, now=None, classifier=None):
    day = day or target_day(market, now, fetch)
    universe = universe_kr(fetch) if market == 'KR' else universe_us(fetch)
    # 대상이 비었거나 지난 결과의 절반도 안 되면 목록·시총 자료가 잘못된 것이다. '신고가 0'으로 올리지 않고 실패로 끝낸다
    # (2026-12-14~17·12-24·12-28 미국이 대상 0종목인데 성공으로 올라갔다).
    before = stored_universe(market, out)
    if not universe or len(universe) < before * 0.5:
        raise RuntimeError(f'{market} 대상 종목이 비정상적으로 적습니다: {len(universe)} (지난 결과 {before})')
    result = scan(market, day, universe, fetch)
    if result['failed'] > len(universe) * 0.05:
        raise RuntimeError(f"{market} 가격 조회 실패가 너무 많습니다: {result['failed']}/{len(universe)}")
    # 그날 일봉이 없는 종목이 많으면 야후가 잠깐 마지막 봉을 빼고 준 것이다(2026-11-10 02:35 UTC 다시 확인 때
    # 1,857/1,879 종목이 11/9 봉 없음 → 신고가 70 → 1 로 덮어씀). 결과를 쓰지 않고 지난 결과를 둔다.
    if result['noBar'] > len(universe) * 0.10:
        raise RuntimeError(f"{market} {day} 일봉이 없는 종목이 너무 많습니다: {result['noBar']}/{len(universe)}")
    result['generatedAt'] = datetime.now(timezone.utc).isoformat()
    result['final'] = settled(market, day)
    result['basis'] = ('KOSPI·KOSDAQ 보통주 시총 1,000억 원 이상' if market == 'KR'
                       else 'NYSE·NASDAQ·AMEX 보통주 시총 20억 달러 이상') + ' · 장중 고가가 1년 최고가에 닿음'
    result['shadow'] = notion_shadow(market, result['asOf'], result)
    try:
        import wamo_taxonomy
        classifier = classifier or wamo_taxonomy.Classifier(wamo_taxonomy.load_baskets(None if fetch is get_json else fetch))
        result['byGroup'] = classify_rows(market, result['highs'], classifier)
        result['taxonomy'] = {'source': '공통 업종 분류(wamo_taxonomy: 큰 업종 21개 + WAMO 산업 분류표 세부 산업)',
                              'inBaskets': sum(1 for r in result['highs'] if r.get('baskets'))}
    except Exception as exc:  # noqa: BLE001 - 분류표를 못 받아도 신고가 결과는 낸다
        result['taxonomy'] = {'error': type(exc).__name__}
    try:
        doc = json.loads(Path(out).read_text(encoding='utf-8'))
    except (OSError, ValueError):
        doc = {}
    doc.setdefault('markets', {})[market] = result
    doc['schema'] = 1
    doc['updatedAt'] = result['generatedAt']
    tmp = Path(str(out) + '.tmp')
    tmp.write_text(json.dumps(doc, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    tmp.replace(out)
    return result


SETTLE_MIN = 90   # 마감 뒤 이만큼 지나면 야후 일봉(고가)이 굳는다. 그 전에 계산했으면 한 번 다시 계산한다.


def settled(market, day, now=None):
    """그날 마감 뒤 SETTLE_MIN 분이 지났는가."""
    local = local_now(market, now)
    close = local.replace(year=day.year, month=day.month, day=day.day, hour=15 if market == 'KR' else 16,
                          minute=30 if market == 'KR' else 0, second=0, microsecond=0)
    return local >= close + timedelta(minutes=SETTLE_MIN)


def needs_recheck(market, day, out=OUT, now=None):
    """이미 계산한 날인데 마감 직후 계산이라 아직 다시 확인하지 않았고, 지금은 굳은 뒤인가.
    (2026-11-05 미국: 16:15 계산에서 HCI·ELF 고가가 덜 반영돼 노션보다 빠졌다.)"""
    try:
        cur = json.loads(Path(out).read_text(encoding='utf-8'))['markets'][market]
    except (OSError, ValueError, KeyError, TypeError):
        return False
    return cur.get('asOf') == day.isoformat() and cur.get('final') is False and settled(market, day, now)


def stored_day(market, out=OUT):
    """저장된 결과의 기준일. 없으면 None."""
    try:
        return date.fromisoformat(json.loads(Path(out).read_text(encoding='utf-8'))['markets'][market]['asOf'])
    except (OSError, ValueError, KeyError, TypeError):
        return None


def stored_universe(market, out=OUT):
    """저장된 결과의 대상 종목 수. 없으면 0."""
    try:
        return int(json.loads(Path(out).read_text(encoding='utf-8'))['markets'][market]['universe'])
    except (OSError, ValueError, KeyError, TypeError):
        return 0


def already_done(market, day, out=OUT):
    try:
        cur = json.loads(Path(out).read_text(encoding='utf-8'))['markets'][market]
        # 대상이 0종목인 결과는 계산한 것으로 치지 않고 다시 계산한다.
        return cur.get('asOf') == day.isoformat() and cur.get('universe') != 0
    except (OSError, ValueError, KeyError, TypeError):
        return False


def refresh_shadow(market, day, out=OUT, fetch=None):
    """이미 계산한 날의 노션 비교 칸이 비어 있으면 채운다. 채웠으면 True."""
    try:
        doc = json.loads(Path(out).read_text(encoding='utf-8'))
        cur = doc['markets'][market]
    except (OSError, ValueError, KeyError, TypeError):
        return False
    if (cur.get('shadow') or {}).get('notion') is not None:
        return False
    shadow = notion_shadow(market, day.isoformat(), cur, fetch)
    if not shadow or shadow.get('notion') is None:
        return False
    cur['shadow'] = shadow
    Path(out).write_text(json.dumps(doc, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    return True


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--market', choices=['KR', 'US', 'auto'], default='auto')
    ap.add_argument('--day')
    ap.add_argument('--out', default=str(OUT))
    ap.add_argument('--force', action='store_true', help='이미 계산한 날도 다시 계산')
    a = ap.parse_args(argv)
    hour = datetime.now(KST).hour
    markets = [a.market] if a.market != 'auto' else (['KR'] if 15 <= hour < 24 else ['US'])
    for market in markets:
        if not a.day:
            wait_until_ready(market)
        day = date.fromisoformat(a.day) if a.day else target_day(market)
        stored = stored_day(market, a.out)
        if not a.day and stored and stored > day:
            # 야후가 마지막 일봉을 빼고 주면 기준일이 하루 전으로 잡힌다. 새 결과를 옛 날짜로 덮어쓰지 않는다
            # (2026-12-23 09:12 KST 미국 12/22 결과가 12/21 로 덮였다). 일부러 되돌릴 때는 --day 를 쓴다.
            print(f'{market} 기준일이 {day}로 잡혔지만 저장된 {stored} 결과가 더 새것이라 그대로 씀', flush=True)
            day = stored
        if not a.force and already_done(market, day, a.out) and not needs_recheck(market, day, a.out):
            # 노션 기록(한국 16:05·미국 08:05 KST)이 우리보다 늦게 끝나므로, 비교 칸만 나중에 채운다.
            if refresh_shadow(market, day, a.out):
                print(f'{market} {day}: 이미 계산함 · 노션 비교만 채움', flush=True)
            else:
                print(f'{market} {day}: 이미 계산함 · 건너뜀', flush=True)
            continue
        recheck = not a.force and already_done(market, day, a.out)
        try:
            r = run(market, day, a.out)
        except RuntimeError as exc:
            if not recheck:
                raise
            # 다시 확인이 실패하면 처음 계산을 그대로 둔다(덮어쓰지 않음). 노션 비교 칸은 그래도 채운다
            # (미국은 마감 직후 계산이라 08:30 KST 회차가 늘 다시 확인으로 빠지는데, 야후 일봉 누락으로 실패하면
            #  비교 칸까지 건너뛰어 11/13~11/19 내내 '노션 기록에 그날 자료가 아직 없음'으로 남았다. 2026-11-20).
            filled = refresh_shadow(market, day, a.out)
            print(f'{market} {day}: 다시 확인 실패 · 처음 계산 유지 ({exc})'
                  + (' · 노션 비교만 채움' if filled else ''), flush=True)
            continue
        sh = r.get('shadow') or {}
        print(f"{market} {r['asOf']}: 신고가 {r['highCount']} · 신저가 {r['lowCount']} · 대상 {r['universe']} · "
              f"조회 실패 {r['failed']} · 노션 {sh.get('notion')} (겹침 {sh.get('both')})", flush=True)
    return 0


if __name__ == '__main__':
    sys.exit(main())
