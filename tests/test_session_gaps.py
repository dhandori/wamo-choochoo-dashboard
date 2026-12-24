"""2026-12-23: 야후가 12월 22일 일봉을 비워 보내 이틀 치 등락률이 하루치로 게시됐다."""
import contextlib
import io
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import wamo_price_sources as sources
import wamo_run as runner
import wamo_session_gaps as gaps
import wamo_sp500_movers as movers
import wamo_trend as trend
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

    def test_good_page_and_exhausted_retries_are_left_alone(self):
        self.assertEqual(self.heal(5), ([], []))
        self.assertEqual(self.heal(99, attempts=8), ([], []))


if __name__ == '__main__':
    unittest.main()
