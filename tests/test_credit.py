import json
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

import wamo_credit as credit


def rows(forced):
    d = date(2026, 1, 2)
    out = []
    for f in forced:
        while d.weekday() > 4:
            d += timedelta(days=1)
        out.append({'date': d.isoformat(), 'credit': 300000.0, 'kospi': 230000.0, 'kosdaq': 70000.0, 'forced': f})
        d += timedelta(days=1)
    return out


class CreditCardTest(unittest.TestCase):
    def test_spike_is_one_and_half_times_prior_20_day_average(self):
        c = credit.card({'rows': rows([100.0] * 30 + [150.0])})
        self.assertEqual(c['status'], 'OK')
        self.assertTrue(c['latest']['spike'])             # 1.50x (average excludes the day itself)
        self.assertEqual(c['latest']['avg20'], 100.0)
        self.assertFalse(credit.card({'rows': rows([100.0] * 30 + [149.0])})['latest']['spike'])

    def test_too_little_history_is_unavailable(self):
        self.assertEqual(credit.card({'rows': rows([1.0] * 10)})['status'], 'UNAVAILABLE')

    def test_failed_half_year_is_retried_next_run(self):
        calls = []

        def fetch(obj, start, end):
            calls.append((obj, start))
            if start.year == 2023 and len([c for c in calls if c[1].year == 2023]) <= 2:
                raise RuntimeError('reset')
            return [{'TMPV1': start.strftime('%Y%m%d'), 'TMPV2': 100, 'TMPV3': 60, 'TMPV4': 40,
                     'TMPV5': 10, 'TMPV6': 5, 'TMPV7': 1.0}]
        with tempfile.TemporaryDirectory() as d:
            out = credit.update_history(d, today=date(2026, 11, 11), fetch=fetch)
            self.assertTrue(out['pending'])
            saved = json.loads((Path(d) / credit.HISTORY).read_text())
            self.assertEqual(saved['pending'], [list(x) for x in out['pending']])

    def test_card_says_so_when_data_stopped(self):
        """2026-12-22: 협회 사이트에 막혀 11/25 숫자가 18거래일째 그대로인데 카드에 아무 말이 없었다."""
        hist = {'rows': rows([100.0] * 60)}
        last = date.fromisoformat(hist['rows'][-1]['date'])
        self.assertIsNone(credit.card(hist, today=last + timedelta(days=3))['staleNote'])
        note = credit.card(hist, today=last + timedelta(days=27))['staleNote']
        self.assertIn('27일 전', note)
        self.assertIn(f'{last.month}월 {last.day}일', note)

    def test_unresponsive_server_stops_within_the_budget(self):
        """2026-11-30: 협회 서버가 응답하지 않아 구간마다 재시도하다 추세 계산이 17분 넘게 멈췄다."""
        calls = []

        def fetch(obj, start, end):
            calls.append(start)
            raise RuntimeError('timeout')
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / credit.HISTORY).write_text(json.dumps({'rows': rows([100.0] * 600),
                'pending': [['2026-10-13', '2026-11-27'], ['2026-10-14', '2026-11-28']]}))
            out = credit.update_history(d, today=date(2026, 11, 30), fetch=fetch, budget=0)
            self.assertEqual(calls, [])                       # 시간 상한을 넘으면 더 묻지 않는다
            self.assertEqual(out['pending'], [('2026-10-13', '2026-11-30')])   # 겹친 구간은 하나로 합친다
            self.assertEqual(len(out['rows']), 600)          # 쌓인 자료는 그대로 둔다
            out = credit.update_history(d, today=date(2026, 11, 30), fetch=fetch, budget=60)
            self.assertEqual(len(calls), 1)                   # 최근 45일과 밀린 구간이 겹치면 한 번만 묻고 넘긴다


if __name__ == '__main__':
    unittest.main()


class CreditUSTest(unittest.TestCase):
    def test_flush_day_needs_two_percent_drop_and_heavier_volume(self):
        import wamo_credit_us as us
        spx, d = [], date(2026, 1, 2)
        closes = [100.0] * 30 + [97.9, 95.0]
        vols = [1000] * 30 + [1200, 1100]
        for c, v in zip(closes, vols):
            while d.weekday() > 4:
                d += timedelta(days=1)
            spx.append({'date': d.isoformat(), 'close': c, 'volume': v})
            d += timedelta(days=1)
        c = us.card([['2025-12', 100.0], ['2026-01', 110.0]], spx)
        self.assertTrue(c['series'][-2]['flush'])         # -2.1% on 1.2x volume
        self.assertFalse(c['series'][-1]['flush'])        # -3.0% but volume only ~1.1x
        self.assertEqual(c['margin']['month'], '2026-01')
        self.assertEqual(c['lastFlush']['date'], c['series'][-2]['date'])
