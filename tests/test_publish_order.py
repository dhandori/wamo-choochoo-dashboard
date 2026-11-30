import contextlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import subprocess
import sys
import wamo_run as runner
import wamo_runtime as runtime
import wamo_update_business_dart as core


class EarlyPublicationTests(unittest.TestCase):
    def test_price_is_published_before_movers_even_when_movers_fail(self):
        for fail_movers in (False, True):
            with self.subTest(fail_movers=fail_movers), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                (root / 'index.html').write_text('<body>fresh prices</body>')
                (root / 'us.html').write_text('<body>previous US</body>')
                (root / 'movers.html').write_text('previous movers')
                events = []
                published = []
                def script(name, *args, **kwargs):
                    events.append(name)
                    if name == 'wamo_update_movers.py':
                        self.assertEqual(published[1]['KR']['status'], 'PASS')
                        self.assertEqual(published[1]['KR']['moversStatus'], 'RUNNING')
                        (root / 'movers.html').write_text('new movers')
                        if fail_movers:
                            raise subprocess.CalledProcessError(1, name)
                def publish(names):
                    events.append('publish')
                    published.append(json.loads((root / 'wamo_refresh_status.json').read_text()))
                payload = {'meta': {'asOf': '2026-09-08'}, 'stocks': [{'date': '2026-09-08'}]}
                with patch.object(runner, 'ROOT', root), patch.object(runner, 'STATE', root / 'wamo_refresh_state.json'), patch.object(runner, 'STATUS', root / 'wamo_refresh_status.json'), patch.object(runner, 'run_script', side_effect=script), patch.object(runner, 'publish', side_effect=publish), patch.object(core, 'extract_old_payload', return_value=payload), patch.object(runtime, 'validate_freshness', return_value={'warnings': []}), patch.object(sys, 'argv', ['wamo_run.py', '--publish']), patch.dict('os.environ', {}, clear=True), patch.object(runner, 'select_targets', return_value=[('KR', runtime.datetime(2026, 9, 8, 7, tzinfo=runtime.UTC))]), contextlib.redirect_stdout(io.StringIO()):
                    runner.main()
                core_events = [e for e in events if e != 'wamo_trend.py']
                self.assertEqual(core_events[:4], ['publish', 'wamo_update_business_dart.py', 'publish', 'wamo_update_movers.py'])
                self.assertLess(events.index('publish', 1), events.index('wamo_trend.py'))
                self.assertEqual(published[0]['KR']['status'], 'RUNNING')
                self.assertEqual(published[-1]['KR']['moversStatus'], 'FAILED' if fail_movers else 'PASS')
                self.assertEqual(published[-1]['KR']['lastSuccessAt'], published[1]['KR']['lastSuccessAt'])
                if fail_movers:
                    self.assertEqual((root / 'movers.html').read_text(), 'previous movers')
                    self.assertIn('fresh prices', (root / 'index.html').read_text())


    def test_hung_trend_does_not_strand_a_success_flag_without_prices(self):
        """2026-11-30: 추세 계산이 멈춘 채 실행이 취소돼 상태만 '성공'이 올라가고 가격은 옛것으로 남았다."""
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'index.html').write_text('<body>fresh prices</body>')
            (root / 'us.html').write_text('<body>previous US</body>')
            published = []
            def script(name, *args, timeout=None, **kwargs):
                if name == 'wamo_trend.py':
                    raise subprocess.TimeoutExpired(name, timeout)
            def publish(names):
                state = json.loads((root / 'wamo_refresh_state.json').read_text())
                published.append((set(names), state['KR'].get('success')))
            payload = {'meta': {'asOf': '2026-09-08'}, 'stocks': [{'date': '2026-09-08'}]}
            with patch.object(runner, 'ROOT', root), patch.object(runner, 'STATE', root / 'wamo_refresh_state.json'), patch.object(runner, 'STATUS', root / 'wamo_refresh_status.json'), patch.object(runner, 'run_script', side_effect=script), patch.object(runner, 'publish', side_effect=publish), patch.object(core, 'extract_old_payload', return_value=payload), patch.object(runtime, 'validate_freshness', return_value={'warnings': []}), patch.object(sys, 'argv', ['wamo_run.py', '--publish']), patch.dict('os.environ', {}, clear=True), patch.object(runner, 'select_targets', return_value=[('KR', runtime.datetime(2026, 9, 8, 7, tzinfo=runtime.UTC))]), contextlib.redirect_stdout(io.StringIO()) as out:
                runner.main()
            # 성공 상태가 처음 올라가는 게시에는 가격 페이지가 반드시 함께 있다.
            first_success = next(names for names, success in published if success)
            self.assertIn('index.html', first_success)
            self.assertIn('시간 초과', out.getvalue())


class StrandedSuccessTests(unittest.TestCase):
    def test_success_flag_without_matching_price_page_is_withdrawn(self):
        """2026-11-30: 상태는 11/30 성공, 가격 페이지는 11/27 → 다음 회차가 다시 수집해야 한다."""
        slot = runtime.datetime(2026, 11, 30, 6, 50, tzinfo=runtime.UTC)
        now = runtime.datetime(2026, 11, 30, 7, 30, tzinfo=runtime.UTC)
        for page, expect in (('2026-11-27', ['KR']), ('2026-11-30', []), (None, [])):
            with self.subTest(page=page):
                state = {'KR': {'slot': slot.isoformat(), 'success': True, 'lastFullSlot': slot.isoformat(), 'missingCount': 0,
                                'lastAttemptAt': (slot + runtime.timedelta(minutes=1)).isoformat()}}
                with patch.object(runner, 'page_asof', side_effect=lambda m: page if m == 'KR' else None), \
                     patch.object(runner, 'expected_session', return_value='2026-11-30'), contextlib.redirect_stdout(io.StringIO()):
                    self.assertEqual(runner.heal_stranded_success(state, now), expect)
                self.assertEqual(state['KR']['success'], not expect)
                if expect:
                    self.assertEqual(runner.select_targets(state, now, 'KR', force=True), [('KR', slot)])
