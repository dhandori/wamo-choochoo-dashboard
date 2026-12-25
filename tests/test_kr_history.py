import unittest
from unittest.mock import patch
from tests.test_price_sources import history
import wamo_update_business_dart as core


class CurrentHistoryTests(unittest.TestCase):
    def test_one_bad_old_bar_is_repaired_without_leaving_yahoo(self):
        """2024년 봉 하나가 어긋났다고 네이버로 넘어가, 119종목의 등락률이 정규장 종가 기준이 아니게 됐다."""
        bad=history()
        bad[100]['high']=90.
        with patch.object(core,'fetch_yahoo_history',return_value=(bad,'yahoo')),patch.object(core,'fetch_naver_history') as naver:
            rows,source,_=core.fetch_current_kr_history('005930.KS','005930','2026-10-07')
        self.assertEqual((source,len(rows)),('Yahoo Finance',len(bad)))
        naver.assert_not_called()

    def test_naver_close_becomes_regular_session_close(self):
        import json
        def fake(url, **_):
            if '/minute' in url:
                self.assertIn('startDateTime=202612241530', url)
                return json.dumps([{'localDateTime':'20261224153000','currentPrice':183700.0},
                                   {'localDateTime':'20261224153200','currentPrice':183800.0}]).encode()
            return json.dumps([{'localTradedAt':'2026-12-24','closePrice':'183,900','compareToPreviousClosePrice':'3,100'},
                               {'localTradedAt':'2026-12-23','closePrice':'182,300','compareToPreviousClosePrice':'3,400'},
                               {'localTradedAt':'2026-12-22','closePrice':'177,600','compareToPreviousClosePrice':'-8,000'}]).encode()
        rows=[dict(date=d,close=c,high=c,low=c,volume=1.) for d,c in (('2026-12-22',177600.),('2026-12-23',182300.),('2026-12-24',183900.))]
        with patch.object(core,'http_bytes',side_effect=fake):
            out=core.naver_regular_closes(rows,'005930')
        self.assertEqual([r['close'] for r in out],[178900.,180800.,183700.])
        self.assertEqual(out[1]['low'],180800.)
        self.assertEqual(round((out[2]['close']/out[1]['close']-1)*100,2),1.6)

    def test_many_corrupt_bars_use_independent_valid_history(self):
        bad=history()
        for i in range(100,106): bad[i]['high']=90.
        good=history()
        with patch.object(core,'fetch_yahoo_history',return_value=(bad,'yahoo')),patch.object(core,'fetch_naver_history',return_value=good):
            rows,source,_=core.fetch_current_kr_history('005930.KS','005930','2026-10-07')
        self.assertEqual(source,'NAVER Finance')
        self.assertEqual(rows,good)

    def test_both_providers_with_one_bad_old_bar_use_repaired_history(self):
        bad_y, bad_n = history(), history()
        bad_y[100]['high'] = 90.
        bad_n[50]['low'] = 0.
        with patch.object(core,'fetch_yahoo_history',return_value=(bad_y,'yahoo')),patch.object(core,'fetch_naver_history',return_value=bad_n):
            rows,source,_=core.fetch_current_kr_history('012450.KS','012450','2026-10-07')
        self.assertEqual(source,'Yahoo Finance')
        self.assertEqual(rows[-1]['date'],'2026-10-07')
        self.assertGreaterEqual(rows[100]['high'], rows[100]['close'])

    def test_bad_latest_bar_is_never_repaired(self):
        bad_y, bad_n = history(), history()
        bad_y[-1]['high'] = 90.
        bad_n[-1]['low'] = 0.
        with patch.object(core,'fetch_yahoo_history',return_value=(bad_y,'yahoo')),patch.object(core,'fetch_naver_history',return_value=bad_n):
            with self.assertRaises(RuntimeError):
                core.fetch_current_kr_history('012450.KS','012450','2026-10-07')

    def test_recovery_excludes_next_intraday_bar(self):
        rows = history('2026-10-08')
        with patch.object(core, 'fetch_yahoo_history', return_value=(rows,'yahoo')):
            result, _, _ = core.fetch_current_kr_history('005930.KS','005930','2026-10-07')
        self.assertEqual(result[-1]['date'], '2026-10-07')

    def test_stale_success_falls_back_to_current_naver(self):
        stale = history('2026-09-04')
        current = history('2026-09-07')
        with patch.object(core, 'fetch_yahoo_history', return_value=(stale, 'yahoo')), patch.object(core, 'fetch_naver_history', return_value=current):
            rows, source, host = core.fetch_current_kr_history('005930.KS', '005930', '2026-09-07')
        self.assertEqual(rows, current)
        self.assertEqual(source, 'NAVER Finance')

    def test_both_stale_fail_instead_of_marking_live(self):
        stale = [{'date': '2026-09-04'}]
        with patch.object(core, 'fetch_yahoo_history', return_value=(stale, 'yahoo')), patch.object(core, 'fetch_naver_history', return_value=stale):
            with self.assertRaisesRegex(RuntimeError, '기대 2026-09-07'):
                core.fetch_current_kr_history('005930.KS', '005930', '2026-09-07')

    def test_current_primary_does_not_duplicate_queries(self):
        current = history('2026-09-07')
        with patch.object(core, 'fetch_yahoo_history', return_value=(current, 'yahoo')), patch.object(core, 'fetch_naver_history') as naver:
            self.assertEqual(core.fetch_current_kr_history('005930.KS', '005930', '2026-09-07')[0], current)
            naver.assert_not_called()
