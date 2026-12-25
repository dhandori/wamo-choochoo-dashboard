"""2026-12-23: 야후가 12월 22일 일봉을 비워 보내 이틀 치 등락률이 하루치로 게시됐다."""
import contextlib
import io
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import wamo_asia as asia
import wamo_price_sources as sources
import wamo_run as runner
import wamo_session_gaps as gaps
import wamo_sp500_movers as movers
import wamo_trend as trend
import wamo_update_business_dart as core
from wamo_ftd import market_sessions

ASOF, HOLE = '2026-12-23', '2026-12-22'
DAYS = market_sessions('US', '2026-06-01', ASOF)


def bars(last=(141.44, 134.93, 140.81), scale=1.0, skip=()):
    closes = [100.0] * (len(DAYS) - 3) + list(last)
    return [dict(date=d, close=c * scale, high=c * 1.01 * scale, low=c * 0.99 * scale, volume=1e6)
            for d, c in zip(DAYS, closes) if d not in skip]


def change(rows):
    return round((rows[-1]['close'] / rows[-2]['close'] - 1) * 100, 2)


class FillTests(unittest.TestCase):
    def test_hole_is_found_and_filled_from_saved_bars(self):
        rows = bars(skip=(HOLE,))
        self.assertEqual(change(rows), -0.45)          # 실제로 게시됐던 잘못된 값
        missing = gaps.market_missing(rows, 'US', ASOF)
        self.assertEqual(missing, [HOLE])
        rows, filled = gaps.fill_from_saved(rows, bars()[:-1], missing)
        self.assertEqual((filled, change(rows)), ([HOLE], 4.36))

    def test_dividend_rescale_is_followed_but_split_is_refused(self):
        rows, filled = gaps.fill_from_saved(bars(scale=0.99, skip=(HOLE,)), bars()[:-1], [HOLE])
        self.assertEqual((filled, change(rows)), ([HOLE], 4.36))
        self.assertEqual(gaps.fill_from_saved(bars(scale=0.5, skip=(HOLE,)), bars()[:-1], [HOLE])[1], [])

    def test_complete_history_holiday_and_new_listing_are_not_gaps(self):
        self.assertEqual(gaps.market_missing(bars(), 'US', ASOF), [])
        self.assertEqual(gaps.market_missing([r for r in bars() if r['date'] <= '2026-11-30'], 'US', '2026-11-30'), [])  # 추수감사절
        self.assertEqual(gaps.market_missing(bars()[-2:], 'US', ASOF), [])


class RouterTests(unittest.TestCase):
    def router(self, saved, nasdaq):
        r = sources.us_router(lambda t, years, expected_date: (bars(skip=(HOLE,)), 'yahoo'), saved)
        r.fetchers.update({'Nasdaq': nasdaq, 'NAVER Finance': lambda m, d: (_ for _ in ()).throw(RuntimeError('차단'))})
        return r

    def test_yahoo_hole_is_filled_from_published_history(self):
        result = self.router({'NVDA': bars()[:-1]}, lambda m, d: self.fail('불필요한 조회')).fetch({'ticker': 'NVDA'}, ASOF)
        self.assertEqual((result.source, change(result.rows)), ('Yahoo Finance', 4.36))

    def test_unfillable_hole_uses_next_source_and_never_goes_live(self):
        good = lambda m, d: sources.PriceHistory(bars(), 'Nasdaq', 'nasdaq')
        self.assertEqual(self.router({}, good).fetch({'ticker': 'NVDA'}, ASOF).source, 'Nasdaq')
        def down(m, d): raise RuntimeError('HTTP_403')
        with self.assertRaisesRegex(RuntimeError, '일봉 누락: ' + HOLE):
            self.router({}, down).fetch({'ticker': 'NVDA'}, ASOF)

    def test_same_hole_in_two_sources_is_an_unscheduled_closure(self):
        same = lambda m, d: sources.PriceHistory(bars(skip=(HOLE,)), 'Nasdaq', 'nasdaq')
        self.assertEqual(self.router({}, same).fetch({'ticker': 'NVDA'}, ASOF).source, 'Yahoo Finance')


