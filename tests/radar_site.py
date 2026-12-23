"""레이더 브라우저 검사가 함께 쓰는 사이트·자료 준비(radar_browser.py, radar_today_browser.py)."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import threading
import os
import sys
import tempfile
from datetime import datetime
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
# 기본은 tests/fixtures/radar 의 고정 자료로 돈다. 그날 시장 상황·수집 실패에 따라 결과가 바뀌지 않게 하려는 것.
# WAMO_RADAR_LIVE=1 이면 저장소의 실제 자료로 돈다(CI 의 비차단 점검).
LIVE=os.environ.get('WAMO_RADAR_LIVE')=='1'
FIXTURE=ROOT/'tests'/'fixtures'/'radar'
if LIVE:
    SITE=ROOT;CLOCK=None
else:
    from wamo_publish_insights import render_page
    SITE=Path(tempfile.mkdtemp(prefix='wamo-radar-site-'))
    data_files={p.name for p in FIXTURE.glob('*.json')}
    # 코드는 저장소 것을, 자료는 고정 자료만 쓴다. 실제 wamo_*.json 이 섞이지 않게 아예 빼 둔다.
    for entry in ROOT.iterdir():
        live_data=entry.name.startswith('wamo_') and entry.suffix=='.json'
        if not live_data and entry.name not in {'.git','radar.html'}:(SITE/entry.name).symlink_to(entry)
    for name in data_files:(SITE/name).symlink_to(FIXTURE/name)
    snapshot=json.loads((FIXTURE/'wamo_insights.json').read_text())
    (SITE/'radar.html').write_text(render_page((ROOT/'radar.template.html').read_text(encoding='utf-8'),snapshot,ROOT)[1],encoding='utf-8')
    # 화면의 '최신/지연' 판정이 고정 자료가 만들어진 시각 기준이 되도록 브라우저 시계를 그 시각에 둔다.
    CLOCK=datetime.fromisoformat(snapshot['generatedAt'])
DATA=json.loads((SITE/'wamo_insights.json').read_text())
TREND=json.loads((SITE/'wamo_trend.json').read_text())
OUT=ROOT/'test-results';OUT.mkdir(exist_ok=True)
print('RADAR DATA',('LIVE' if LIVE else 'FIXTURE'),DATA['generatedAt'])
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(SITE)))
threading.Thread(target=server.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{server.server_port}'
