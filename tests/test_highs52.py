"""wamo_highs52: 52주 신고가 공통 계산의 시험. 네트워크 대신 가짜 응답(fetch)을 쓴다.

노션 기록과 같은 기준인지(대상 종목 범위·신고가 판정)와, 실제로 틀렸던 사례(ETF 섞임, 거래정지 종목이 같은 가격으로
계속 찍혀 신고가로 잡힘, 'BRK/B' 표기)를 지킨다.
"""
import json
import tempfile
import unittest
import urllib.parse
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import wamo_highs52 as h

DAY = date(2026, 10, 30)


def bars(days=260, base=100.0, last_high=None, last_vol=1000, flat=False):
    """DAY 로 끝나는 평일 일봉. last_high 를 주면 마지막 날 고가를 그 값으로 둔다."""
    out, d, k = [], DAY, 0
    while len(out) < days:
        if d.weekday() < 5:
            p = base if flat else base + (k % 7) - 3
            out.append((d, p + 1, p - 1, p, 1000))
            k += 1
        d -= timedelta(days=1)
    out.reverse()
    if last_high is not None:
        d0, _, lo, c, _ = out[-1]
        out[-1] = (d0, last_high, last_high - 2, last_high - 0.5, last_vol)
    elif last_vol != 1000:
        d0, hi, lo, c, _ = out[-1]
        out[-1] = (d0, hi, lo, c, last_vol)
    return out


def chart(rows):
    ts = [int(datetime(d.year, d.month, d.day, 6, tzinfo=timezone.utc).timestamp()) for d, *_ in rows]
    return {'chart': {'result': [{'timestamp': ts, 'meta': {'gmtoffset': 0}, 'indicators': {'quote': [{
        'high': [r[1] for r in rows], 'low': [r[2] for r in rows], 'close': [r[3] for r in rows],
        'volume': [r[4] for r in rows]}]}}]}}


NASDAQ_FILE = """Symbol|Security Name|Market Category|Test Issue|Financial Status|Round Lot Size|ETF|NextShares
GOOGL|Alphabet Inc. - Class A Common Stock|Q|N|N|100|N|N
GOOG|Alphabet Inc. - Class C Capital Stock|Q|N|N|100|N|N
QQQ|Invesco QQQ Trust, Series 1|G|N|N|100|Y|N
ZTEST|Test Stock|Q|Y|N|100|N|N
SPAX|Some Acquisition Corp - Class A|S|N|N|100|N|N
ABCW|ABC Corp - Warrant|S|N|N|100|N|N
TINY|Tiny Co - Common Stock|S|N|N|100|N|N
File Creation Time: 1110202618:01|||||||"""
OTHER_FILE = """ACT Symbol|Security Name|Exchange|CQS Symbol|ETF|Round Lot Size|Test Issue|NASDAQ Symbol
BRK.B|Berkshire Hathaway Inc. Class B|N|BRK.B|N|100|N|BRK.B
BRK.A|Berkshire Hathaway Inc. Class A|N|BRK.A|N|1|N|BRK.A
BF.A|Brown Forman Inc Class A Common Stock|N|BF.A|N|100|N|BF.A
BF.B|Brown Forman Inc Class B Common Stock|N|BF.B|N|100|N|BF.B
EXR|Extra Space Storage Inc Common Stock|N|EXR|N|100|N|EXR
ABR$D|Arbor Realty Preferred D|N|ABR-D|N|100|N|ABR-D
SPY|SPDR S&P 500 ETF Trust|P|SPY|Y|100|N|SPY
ARCA|Some Arca Stock|P|ARCA|N|100|N|ARCA
File Creation Time: 1110202618:01|||||||"""
CAPS = {'GOOGL': 3e12, 'GOOG': 3e12, 'BRK-B': 1e12, 'BF-B': 1.4e10, 'EXR': 3e10, 'TINY': 1e9}


def fake_text(url):
    body = NASDAQ_FILE if 'nasdaqlisted' in url else OTHER_FILE
    return body + ''.join(f'\nF{i}|Filler {i} Common Stock|N|F{i}|N|100|N|F{i}' if 'other' in url else '' for i in range(3000))