class IndexTests(unittest.TestCase):
    universe = [{'rows': bars()} for _ in range(3)]

    def quiet(self, fn, *args):
        with contextlib.redirect_stdout(io.StringIO()):
            return fn(*args)

    def test_index_hole_is_filled_or_index_is_refused(self):
        rows = bars(skip=(HOLE,))
        self.assertEqual(change(self.quiet(gaps.complete_index, rows, bars()[:-1], self.universe, ASOF)), 4.36)
        self.assertIsNone(self.quiet(gaps.complete_index, rows, [], self.universe, ASOF))

    def test_day_without_trading_is_not_a_hole(self):
        closed = [{'rows': bars(skip=(HOLE,))} for _ in range(3)]
        self.assertEqual(len(gaps.complete_index(bars(skip=(HOLE,)), [], closed, ASOF)), len(DAYS) - 1)

    def test_strip_leaves_out_two_day_change(self):
        days = gaps.traded_days(self.universe)
        fetch = lambda s: bars(skip=(HOLE,)) if s == '^NDX' else bars()
        labels = [i['symbol'] for i in self.quiet(trend.index_strip, 'US', ASOF, {}, True, fetch, days)]
        self.assertNotIn('^NDX', labels)
        self.assertIn('^DJI', labels)


class KoreaTests(unittest.TestCase):
    KR = market_sessions('KR', '2026-06-01', ASOF)

    def rows(self, skip=(), volume=1e6):
        closes = [100.0] * (len(self.KR) - 3) + [141.44, 134.93, 140.81]
        return [dict(date=d, close=c, high=c, low=c, volume=volume if d == HOLE else 1e6)
                for d, c in zip(self.KR, closes) if d not in skip]

    def fetch(self, naver, saved=None):
        with patch.object(core, 'fetch_yahoo_history', return_value=(self.rows(skip=(HOLE,)), 'yahoo')), \
             patch.object(core, 'fetch_naver_history', side_effect=naver) as called:
            rows, source, _ = core.fetch_current_kr_history('005930.KS', '005930', ASOF, saved=saved)
        return change(rows), source, called.call_count

    def test_saved_bar_then_naver_bar_fills_the_hole(self):
        self.assertEqual(self.fetch(None, self.rows()[:-1]), (4.36, 'Yahoo Finance', 0))
        self.assertEqual(self.fetch(lambda *a, **k: self.rows()), (4.36, 'Yahoo Finance', 1))

    def test_halted_day_is_kept_as_is(self):
        self.assertEqual(self.fetch(lambda *a, **k: self.rows(volume=0))[:2], (-0.45, 'Yahoo Finance'))
        self.assertEqual(self.fetch(lambda *a, **k: self.rows(skip=(HOLE,)))[:2], (-0.45, 'Yahoo Finance'))

    def test_unverifiable_hole_never_goes_live(self):
        def down(*a, **k): raise RuntimeError('NETWORK')
        with self.assertRaises(RuntimeError):
            self.fetch(down)


class AsiaTests(unittest.TestCase):
    TW = market_sessions('TW', '2026-06-01', ASOF)

    def rows(self, skip=()):
        closes = [100.0] * (len(self.TW) - 3) + [141.44, 134.93, 140.81]
        return [dict(date=d, close=c, high=c, low=c, volume=1e6) for d, c in zip(self.TW, closes) if d not in skip]

    def chart(self, codes, skip=()):
        rows = [r if r['date'] not in skip else None for r in self.rows()[:-1]][-120:]
        price = [r and r['close'] for r in rows]
        return {'dates': self.TW[:-1], 'stocks': {c: {'s': 0, 'c': [p or 1 for p in price], 'h': price, 'l': price,
                                                      'v': [1000000 if r else 0 for r in rows]} for c in codes}}

    def repair(self, holes, chart, total=10):
        results = [({'code': str(i), 'ticker': f'{i}.TW'}, self.rows(skip=(HOLE,) if i < holes else ()), None) for i in range(total)]
        with contextlib.redirect_stdout(io.StringIO()):
            return asia.repair_gaps('TW', results, ASOF, chart)

    def test_market_wide_hole_is_filled_from_saved_chart(self):
        out, notes = self.repair(10, self.chart(map(str, range(10))))
        self.assertEqual(({change(rows) for _, rows, _ in out}, notes), ({4.36}, []))

    def test_stock_without_saved_chart_is_dropped_when_others_traded(self):
        out, _ = self.repair(10, self.chart(map(str, range(9))))
        self.assertIsNone(out[9][1])
        self.assertIn(HOLE, out[9][2])

    def test_single_halted_stock_is_kept(self):
        out, notes = self.repair(1, self.chart(map(str, range(10)), skip=(HOLE,)))
        self.assertEqual((change(out[0][1]), notes), (-0.45, []))

    def test_possible_closure_is_published_with_a_note(self):
        out, notes = self.repair(10, {})
        self.assertTrue(all(rows for _, rows, _ in out))
        self.assertIn('12월 22일 일봉이 없습니다', notes[0])


