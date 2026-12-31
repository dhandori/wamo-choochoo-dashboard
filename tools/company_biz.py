#!/usr/bin/env python3
"""종목 팝업의 회사 설명(taxonomy/company_biz/{KR,US,JP,TW,ETC}.json)을 맞추고 빠진 종목을 찾는다.

레이더 팝업(radar/biz.js)과 시장상황판 종목 상세(industry-strength docs/stock.js)가 같은 파일을 읽는다.
모양은 {"종목코드": "글"} 이고, 줄바꿈(\\n)은 문단 나눔이다. ETC 는 "HK:0700" 처럼 시장을 앞에 붙인다.

  sync      한국 검수 파일(taxonomy/kr_company_profiles.json)의 설명을 KR.json 에 옮긴다. 그 파일을 고친 뒤 돌린다
  missing   화면에 나오는데 글이 없는 종목을 보여 준다. 먼저 wamo_data_branch.py setup 으로 자료를 받는다
            --board 시장상황판 저장소 경로를 주면 그쪽 종목까지 본다
  check     글의 모양을 검사한다(tests/test_company_biz.py 도 같은 함수를 쓴다)
"""
import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BIZ = ROOT / 'taxonomy' / 'company_biz'
MARKETS = ('KR', 'US', 'JP', 'TW')
SUFFIX = re.compile(r'\.(KS|KQ|T|TW|TWO|HK|SS|SZ|SH)$')
# 번역투와 보고서 문구. 사람이 말로 하지 않는 말이라 걸리면 문장을 다시 쓴다.
BANNED = re.compile(r'영위|당사|동사는|솔루션을 제공|종사하|구성됩니다|(?:를|을) 통해|다양한|수익원|수익을 창출|에 대한|(?:를|을) 위한|—|–|확인해야 합니다')


def split_key(market, code):
    """(파일 이름, 그 파일 안의 키). docs/stock.js bizOf, radar/biz.js bizText 와 같은 규칙이다."""
    code = str(code).upper()
    if market in ('KR', 'JP', 'TW', 'HK', 'CN'):
        code = SUFFIX.sub('', code)
    if market == 'US':
        code = code.replace('-', '.')
    if market == 'HK':
        code = code.zfill(4)
    return (market, code) if market in MARKETS else ('ETC', f'{market}:{code}')


def load(name):
    path = BIZ / f'{name}.json'
    return json.loads(path.read_text(encoding='utf-8')) if path.exists() else {}


def save(name, rows):
    BIZ.mkdir(parents=True, exist_ok=True)
    (BIZ / f'{name}.json').write_text(json.dumps(dict(sorted(rows.items())), ensure_ascii=False, indent=0) + '\n', encoding='utf-8')


def reviewed_texts():
    """검수 파일의 설명. 팝업 제목에 회사 이름이 있으니 첫머리의 '회사명은'은 뺀다."""
    rows = json.loads((ROOT / 'taxonomy' / 'kr_company_profiles.json').read_text(encoding='utf-8'))['companies']
    out = {}
    for code, row in rows.items():
        if row.get('summary'):
            summary = re.sub(rf"^{re.escape(row['name'])}(?:은|는) ", '', row['summary'])
            out[code] = '\n'.join(filter(None, (summary, row.get('drivers'))))
    return out


def problems(text):
    found = []
    if not 50 <= len(text) <= 420: found.append(f'길이 {len(text)}')
    if not all(p.endswith('니다.') for p in text.split('\n')): found.append('문단이 ~니다.로 끝나지 않음')
    if re.search(r'[\u4e00-\u9fff\u3040-\u30ff<>]', text): found.append('한자·일본어·태그')
    return found


def shown_stocks(board=None):
    """화면에 나오는 종목 (시장, 코드, 이름)."""
    seen = {}
    snapshot = json.loads((ROOT / 'wamo_insights.json').read_text(encoding='utf-8'))
    for market, block in snapshot['markets'].items():
        for s in block.get('stocks') or []: seen.setdefault(split_key(market, s['symbol']), s['name'])
    if board:
        data = Path(board) / 'docs' / 'data'

        def read(name):
            return json.loads((data / name).read_text(encoding='utf-8'))

        def walk(node, market):
            if isinstance(node, dict):
                if node.get('code') and node.get('name') and not node.get('missing'):
                    seen.setdefault(split_key(market, node['code']), node['name'])
                for value in node.values(): walk(value, market)
            elif isinstance(node, list):
                for value in node: walk(value, market)
        for market in ('KR', 'US', 'JP'):
            for item in read(f'{market}.json')['items']: walk(item.get('members'), market)
            walk(read(f'{market}_sectorflow.json'), market)
        walk(read('KR_supply.json')['rank'], 'KR')
        for key, row in read('etf_stocks.json')['s'].items():
            seen.setdefault(split_key(*key.split(':', 1)), row['name'])
        for name in ('highs.json', 'highs_JP.json'):
            for market, block in read(name)['markets'].items():
                for code, info in (block.get('stocks') or {}).items(): seen.setdefault(split_key(market, code), info[0])
    return seen


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('command', choices=('sync', 'missing', 'check'))
    ap.add_argument('--board', help='industry-strength 저장소 경로')
    a = ap.parse_args(argv)
    if a.command == 'sync':
        rows = load('KR'); rows.update(reviewed_texts()); save('KR', rows)
        print(f'KR {len(rows)}종목')
    elif a.command == 'missing':
        texts = {name: load(name) for name in (*MARKETS, 'ETC')}
        shown = shown_stocks(a.board)
        lost = {k: n for k, n in shown.items() if not texts[k[0]].get(k[1])}
        for (name, code), title in sorted(lost.items()): print(name, code, title, sep='\t')
        print(f'화면 종목 {len(shown)} · 설명 없음 {len(lost)}', file=sys.stderr)
    else:
        bad = 0
        for name in (*MARKETS, 'ETC'):
            for code, text in load(name).items():
                found = problems(text) + ([f'번역투: {BANNED.search(text)[0]}'] if BANNED.search(text) else [])
                if found: bad += 1; print(name, code, ', '.join(found), text[:60], sep='\t')
        print(f'고칠 글 {bad}건', file=sys.stderr)
        return 1 if bad else 0
    return 0


if __name__ == '__main__':
    sys.exit(main())
