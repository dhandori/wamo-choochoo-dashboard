import unittest
import wamo_update_us_sec as us


class PinnedUniverseTests(unittest.TestCase):
    def test_pinned_name_below_cut_is_added_once(self):
        listed = [{'ticker': f'T{i}'} for i in range(5)] + [{'ticker': 'FLNC'}, {'ticker': 'ZZZ'}]
        out = us.select_price_candidates(listed, limit=3, pinned=('FLNC',))
        self.assertEqual([s['ticker'] for s in out], ['T0', 'T1', 'T2', 'FLNC'])

    def test_pinned_already_in_top_or_missing_changes_nothing(self):
        listed = [{'ticker': 'FLNC'}, {'ticker': 'A'}, {'ticker': 'B'}]
        self.assertEqual(len(us.select_price_candidates(listed, limit=2, pinned=('FLNC',))), 2)
        self.assertEqual(len(us.select_price_candidates(listed[1:], limit=5, pinned=('FLNC',))), 2)

    def test_aerospace_and_space_names_are_not_spacs(self):
        """2026-12-22: 'SPAC' 글자만 찾아 GE·하우멧·스페이스X 가 통째로 빠져 있었다."""
        for sym, name in (('GE', 'GE Aerospace Common Stock'), ('HWM', 'Howmet Aerospace Inc. Common Stock'),
                          ('SPCX', 'Space Exploration Technologies Corp. Class A Common Stock'),
                          ('EXR', 'Extra Space Storage Inc Common Stock'), ('BTSG', 'BrightSpring Health Services, Inc. Common Stock')):
            self.assertFalse(us._is_excluded_security(sym, name), name)
        for sym, name in (('ABCD', 'Alpha SPAC Corp Common Stock'), ('ABCR', 'Alpha Holdings Rights'), ('XYZ', 'Beta Acquisition Corp Class A'),
                          ('QQQ', 'Invesco QQQ Trust ETF')):
            self.assertTrue(us._is_excluded_security(sym, name), name)


if __name__ == '__main__':
    unittest.main()
