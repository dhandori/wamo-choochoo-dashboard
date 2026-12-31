"""종목 팝업 회사 설명 파일 검사. 두 화면(레이더, 시장상황판)이 같은 파일을 읽는다."""
import importlib.util
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('company_biz', ROOT / 'tools' / 'company_biz.py')
biz = importlib.util.module_from_spec(spec)
spec.loader.exec_module(biz)


class Files(unittest.TestCase):
    def test_every_text_reads_well(self):
        for name in (*biz.MARKETS, 'ETC'):
            rows = biz.load(name)
            self.assertGreater(len(rows), 30, name)
            for code, text in rows.items():
                with self.subTest(market=name, code=code):
                    self.assertEqual(biz.split_key(*code.split(':', 1)) if name == 'ETC' else biz.split_key(name, code), (name, code))
                    self.assertEqual(biz.problems(text), [])

    def test_korean_reviewed_profiles_are_synced(self):
        """kr_company_profiles.json 을 고쳤으면 python3 tools/company_biz.py sync 를 돌린다."""
        rows = biz.load('KR')
        self.assertEqual([c for c, t in biz.reviewed_texts().items() if rows.get(c) != t], [])

    def test_name_prefix_removed(self):
        self.assertFalse(re.match('유한양행은', biz.reviewed_texts()['000100']))


class Keys(unittest.TestCase):
    def test_codes_from_both_dashboards_meet(self):
        self.assertEqual(biz.split_key('JP', '7203.T'), ('JP', '7203'))
        self.assertEqual(biz.split_key('US', 'BRK-B'), ('US', 'BRK.B'))
        self.assertEqual(biz.split_key('HK', '700.HK'), ('ETC', 'HK:0700'))
        self.assertEqual(biz.split_key('GB', 'SHEL.L'), ('ETC', 'GB:SHEL.L'))


if __name__ == '__main__':
    unittest.main()