def fake_cap(url, **k):
    sym = url.split('/timeseries/')[1].split('?')[0]
    # 채움 종목(F0~)은 기준(20억 달러)보다 작은 시총을 준다. 시총이 아예 비면 '시총이 거의 비어 있음'으로 멈춘다.
    cap = CAPS.get(sym) or (5e8 if sym.startswith('F') else None)
    return {'timeseries': {'result': [{'trailingMarketCap': [
        {'asOfDate': '2026-11-09', 'reportedValue': {'raw': cap}}] if cap else []}]}}


def fake_shares_only(url, **k):
    """2026-12-16 부터의 야후처럼 시총은 비고 발행주식수만 주는 응답 + spark 종가."""
    if '/spark?' in url:
        syms = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)['symbols'][0].split(',')
        return {s: {'timestamp': [1797431400, 1797517800], 'close': [9.0, 10.0]} for s in syms}
    sym = url.split('/timeseries/')[1].split('?')[0]
    shares = {'GOOGL': 3e11, 'GOOG': 3e11, 'BRK-B': 1e11, 'BF-B': 1.4e9, 'EXR': 3e9, 'TINY': 1e8}.get(sym)
    shares = shares or (5e7 if sym.startswith('F') else None)
    return {'timeseries': {'result': [{'trailingMarketCap': []}, {'quarterlyOrdinarySharesNumber': [
        {'asOfDate': '2026-09-30', 'reportedValue': {'raw': shares}}] if shares else []}]}}


