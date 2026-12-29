"""한국 회사 설명과 업종 검사. 사업보고서에 나온 낱말 하나로 회사를 엉뚱하게 소개하던 일을 막는다."""
import json
import os
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock

import wamo_update_business_dart as biz

ROOT = Path(__file__).resolve().parents[1]
PROFILES = json.loads((ROOT / 'taxonomy' / 'kr_company_profiles.json').read_text(encoding='utf-8'))['companies']
INDUSTRY = json.loads((ROOT / 'wamo_industry_map_KR.json').read_text(encoding='utf-8'))['map']


class ReviewedFile(unittest.TestCase):
    def test_every_profile_is_complete(self):
        for code, row in PROFILES.items():
            with self.subTest(code=code, name=row.get('name')):
                self.assertRegex(code, r'^[0-9A-Z]{6}$')
                if 'summary' not in row:  # 설명은 고정 DB 를 쓰고 업종만 바로잡는 회사
                    self.assertTrue(row.get('sector'))
                    continue
                for key in ('summary', 'products', 'customers', 'revenue', 'drivers'):
                    self.assertGreater(len(row[key]), 3, key)
                self.assertTrue(1 <= len(row['segments']) <= 6)
                self.assertRegex(row['summary'], r'(니다|다)\.$')

    def test_sector_only_where_industry_map_has_none(self):
        self.assertEqual([c for c, r in PROFILES.items() if r.get('sector') and c in INDUSTRY], [])

    def test_known_mistakes_are_gone(self):
        for code in ('003230', '000270', '352820', '012750', '028260'):  # 삼양식품·기아·하이브·에스원·삼성물산
            self.assertNotRegex(json.dumps(PROFILES[code], ensure_ascii=False), r'(?i)dram|nand|메모리')


class Sector(unittest.TestCase):
    def test_industry_map_then_reviewed_then_name_then_krx(self):
        industry = {'000001': {'industry': '라면', 'also': ['스낵']}}
        reviewed = {'sector': '보안 서비스'}
        call = biz._company_sector
        self.assertEqual(call('000001', '가나식품', '식료품', industry, reviewed), ('라면', ['라면', '스낵'], 'HIGH'))
        self.assertEqual(call('000002', '가나원', '서비스업', industry, reviewed)[0], '보안 서비스')
        self.assertEqual(call('000003', '가나금융지주', '기타금융', industry)[0], '은행·금융지주')
        self.assertEqual(call('000004', '가나홀딩스', '화학', industry)[0], '지주회사')
        self.assertEqual(call('000005', '가나', '화학', industry)[2], 'LOW')


class AutomaticText(unittest.TestCase):
    def test_passing_mention_is_not_a_segment(self):
        text = '당사는 라면을 만든다. ' + '라면 스낵 소스 ' * 30 + '반도체 dram nand 업황이 좋다. 드라마 drama drama'
        self.assertFalse([s for s in biz._detected_segments(text) if '메모리' in s or 'DRAM' in s])

    def test_word_count_needs_word_boundary(self):
        self.assertEqual(biz._word_count('dram drama k-dram', 'dram'), 2)

    def test_report_text_never_becomes_memory_company(self):
        text = '사업의 내용 ' + '당사는 라면과 스낵을 제조하여 국내외에 판매하고 있습니다. ' * 20 + 'DRAM과 NAND 가격이 올랐다. 보험료를 냈다.'
        profile = biz._profile_from_dart_report('가나식품', '식품', text)
        self.assertNotRegex(json.dumps(profile, ensure_ascii=False), r'메모리 반도체 생산|보험회사')

    def test_topic_particle(self):
        self.assertEqual(biz._eun('두산'), '두산은')
        self.assertEqual(biz._eun('기아'), '기아는')
        self.assertEqual(biz._eun('LG'), 'LG은(는)')


class Enrich(unittest.TestCase):
    def run_enrich(self, raw, cache=None):
        env = {k: v for k, v in os.environ.items() if k != 'WAMO_PRICE_ONLY'}
        with mock.patch.dict(os.environ, env, clear=True), \
                mock.patch.object(biz, 'DART_KEY', 'x'), \
                mock.patch.object(biz, 'dart_corp_map', return_value={}), \
                mock.patch.object(biz, '_load_profile_cache', return_value=cache or {}), \
                mock.patch.object(biz, '_save_profile_cache', create=True):
            meta = biz.profile_enrich(raw)
        return meta

    def test_reviewed_text_beats_cache(self):
        today = datetime.now(biz.KST).date().isoformat()
        cache = {'003230': {'updatedAt': today, 'schemaVersion': biz.PROFILE_SCHEMA_VERSION, 'detailSector': '메모리 반도체',
                            'businessProfile': {'summary': 'DRAM 회사'}}}
        raw = [{'ticker': '003230.KS', 'stock_code': '003230', 'name': '삼양식품', 'sector': '음식료품'},
               {'ticker': '012750.KS', 'stock_code': '012750', 'name': '에스원', 'sector': '서비스업'}]
        meta = self.run_enrich(raw, cache)
        self.assertEqual(raw[0]['businessModelEasy'], PROFILES['003230']['summary'])
        self.assertEqual(raw[0]['sector'], INDUSTRY['003230']['industry'])
        self.assertEqual(raw[1]['sector'], '보안 서비스')
        self.assertEqual(meta['coveredCount'], 2)
        self.assertEqual(meta.get('unreviewed'), [])

    def test_old_cache_is_dropped_on_load(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / 'cache.json'
            p.write_text(json.dumps({'1': {'schemaVersion': 9}, '2': {'schemaVersion': biz.PROFILE_SCHEMA_VERSION}}))
            with mock.patch.object(biz, 'PROFILE_CACHE', p):
                self.assertEqual(set(biz._load_profile_cache()), {'2'})


if __name__ == '__main__':
    unittest.main()