class SparkTests(unittest.TestCase):
    def test_two_day_change_is_skipped(self):
        import json
        stamp = lambda d: int(datetime.fromisoformat(d + 'T14:30:00+00:00').timestamp())
        def res(sym, closes):
            return {'symbol': sym, 'response': [{'timestamp': [stamp(d) for d in DAYS[-3:]], 'indicators': {'quote': [{'close': closes}]}}]}
        body = json.dumps({'spark': {'result': [res('AAA', [1, 2, 3]), res('BBB', [1, None, 3])]}})
        class Now(datetime):
            @classmethod
            def now(cls, tz=None): return datetime(2026, 12, 24, 3, tzinfo=timezone.utc).astimezone(tz)
        with patch.object(movers, 'get', return_value=body), patch.object(movers.time, 'sleep'), patch.object(movers, 'datetime', Now):
            self.assertEqual(list(movers.fetch_spark(['AAA', 'BBB'])), ['AAA'])

    def test_intraday_price_is_not_called_a_close(self):
        """2026-12-24: 장중에 다시 수집하자 장중 가격이 '12월 24일 종가 기준'으로 게시됐다."""
        import json
        stamp = lambda d: int(datetime.fromisoformat(d + 'T14:30:00+00:00').timestamp())
        body = json.dumps({'spark': {'result': [{'symbol': 'AAA', 'response': [{
            'timestamp': [stamp(d) for d in (HOLE, ASOF, '2026-12-24')], 'indicators': {'quote': [{'close': [1, 2, 9]}]}}]}]}})
        for hour, expect in ((15, (ASOF, 2, 1)), (21, ('2026-12-24', 9, 2))):   # 24일은 뉴욕 13시(18시 UTC)에 일찍 끝난다
            class Now(datetime):
                @classmethod
                def now(cls, tz=None): return datetime(2026, 12, 24, hour, tzinfo=timezone.utc).astimezone(tz)
            with patch.object(movers, 'get', return_value=body), patch.object(movers.time, 'sleep'), patch.object(movers, 'datetime', Now):
                self.assertEqual(movers.fetch_spark(['AAA'])['AAA'], expect)


class HealTests(unittest.TestCase):
    def heal(self, share, attempts=3):
        slot = datetime(2026, 12, 23, 21, 10, tzinfo=timezone.utc)
        state = {'US': {'slot': slot.isoformat(), 'success': True, 'missingCount': 0, 'attempts': attempts,
                        'lastAttemptAt': slot.isoformat()}}
        stocks = [{'history': bars(skip=(HOLE,) if i < share else ())} for i in range(100)]
        now = slot + timedelta(hours=13)
        with patch.object(runner, 'page_asof', side_effect=lambda m: ASOF if m == 'US' else None), \
             patch('wamo_update.extract_old_payload', return_value={'stocks': stocks}), \
             patch('pathlib.Path.read_text', return_value=''), contextlib.redirect_stdout(io.StringIO()):
            return runner.heal_stranded_success(state, now), runner.select_targets(state, now, 'US', recovery=True)

    def test_published_page_with_hole_is_collected_again(self):
        healed, targets = self.heal(99)
        self.assertEqual((healed, [m for m, _ in targets]), (['US'], ['US']))

    def test_korean_page_with_mixed_closes_is_collected_once_more(self):
        slot = datetime(2026, 12, 24, 6, 50, tzinfo=timezone.utc)
        for basis, attempts, expect in ((None, 1, ['KR']), (None, 8, []), ('KRX_REGULAR', 1, [])):
            state = {'KR': {'slot': slot.isoformat(), 'success': True, 'attempts': attempts}}
            with patch.object(runner, 'page_asof', side_effect=lambda m: '2026-12-24' if m == 'KR' else None), \
                 patch('wamo_update.extract_old_payload', return_value={'meta': {'asOf': '2026-12-24', 'closeBasis': basis}, 'stocks': []}), \
                 patch('pathlib.Path.read_text', return_value=''), contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(runner.heal_stranded_success(state, slot + timedelta(hours=20)), expect)

    def test_good_page_and_exhausted_retries_are_left_alone(self):
        self.assertEqual(self.heal(5), ([], []))
        self.assertEqual(self.heal(99, attempts=8), ([], []))


if __name__ == '__main__':
    unittest.main()