class UsUniverseTests(unittest.TestCase):
    def test_symbol_files_keep_common_stocks_and_share_classes(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            got = h.universe_us(fetch=fake_cap, text=fake_text, cache=Path(d) / 'u.json')
        self.assertEqual(sorted(x['code'] for x in got), ['BF.A', 'BF.B', 'BRK.B', 'EXR', 'GOOG', 'GOOGL'])
        self.assertEqual(next(x for x in got if x['code'] == 'BRK.B')['yahoo'], 'BRK-B')
        # 시총이 비어 있는 종류(BF.A)는 같은 회사 다른 종류의 시총으로 본다(노션은 종류마다 센다)
        self.assertEqual(next(x for x in got if x['code'] == 'BF.A')['cap'], 1.4e10)
        self.assertEqual(next(x for x in got if x['code'] == 'EXR')['capDate'], '2026-11-09')

    def test_blocked_list_falls_back_to_saved_copy_and_caps_are_reused(self):
        import tempfile, urllib.error
        from datetime import date
        with tempfile.TemporaryDirectory() as d:
            cache = Path(d) / 'u.json'
            first = h.universe_us(fetch=fake_cap, text=fake_text, cache=cache, today=date(2026, 11, 11))
            calls = []

            def counting(url, **k):
                calls.append(url)
                return fake_cap(url)

            def blocked(url):
                raise urllib.error.HTTPError(url, 403, 'Forbidden', None, None)
            again = h.universe_us(fetch=counting, text=blocked, cache=cache, today=date(2026, 11, 12))
            self.assertEqual(again, first)
            # 다음 날에는 기준 근처(10~40억 달러) 종목만 다시 받는다: TINY(10억)
            self.assertEqual([u.split('/timeseries/')[1].split('?')[0] for u in calls], ['TINY'])
            cache.unlink()
            with self.assertRaises(urllib.error.HTTPError):
                h.universe_us(fetch=fake_cap, text=blocked, cache=cache)

    def test_empty_yahoo_cap_falls_back_to_shares_times_close(self):
        # 2026-12-16·17: 야후 시총이 비어 모든 종목이 시총 0 → 미국 대상 0종목, 신고가 0건이 올라갔다
        with tempfile.TemporaryDirectory() as d:
            got = h.universe_us(fetch=fake_shares_only, text=fake_text, cache=Path(d) / 'u.json')
        self.assertEqual(sorted(x['code'] for x in got), ['BF.A', 'BF.B', 'BRK.B', 'EXR', 'GOOG', 'GOOGL'])
        exr = next(x for x in got if x['code'] == 'EXR')
        self.assertEqual(exr['cap'], 3e10)                       # 30억 주 × 10달러
        self.assertEqual(exr['capDate'], '2026-12-17')           # 마지막 종가의 날짜 → scan 이 그날 종가로 환산

    def test_empty_caps_stop_instead_of_saving_zeros(self):
        def empty(url, **k):
            if '/spark?' in url:
                return {}
            return {'timeseries': {'result': [{'meta': {}}]}}
        with tempfile.TemporaryDirectory() as d:
            cache = Path(d) / 'u.json'
            with self.assertRaises(RuntimeError):
                h.universe_us(fetch=empty, text=fake_text, cache=cache)
            self.assertFalse(cache.exists())

    def test_old_cache_with_zeroed_caps_is_discarded(self):
        with tempfile.TemporaryDirectory() as d:
            cache = Path(d) / 'u.json'
            syms = [l.split('|')[:2] for l in fake_text('nasdaqlisted').splitlines()[1:]]
            cache.write_text(json.dumps({'savedAt': datetime.now(timezone.utc).isoformat(), 'symbols': syms,
                                         'caps': {s: [0, None, date.today().isoformat()] for s, _ in syms}}))
            got = h.universe_us(fetch=fake_cap, text=fake_text, cache=cache)
            self.assertIn('GOOGL', [x['code'] for x in got])
            self.assertEqual(json.loads(cache.read_text())['version'], h.US_CACHE_VERSION)

    def test_bot_page_instead_of_the_symbol_file_is_retried_then_refused(self):
        """차단 HTML 이 200 으로 오면 한 거래소가 통째로 빠진 채 계산됐다(2026-12-28)."""
        page, asked = '<html>\n<script src="/_Incapsula_Resource"></script></html>', []

        def once(url):
            asked.append(url)
            return page if len(asked) == 1 else fake_text(url)
        orig, h.time.sleep = h.time.sleep, lambda s: None
        try:
            self.assertEqual(h.us_symbols(once), h.us_symbols(fake_text))
            with self.assertRaises(RuntimeError):
                h.us_symbols(lambda url: page if 'other' in url else fake_text(url))
        finally:
            h.time.sleep = orig

    def test_blank_answers_keep_the_saved_caps(self):
        """빈 응답이 멀쩡한 시총 사본을 0으로 덮어 미국 대상이 0종목이 됐다(2026-12-24)."""
        def some_blank(url, **k):
            if '/spark?' in url or '/timeseries/EXR?' in url:
                return {}
            return fake_cap(url)
        with tempfile.TemporaryDirectory() as d:
            cache = Path(d) / 'u.json'
            first = h.universe_us(fetch=fake_cap, text=fake_text, cache=cache, today=date(2026, 11, 11))
            again = h.universe_us(fetch=some_blank, text=fake_text, cache=cache, today=date(2026, 11, 20))
        self.assertIn('EXR', [x['code'] for x in again])
        self.assertEqual(again, first)

    def test_empty_or_halved_universe_is_an_error_and_an_empty_result_is_redone(self):
        orig = h.universe_us
        item = {'code': 'A', 'yahoo': 'A', 'name': 'A', 'cap': 3e9}
        try:
            with tempfile.TemporaryDirectory() as d:
                out = Path(d) / 'h.json'
                for before, now in ((0, 0), (1381, 0), (1381, 600)):
                    text = json.dumps({'markets': {'US': {'asOf': DAY.isoformat(), 'universe': before}}})
                    out.write_text(text, encoding='utf-8')
                    h.universe_us = lambda fetch=None: [item] * now
                    with self.assertRaisesRegex(RuntimeError, '비정상적으로 적습니다'):
                        h.run('US', DAY, out, fetch=lambda *a, **k: {})
                    self.assertEqual(out.read_text(encoding='utf-8'), text)
                    self.assertEqual(h.already_done('US', DAY, out), before != 0)
        finally:
            h.universe_us = orig


class DayCapTests(unittest.TestCase):
    def test_cap_is_rescaled_to_the_day_close(self):
        # 목록 가격 10 → 그날 종가 11: 시총 19억 → 20.9억, 기준(20억)을 넘는다(11/6 ARHS 같은 경계 종목)
        item = {'cap': 1.9e9, 'last': 10.0, 'minCap': 2e9}
        self.assertGreaterEqual(h.day_cap(item, 11.0), 2e9)
        self.assertLess(h.day_cap(item, 10.0), 2e9)
        self.assertEqual(h.day_cap({'cap': 5}, 9.0), 5)   # 목록 가격이 없으면 그대로(한국)


class JudgeTests(unittest.TestCase):
    def test_touching_the_one_year_high_counts(self):
        rows = bars(last_high=104.0 * 0.99995)   # 1년 최고가 104 의 0.9999 배 이상이면 신고가(노션 기록과 같은 허용치)
        hi, lo, close, chg = h.judge({d: (a, b, c) for d, a, b, c, _ in rows}, DAY)
        self.assertTrue(hi)
        self.assertFalse(lo)

    def test_below_the_high_does_not_count(self):
        rows = bars(last_high=103.5)
        self.assertFalse(h.judge({d: (a, b, c) for d, a, b, c, _ in rows}, DAY)[0])

    def test_short_history_or_missing_day_is_not_judged(self):
        self.assertIsNone(h.judge({d: (a, b, c) for d, a, b, c, _ in bars(days=4)}, DAY))
        # 새로 상장한 종목은 5거래일 이상이면 있는 기간의 최고가로 본다(노션·트레이딩뷰와 같음)
        self.assertIsNotNone(h.judge({d: (a, b, c) for d, a, b, c, _ in bars(days=12)}, DAY))
        self.assertIsNone(h.judge({d: (a, b, c) for d, a, b, c, _ in bars()[:-1]}, DAY))

    def test_halted_day_is_dropped(self):
        """거래정지 종목은 같은 가격이 계속 찍힌다. 거래량 0인 날은 봉으로 보지 않는다(2026-10-30 삼부토건)."""
        rows = bars(flat=True, last_vol=0)
        got = h.yahoo_bars('001470.KS', DAY, fetch=lambda url, **k: chart(rows))
        self.assertNotIn(DAY, got)
        self.assertIsNone(h.judge(got, DAY))


class UniverseTests(unittest.TestCase):
    def naver(self, pages):
        def fetch(url, **kw):
            n = int(url.split('page=')[1].split('&')[0])
            market = 'KOSPI' if '/KOSPI?' in url else 'KOSDAQ'
            return {'stocks': pages.get((market, n), [])}
        return fetch

    def stock(self, code, name, cap, kind='stock', stop='TRADING'):
        return {'itemCode': code, 'stockName': name, 'marketValueRaw': str(int(cap)), 'stockEndType': kind,
                'tradeStopType': {'name': stop}}

    def test_korea_keeps_common_stocks_above_the_cap_only(self):
        page = [self.stock('005930', '삼성전자', 9e14), self.stock('069500', 'KODEX 200', 2e13, kind='etf'),
                self.stock('005935', '삼성전자우', 5e13), self.stock('001470', '삼부토건', 2e11, stop='SUSPENDED'),
                self.stock('123450', '한화플러스스팩', 2e11), self.stock('000660', 'SK하이닉스', 5e14),
                self.stock('999990', '작은회사', 5e10)]
        got = h.universe_kr(fetch=self.naver({('KOSPI', 1): page}))
        self.assertEqual([x['code'] for x in got], ['005930', '000660'])
        self.assertEqual(got[0]['yahoo'], '005930.KS')

    def test_early_result_is_rechecked_once_after_close_settles(self):
        import tempfile, json as J
        from datetime import date, datetime, timezone
        day = date(2026, 11, 5)
        with tempfile.TemporaryDirectory() as tmp:
            out = f'{tmp}/h.json'
            open(out, 'w').write(J.dumps({'markets': {'US': {'asOf': '2026-11-05', 'final': False}}}))
            early = datetime(2026, 11, 5, 21, 30, tzinfo=timezone.utc)     # 뉴욕 16:30
            late = datetime(2026, 11, 5, 23, 30, tzinfo=timezone.utc)      # 뉴욕 18:30
            self.assertFalse(h.needs_recheck('US', day, out, early))
            self.assertTrue(h.needs_recheck('US', day, out, late))
            open(out, 'w').write(J.dumps({'markets': {'US': {'asOf': '2026-11-05', 'final': True}}}))
            self.assertFalse(h.needs_recheck('US', day, out, late))
            open(out, 'w').write(J.dumps({'markets': {'US': {'asOf': '2026-11-05'}}}))   # 옛 결과(칸 없음)는 다시 안 함
            self.assertFalse(h.needs_recheck('US', day, out, late))


class GuardTests(unittest.TestCase):
    def test_missing_day_bars_do_not_overwrite(self):
        import tempfile, json as J
        from datetime import date
        day = date(2026, 11, 9)
        uni = [{'code': f'S{i}', 'yahoo': f'S{i}', 'name': f'S{i}', 'cap': 3e9} for i in range(20)]
        orig_u, orig_s = h.universe_us, h.scan
        try:
            h.universe_us = lambda fetch=None: uni
            h.scan = lambda m, d, u, fetch=None: {'asOf': d.isoformat(), 'universe': len(u), 'failed': 0, 'noBar': 19,
                                                  'highs': [], 'highCount': 0, 'lowCount': 0}
            with tempfile.TemporaryDirectory() as tmp:
                with self.assertRaises(RuntimeError):
                    h.run('US', day, f'{tmp}/h.json', fetch=lambda *a, **k: {})
        finally:
            h.universe_us, h.scan = orig_u, orig_s


class TimingTests(unittest.TestCase):
    """마감 뒤 최대한 빨리 돌되, 종가가 자리 잡기 전에는 그날을 쓰지 않는다."""

    def kst(self, hh, mm):
        return datetime(2026, 11, 2, hh, mm, tzinfo=h.KST)   # 월요일

    def test_korea_waits_from_close_until_ready(self):
        slept = []
        self.assertEqual(h.wait_until_ready('KR', self.kst(15, 45), sleep=slept.append), 7 * 60)
        self.assertEqual(slept, [7 * 60])

    def test_no_wait_before_close_or_after_ready(self):
        for t in (self.kst(15, 10), self.kst(15, 52), self.kst(18, 0)):
            self.assertEqual(h.wait_until_ready('KR', t, sleep=lambda s: self.fail('slept')), 0)

    def test_us_waits_in_new_york_time(self):
        ny = datetime(2026, 11, 2, 21, 4, tzinfo=timezone.utc)   # 겨울 뉴욕 16:04
        self.assertEqual(h.wait_until_ready('US', ny, sleep=lambda s: None), 4 * 60)

    def test_before_ready_the_previous_session_is_the_target(self):
        rows = bars()   # DAY(금 10/30)로 끝나는 지수 일봉
        fetch = lambda url, **k: chart(rows)
        friday_1550 = datetime(2026, 10, 30, 15, 50, tzinfo=h.KST)
        friday_1553 = datetime(2026, 10, 30, 15, 53, tzinfo=h.KST)
        self.assertEqual(h.target_day('KR', friday_1553, fetch), DAY)
        self.assertLess(h.target_day('KR', friday_1550, fetch), DAY)

    def test_index_missing_its_last_bar_does_not_move_the_day_back(self):
        """2026-12-23 09:12 KST: 야후가 지수의 마지막 일봉만 빼고 줘 기준일이 하루 전으로 잡혔다."""
        rows = bars()
        fetch = lambda url, **k: chart(rows[:-1] if 'GSPC' in url else rows)
        self.assertEqual(h.target_day('US', datetime(2026, 10, 30, 23, 30, tzinfo=timezone.utc), fetch), DAY)

    def test_blank_close_on_the_last_bar_uses_the_regular_session_price(self):
        """2026-12-23 10:00 KST: 야후가 1,381종목 중 1,379종목의 마지막 일봉 종가만 비워 줬다."""
        doc = chart(bars())
        r = doc['chart']['result'][0]
        r['indicators']['quote'][0]['close'][-1] = None
        r['meta'] = {**(r.get('meta') or {}), 'regularMarketTime': r['timestamp'][-1], 'regularMarketPrice': 123.5}
        self.assertEqual(h.yahoo_bars('AAPL', DAY, lambda url, **k: doc)[DAY][2], 123.5)
        r['meta']['regularMarketTime'] += 86400 * 3      # 다른 날 가격으로는 채우지 않는다
        self.assertNotIn(DAY, h.yahoo_bars('AAPL', DAY, lambda url, **k: doc))

    def test_an_older_target_never_overwrites_a_newer_result(self):
        orig = h.target_day, h.run, h.wait_until_ready, h.refresh_shadow
        ran = []
        try:
            h.target_day = lambda market: date(2026, 12, 21)
            h.run = lambda market, day, out: ran.append(day) or {'asOf': str(day), 'highCount': 0, 'lowCount': 0,
                                                                'universe': 0, 'failed': 0}
            h.wait_until_ready = lambda market: 0
            h.refresh_shadow = lambda *a: False
            with tempfile.TemporaryDirectory() as tmp:
                out = Path(tmp) / 'h.json'
                text = json.dumps({'markets': {'US': {'asOf': '2026-12-22', 'final': True}}})
                out.write_text(text, encoding='utf-8')
                h.main(['--market', 'US', '--out', str(out)])
                self.assertEqual(ran, [])
                self.assertEqual(out.read_text(encoding='utf-8'), text)
                h.main(['--market', 'US', '--day', '2026-12-21', '--force', '--out', str(out)])   # 일부러 지정하면 계산
                self.assertEqual(ran, [date(2026, 12, 21)])
        finally:
            h.target_day, h.run, h.wait_until_ready, h.refresh_shadow = orig


class TaxonomyTests(unittest.TestCase):
    """업종은 공통 분류 하나(wamo_taxonomy)로 붙인다. 큰 업종은 노션 선택지 21개, 세부 산업은 WAMO 분류표가 먼저.
    한 종목이 여러 바구니에 들어가면(ESS 겹침 소속 등) 모두 남긴다. '배터리 셀'은 늘 그 이름으로 나온다."""

    BASKETS = {'markets': {'KR': {'items': [
        {'group': '2차전지', 'name': '배터리 셀', 'members': [{'code': '373220'}, {'code': '006400'}]},
        {'group': '2차전지', 'name': 'ESS 밸류체인(전기차→ESS 전환)', 'members': [{'code': '373220'}, {'code': '020150'}]},
        {'group': '전자·IT하드웨어', 'name': '동박·기판 소재', 'members': [{'code': '020150'}]}]},
        'US': {'items': [{'group': '전력·에너지', 'name': '발전설비·전력망 장비', 'members': [{'code': 'ZZZ'}]}]}}}

    def classifier(self, cache=None):
        import wamo_taxonomy as t
        return t.Classifier(t.load_baskets(fetch=lambda url, **k: self.BASKETS), cache=cache or {}, lookup=None)

    def test_battery_cell_and_ess_overlap(self):
        c = self.classifier().classify('KR', '373220')
        self.assertEqual((c['group'], c['industry']), ('2차전지', '배터리 셀'))
        self.assertEqual(c['baskets'], ['배터리 셀', 'ESS 밸류체인(전기차→ESS 전환)'])

    def test_yahoo_industry_sets_the_big_group_and_basket_sets_the_detail(self):
        c = self.classifier({'US:NVDA': {'industry': 'Semiconductors'}}).classify('US', 'NVDA')
        self.assertEqual((c['group'], c['industry'], c['baskets']), ('반도체', '반도체', []))
        z = self.classifier().classify('US', 'ZZZ')   # 야후 업종이 없으면 WAMO 대분류를 21개로 옮겨 쓴다
        self.assertEqual((z['group'], z['industry']), ('전력·에너지 설비', '발전설비·전력망 장비'))
        self.assertEqual(self.classifier().classify('US', 'NOPE')['group'], '기타')

    def test_rows_get_groups_and_counts(self):
        rows = [{'code': '373220'}, {'code': '006400'}, {'code': '999999'}]
        self.assertEqual(h.classify_rows('KR', rows, self.classifier()), {'2차전지': 2, h.UNCLASSIFIED: 1})
        self.assertEqual(rows[0]['detail'], '배터리 셀')

    def test_every_big_group_is_a_notion_option(self):
        import wamo_taxonomy as t
        groups = {g for _, g in t.Y.values()} | {g for _, g in t.THEME.values()} | set(t.WAMO_GROUP.values())
        self.assertLessEqual(groups, set(t.BIG))


class RunTests(unittest.TestCase):
    def test_result_keeps_the_other_market_and_compares_with_notion(self):
        good = chart(bars(last_high=110.0))
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / 'h.json'
            out.write_text(json.dumps({'markets': {'KR': {'asOf': '2026-10-30', 'highCount': 3}}}), encoding='utf-8')
            universe = [{'code': 'AAA', 'yahoo': 'AAA', 'name': 'A', 'cap': 5e9}]
            orig = h.universe_us
            h.universe_us = lambda fetch=None: universe
            try:
                import wamo_taxonomy as t
                quiet = t.Classifier({}, cache={}, lookup=None)   # 시험은 네트워크로 업종을 묻지 않는다
                r = h.run('US', DAY, out, fetch=lambda url, **k: good, classifier=quiet)
            finally:
                h.universe_us = orig
            doc = json.loads(out.read_text(encoding='utf-8'))
            self.assertEqual(doc['markets']['KR']['highCount'], 3)   # 다른 시장 결과는 그대로
            self.assertEqual(doc['markets']['US']['highCount'], 1)
            self.assertEqual(r['highs'][0]['code'], 'AAA')
            self.assertTrue(h.already_done('US', DAY, out))
        sh = h.notion_shadow('US', '2026-10-30', r, fetch=lambda: {'미국': {'2026-10-30': {'rows': [{'코드': 'AAA'}, {'코드': 'BBB'}]}}})
        self.assertEqual((sh['notion'], sh['ours'], sh['both'], sh['onlyNotion']), (2, 1, 1, ['BBB']))

    def test_notion_comparison_is_filled_in_later(self):
        """노션 기록은 우리보다 늦게 끝난다. 나중 실행이 비교 칸만 채운다."""
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / 'h.json'
            out.write_text(json.dumps({'markets': {'KR': {'asOf': '2026-10-30', 'highs': [{'code': '033780'}],
                                                          'shadow': {'notion': None}}}}), encoding='utf-8')
            notion = lambda: {'한국': {'2026-10-30': {'rows': [{'코드': '033780'}]}}}
            self.assertTrue(h.refresh_shadow('KR', DAY, out, fetch=notion))
            self.assertEqual(json.loads(out.read_text())['markets']['KR']['shadow']['both'], 1)
            self.assertFalse(h.refresh_shadow('KR', DAY, out, fetch=notion))   # 이미 채웠으면 그대로

    def test_failed_recheck_still_fills_notion_comparison(self):
        """다시 확인이 실패해도(처음 계산 유지) 노션 비교 칸은 채운다(2026-11-20 미국 칸이 늘 비던 문제)."""
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / 'h.json'
            out.write_text(json.dumps({'markets': {'US': {'asOf': DAY.isoformat(), 'final': False,
                                                          'highs': [], 'shadow': {'notion': None}}}}), encoding='utf-8')
            calls = []
            orig_run, orig_refresh = h.run, h.refresh_shadow

            def fail(*a, **k):
                raise RuntimeError('일봉이 없는 종목이 너무 많습니다')
            h.run = fail
            h.refresh_shadow = lambda market, day, out=None, fetch=None: calls.append((market, day)) or True
            try:
                self.assertEqual(h.main(['--market', 'US', '--day', DAY.isoformat(), '--out', str(out)]), 0)
            finally:
                h.run, h.refresh_shadow = orig_run, orig_refresh
            self.assertEqual(calls, [('US', DAY)])
            self.assertFalse(json.loads(out.read_text())['markets']['US']['final'])   # 처음 계산은 그대로

    def test_too_many_failures_stop_the_run(self):
        def fail(url, **k):
            raise RuntimeError('boom')
        orig = h.universe_us
        h.universe_us = lambda fetch=None: [{'code': f'S{i}', 'yahoo': f'S{i}', 'name': 'x', 'cap': 5e9} for i in range(10)]
        try:
            with tempfile.TemporaryDirectory() as tmp, self.assertRaises(RuntimeError):
                h.run('US', DAY, Path(tmp) / 'h.json', fetch=fail)
        finally:
            h.universe_us = orig


if __name__ == '__main__':
    unittest.main()
