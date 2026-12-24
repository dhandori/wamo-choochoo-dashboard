"""최근 일봉에서 빠진 거래일을 찾고, 전에 저장해 둔 일봉으로 채운다.

2026-12-23 미국 마감 뒤 야후가 12월 22일 일봉을 빈 값으로 보냈다. 빈 줄을 그냥 버렸더니 23일 종가가
21일 종가와 비교돼, 4.36% 오른 엔비디아가 -0.45%로 게시됐다. 마지막 날짜만 보던 검사는 이 빈칸을 놓쳤다.
"""
from statistics import median

WINDOW = 5            # 마지막 거래일을 포함해 살펴볼 거래일 수
SAME_SCALE = 0.002    # 저장 값은 소수 둘째 자리까지라 이만큼은 같은 값으로 본다
MAX_SCALE = 0.2       # 배당 보정보다 큰 차이는 액면분할 등이라 이어 붙이지 않는다
FIELDS = ('close', 'high', 'low', 'volume')


class SessionGap(ValueError):
    """최근 거래일 일봉이 비어 있다."""
    def __init__(self, missing):
        super().__init__('최근 거래일 일봉 누락: ' + ', '.join(missing))
        self.missing = tuple(missing)


def recent_missing(rows, sessions, window=WINDOW):
    """sessions(오름차순) 가운데 최근 window 거래일에서 rows에 없는 날. 상장 전 날짜는 세지 않는다."""
    if not rows:
        return []
    have = {r['date'] for r in rows}
    first = min(have)
    return [d for d in list(sessions)[-window:] if d > first and d not in have]


def market_missing(rows, market, asof, window=WINDOW):
    """거래소 달력 기준으로 빠진 최근 거래일."""
    from datetime import date, timedelta
    from wamo_ftd import market_sessions
    start = (date.fromisoformat(asof) - timedelta(days=30)).isoformat()
    return recent_missing(rows, market_sessions(market, start, asof), window)


def _valid(row):
    return bool(row) and all(isinstance(row.get(k), (int, float)) and row[k] == row[k] for k in FIELDS) and row['close'] > 0


def fill_from_saved(rows, saved, missing):
    """빠진 날을 저장된 일봉으로 채운다. (새 목록, 채운 날짜들).

    수정주가 기준이 달라졌을 수 있으니, 빠진 날 바로 앞의 같은 날짜 종가로 비율을 맞춘다.
    비율이 날마다 다르거나 너무 크면 채우지 않는다.
    """
    old = {r.get('date'): r for r in saved or [] if isinstance(r, dict)}
    new = {r['date']: r for r in rows}
    filled = []
    for day in missing:
        source = old.get(day)
        common = [d for d in sorted(new) if d < day and _valid(old.get(d)) and _valid(new[d])][-5:]
        if not _valid(source) or len(common) < 3:
            continue
        ratios = [new[d]['close'] / old[d]['close'] for d in common]
        scale = median(ratios)
        if abs(scale - 1) > MAX_SCALE or any(abs(r / scale - 1) > SAME_SCALE for r in ratios):
            continue
        if abs(scale - 1) <= SAME_SCALE:
            scale = 1.0
        bar = dict(source)
        for key in ('open', 'close', 'high', 'low'):
            if isinstance(bar.get(key), (int, float)):
                bar[key] = bar[key] * scale
        new[day] = bar
        filled.append(day)
    return [new[d] for d in sorted(new)], filled


def traded_days(universe):
    """화면 종목의 절반 이상이 실제로 거래된 날(오름차순). 태풍·국장 휴장처럼 달력에 없는 휴장은 저절로 빠진다."""
    counts = {}
    for stock in universe:
        for row in stock['rows'][-30:]:
            if (row.get('volume') or 0) > 0:
                counts[row['date']] = counts.get(row['date'], 0) + 1
    return [d for d in sorted(counts) if counts[d] >= len(universe) * 0.5]


def complete_index(rows, saved, universe, asof, name=''):
    """지수 일봉의 빠진 날을 저장 이력으로 채운다. 채우지 못하면 None(다른 원천이나 이전 판정을 쓴다)."""
    if not rows:
        return rows
    sessions = [d for d in traded_days(universe) if d <= asof]
    missing = recent_missing(rows, sessions)
    if not missing:
        return rows
    rows, filled = fill_from_saved(rows, saved, missing)
    left = [d for d in missing if d not in filled]
    print(f'{name} 지수 일봉 누락 {missing} · 저장 이력으로 채움 {filled}', flush=True)
    return None if left else rows


def gapped_share(stocks, market, asof):
    """최근 거래일이 빠진 종목의 비율(기준일이 asof인 종목만)."""
    from datetime import date, timedelta
    from wamo_ftd import market_sessions
    start = (date.fromisoformat(asof) - timedelta(days=30)).isoformat()
    sessions = market_sessions(market, start, asof)
    current = [s.get('history') or [] for s in stocks]
    current = [h for h in current if h and h[-1].get('date') == asof]
    if not current:
        return 0.0
    return sum(bool(recent_missing(h, sessions)) for h in current) / len(current)
