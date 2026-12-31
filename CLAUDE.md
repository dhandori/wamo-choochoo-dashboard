# wamo-choochoo-dashboard — 작업 규칙

## 생성 파일은 PR에서 커밋하지 않는다

자동 갱신이 평일 하루 60회 넘게 자료 커밋을 올린다(2026-10-30부터 `data` 브랜치, 아래 '자료 분리' 참고). 아래 파일은
그때마다 다시 써지는 **생성 파일**이라, 작업 브랜치에서 함께 커밋하면 합치는 순간마다 충돌해 검사가 돌지 않는다
(2026-10-28 PR #35 가 이 이유로 세 번 다시 만들어졌다).

- `radar.html` ← `radar.template.html` + 자료 (`wamo_publish_insights.py`)
- `wamo_insights.json` (`wamo_insights.py`)
- `index.html` `us.html` (수집 단계가 자료를 안에 넣어 다시 씀)
- `wamo_*.json` 자료·상태 파일 전부

코드를 고친 뒤 로컬에서 `python3 wamo_publish_insights.py` 로 화면을 확인하는 것은 좋지만,
커밋 전에 되돌린다: `git checkout -- radar.html wamo_insights.json index.html us.html 'wamo_*.json'`.

검사와 배포에는 지장이 없다: CI(`ci.yml`)가 `wamo_publish_insights.py` 를 다시 돌려 검사하고,
병합 뒤에는 `radar-sync.yml` 이 `radar/**`·템플릿 변경을 보고 `data` 에 다시 만들어 올린다.
새 자료 칸을 추가했다면 화면 코드는 그 칸이 아직 없는 자료(병합 직후 1~2분)도 견뎌야 한다.

## 합치기 전

- 작업 브랜치에 main 을 **merge** 한다(rebase 하지 않는다). 생성 파일을 안 건드렸다면 충돌이 없다.
- CI 는 PR 에서만 돈다. 충돌(`mergeable_state: dirty`) 상태면 CI 가 아예 돌지 않는다.
- 모듈 캐시 버전 `?v=` 는 손으로 쓰지 않는다. `radar/` 모듈끼리는 `'./help.js'` 처럼 버전 없이 부르고,
  `wamo_publish_insights.version_assets` 가 `radar.html` 을 만들 때 파일 내용 해시로 CSS·스크립트 주소에
  `?v=` 를 붙이고 import map 을 넣는다. 파일이 바뀔 때만 그 파일의 값이 바뀐다
  (`tests/test_insights_publish.py` 가 손으로 쓴 `?v=` 를 막는다).

## 브라우저 검사의 자료

- `tests/radar_browser.py` 는 `tests/fixtures/radar/` 의 고정 자료로 돈다. 브라우저 시계도 그 자료가 만들어진
  시각에 고정한다. 그래서 그날 시장 상황·수집 실패로 결과가 바뀌지 않는다.
- 화면이 새 자료 칸을 읽게 바꿨다면 고정 자료도 다시 만들어 함께 커밋한다(고정 자료는 생성 파일 규칙의 예외).
  먼저 `python3 wamo_data_branch.py setup` 으로 최신 자료를 받은 뒤(위 '자료 분리'):
  `python3 wamo_publish_insights.py && python3 tools/make_radar_fixture.py`
- CI 는 같은 검사를 실제 자료로도 한 번 더 돌리되(`WAMO_RADAR_LIVE=1`) 결과를 막지 않는다.
- 옛 화면 검사(`tests/browser_smoke.py` · `tests/discovery_browser.py`)는 2026-11-13 옛 화면을 없애면서 지웠다(아래 '옛 화면 정리').

## 생성 파일을 손으로 고쳐야 할 때(충돌 등)

손으로 합치지 말고 다시 만든다:
`git checkout --theirs radar.html wamo_insights.json && python3 wamo_insights.py && python3 wamo_publish_insights.py`

## 자료 분리 (2026-10-30 사용자 결정으로 진행)

자동 갱신이 만든 자료 32개는 `main` 이 아니라 **`data` 브랜치**에 쌓는다(저장소가 하루 약 12MB 커지던 것을 멈추려는 것).
`main` 에는 코드만 올린다. 배포(`pages-deploy.yml`)는 `main` 코드에 `data` 자료를 더해(`--overlay`) 사이트를 만든다.
같은 경로가 둘 다 있으면 `data` 쪽이 이긴다. 자료를 못 받으면 배포가 멈추고 이전 사이트가 그대로 남는다.

- 자료를 쓰는 작업 6개(`main.yml` `asia.yml` `macro.yml` `radar-sync.yml` `resume-once.yml` `highs52.yml`)는 첫 단계에서
  `python3 wamo_data_branch.py setup` 으로 자료를 받고, 결과를 `data` 에 올린다(`wamo_data_branch.publish`).
  `main` 에 직접 올리는 길은 막혀 있다(`WAMO_ALLOW_MAIN_PUSH=1` 이 있어야만 열린다. 쓰지 않는다).
- 로컬에서 자료가 필요한 작업(화면 확인, 고정 자료 재생성)은 먼저 `GITHUB_REPOSITORY=dhandori/wamo-choochoo-dashboard
  GITHUB_TOKEN=... python3 wamo_data_branch.py setup` 으로 최신 자료를 받는다. `main` 에 남은 자료 사본은 점점 묵는다.
- `index.html` `us.html` 의 뼈대(HTML)를 고쳐야 하면 `data` 브랜치에서 고친다. `main` 의 사본은 배포에 쓰이지 않는다.
- `data` 브랜치 기록은 매일 01:55 KST 에 줄인다(`data-prune.yml` → `wamo_data_branch.py prune`, 2026-10-31 사용자 결정).
  오늘(KST) 기록은 전부, 어제부터 7일 전까지는 하루 마지막 1개씩 남기고 그보다 오래된 기록은 하나로 합친다.
  최신 자료 내용은 바뀌지 않으며, 정리 중에 올라온 갱신은 `publish` 의 재시도가 새 기록 위에 다시 얹는다.
  되돌릴 때는 남은 하루치 기록에서 파일을 꺼낸다: `git show origin/data~N:파일`.
- 기존 `main` 의 과거 기록(약 160MB)은 그대로다. 줄이려면 저장소 기록을 새로 써야 해서 하지 않았다.

### 되돌리기 (자료 분리를 취소해야 할 때)
코드만 되돌리면 `main` 의 자료가 옛 것이라 누적 파일(`wamo_*_history` `wamo_chart_*` `wamo_ftd_history` `wamo_signal_log` 등)이
며칠치 사라진다. 아래를 **한 커밋**에 함께 넣고, 자료 갱신 작업이 돌지 않는 틈에 합친다.
1. `git checkout origin/data -- $(git ls-tree -r --name-only origin/data)` 로 최신 자료를 `main` 에 복사한다.
2. 자료 분리 커밋들(`wamo_data_branch.py` 연결, 워크플로 5개, `wamo_run.py`)을 되돌린다.
3. `pages-deploy.yml` 의 `--on-duplicate overlay` 를 `src` 로 되돌린다(또는 `--overlay` 자체를 뺀다).

## 빈 일봉 막기 (2026-12-24 사용자 승인)

야후가 최근 하루치 일봉을 빈 값으로 보내는 날이 있다. 그 줄을 그냥 버리면 이틀 치 등락률이 하루치로 게시된다
(2026-12-23 미국: 4.36% 오른 엔비디아가 -0.45%로 나갔다). `wamo_session_gaps.py` 가 최근 5거래일을 확인한다.

- 미국 종목: 빈 날을 전에 게시한 일봉으로 채우고, 못 채우면 나스닥·네이버로 넘어간다. 셋 다 안 되면 그 종목은 새 자료로 치지 않는다.
- 지수: `wamo_ftd_history.json` 으로 채우고, 못 채우면 이전 판정을 유지한다. 지수 띠와 S&P 500 상승·하락 상위에서는 뺀다.
- 이미 게시된 미국 종목의 10% 이상에 빈 날이 있으면 '성공' 표시를 거두고 다시 받는다(한 회차에 8번까지).
- 한국 종목: 전에 게시한 일봉, 그다음 네이버 일봉으로 채운다. 네이버에도 거래가 없는 날은 거래정지나 휴장으로 보고 그대로 둔다.
- 일본·대만 종목: `wamo_chart_JP/TW.json` 으로 채운다. 한두 종목만 빈 날은 거래정지로 본다. 여러 종목이 함께 비었는데 저장 자료에도
  거래 기록이 없으면 임시 휴장일 수 있어, 그대로 게시하고 화면에 주의 문장을 붙인다.
- S&P 500 상승·하락 상위는 장이 끝난 날까지만 쓴다. 장중에 다시 받아도 장중 가격이 종가로 올라가지 않는다.

## 한국 등락률은 정규장 종가끼리 비교한다 (2026-12-25 사용자 승인)

네이버 일봉의 종가에는 정규장이 끝난 뒤의 거래 가격이 들어간다. 2026-12-24에 네이버에서 받은 119종목 가운데 106종목의 등락률이
0.1%포인트 넘게 틀렸다. 그래서 야후를 먼저 쓰고, 야후의 오래된 봉이 5개까지 어긋난 종목은 그 봉만 고쳐 쓴다(`KR_REPAIR_BARS`).
네이버를 써야 할 때는 `naver_regular_closes` 가 최근 60거래일 종가를 정규장 종가로 바꾼다. 바꾸지 못하면 네이버 자료를 쓰지 않는다.
한국 자료의 `meta.closeBasis` 가 `KRX_REGULAR` 가 아니면 고치기 전 자료로 보고 다시 받는다.

## 52주 신고가 공통 계산 (2026-10-31 사용자 결정)

52주 신고가는 노션 기록과 같은 기준 하나로 `wamo_highs52.py` 가 한 번만 계산한다(`highs52.yml`, 마감 직후 한국 15:52·뉴욕 16:08,
결과는 data 브랜치 `wamo_highs52.json`). 기준: 한국 KOSPI·KOSDAQ 보통주 시총 1,000억 원 이상, 미국 NYSE·NASDAQ·AMEX 보통주
시총 20억 달러 이상, 장중 고가 ≥ 1년 최고가 × 0.9999. 종목 목록은 네이버 시가총액 순(ETF·우선주·스팩·거래정지 제외)과
나스닥 공식 상장 종목 파일(nasdaqtrader.com SymDir)+야후 시총(그날 종가로 환산), 가격은 야후 일봉(거래량 0인 날 제외).
미국 종목 목록은 원래 나스닥 스크리너(api.nasdaq.com)였으나 2026-11-10 저녁부터 아카마이 봇 차단(403)으로 막혀
2026-11-11 바꿨다(사용자 결정). 시총 사본은 data 브랜치 `wamo_highs52_universe_US.json`(7일마다, 10~40억 달러는 매일 다시 받음).
지금은 노션 기록과 나란히 돌리는 단계다(`shadow` 칸에 같은 날 노션과의 겹침·차이). 10/28~10/30 비교: 한국 13/13·8/8·3/4,
미국 63/66·79/80·107/107. 화면·노션·보고서가 이 파일을 읽게 바꾸는 것은 며칠 더 비교한 뒤에 한다.

## 업종 분류 하나로 (2026-10-31 사용자 결정)

공통 업종 분류는 `wamo_taxonomy.py` 다(레이더·상황판·노션 기록·Global High-Radar가 따로 쓰던 4가지를 하나로).
- 큰 업종: 노션 52주 신고가 기록의 21개(`BIG`, 노션 선택지와 같다). 한국식 테마 표 → 야후 업종(`taxonomy/yahoo_class.json`
  캐시) → WAMO 대분류를 21개로 옮긴 값 순서.
- 세부 산업: WAMO 산업 분류표(시장 상황판 `config/baskets.json`)의 바구니 이름이 먼저. 겹쳐 들어간 바구니(ESS 등)는 `baskets` 에
  모두 남긴다('배터리 셀'은 늘 그 이름).
- 지금은 52주 신고가 공통 계산(`wamo_highs52.json` 의 `group`·`detail`·`baskets`·`byGroup`)에만 붙는다. 레이더 업종 탭·노션·상황판이
  이 분류를 읽게 바꾸는 것은 52주 신고가 전환과 함께 한다. 표 원본(테마 표·야후 업종 표)은 이 파일이고, 노션 기록 쪽 `n52_class.py` 는 옛 사본이다.

## 옛 화면 정리 (2026-11-13 사용자 결정)

옛 한국·미국 화면(`index.html`·`us.html`), 상승률 TOP 30(`movers.html`), 글로벌 종목 발견(`discovery.html`)은 사이트에서 없앴다.
- 사이트에는 `_redirects/` 의 작은 이동 페이지가 대신 실린다(`pages-deploy.yml` 의 `--stub`). 넷 다 레이더로 넘어간다.
- **`index.html`·`us.html` 은 화면이 아니라 저장 파일로 남아 있다.** 수집 단계 15곳이 그 안의 `window.WAMO_DATA` 를 읽고 쓰기 때문에
  data 브랜치에 그대로 두고 사이트에만 싣지 않는다. 지우거나 이름을 바꾸면 갱신이 멈춘다.
- 상승률 TOP 30 은 레이더 특징주 탭의 '재무안정 TOP 30' 단추가 됐다. `wamo_movers_cache.json` 의 순위를 `wamo_insights.attach_stable_movers` 가
  종목의 `stableRank` 와 시장의 `stableMovers` 로 붙인다(기준일이 같을 때만). `movers.html` 은 수집 단계가 계속 만들지만 사이트에는 나가지 않는다.
- 글로벌 종목 발견 화면 코드(`discovery/`, `wamo_discovery.js`)는 지웠다. 그 화면에 자료를 대던 `wamo_catalog.py`·`wamo_radar.py` 수집 단계는 아직 돈다.
- 레이더는 화면에 든 자료와 서버 자료가 같은 판인지 `wamo_insights.json` 앞 200바이트(`generatedAt`)만 받아 확인하고, 다를 때만 전체를 받는다
  (`radar/model.mjs` 의 `sameRelease`). 그래서 `generatedAt` 은 파일 맨 앞 200바이트 안에 있어야 한다.

## 문체, 노션, 투자 판단 규칙 (2026-12-07 사용자 요청)

이 저장소에는 문체와 노션 규칙을 따로 두지 않는다. 글을 쓰거나 노션에 올릴 때는 `wamo_claude_bot` 저장소의 아래 파일을 따른다. 그 저장소가 `/home/user/wamo_claude_bot` 에 없으면 `mcp__claude-code-remote__add_repo` 로 받아서 읽는다.

- 문체: `ALERT_FORMAT.md` 의 '문체 기준'과 'AI 티 빼기 규칙'
- 번역체 절대 금지: 외국인이 쓴 한국어처럼 읽히는 번역체는 절대 쓰지 않는다(2026-12-17 사용자 지시). 낱말은 다 한국어인데 짜임이 영어이거나 사전에서 고른 말 같아 한국 사람이 입으로는 하지 않는 문장('이미 가진 채권', '새로 드는 예금 이자는 늘고, 변동금리 대출 이자 부담도 커집니다')이 여기에 든다. 본문뿐 아니라 소제목, 요약 상자, 표 머리, 표 칸, 그림 제목까지 예외 없이 적용하고, 한국 사람이 말로 이렇게 하지 않으면 낱말만 바꾸지 말고 통째로 다시 쓴다('들고 있는 채권', '예금 이자를 더 받지만, 변동금리 대출 이자도 더 내야 합니다'). 표를 건너뛰고 본문만 고치지 않는다. 검사기를 통과해도 이 기준에 걸리면 고친다. 자세한 규칙은 `wamo_claude_bot` 의 문체 다듬기 스킬 5절 18번.
- 노션 글 쓰는 순서와 형식: `routines/COMMON.md` 4절(4-1~4-5)과 `CLAUDE.md` 의 '대화에서 시킨 노션 글'
- 수혜와 피해, 롱과 숏 판단: `CLAUDE.md` 의 '투자 판단 편향 방지'

## '오늘' 화면과 결론 하나 (2026-12-23 사용자 결정)

첫 화면은 '오늘' 탭이다(`radar/today.js`). 결론 → 전 거래일과 달라진 점 → 지켜볼 종목 → 강한 업종 → 내 종목 → 신호 성적 순서로 보여 준다.
기존 탭 10개와 종목 팝업의 내용은 줄이거나 빼지 않는다. 탭을 합칠 때는 지금 있는 항목과 새 위치를 맞춘 표를 먼저 보여 주고 사용자 승인을 받는다.

- 살지 말지를 말하는 문장은 `radar/verdict.mjs` 한 곳에서만 만든다. 시장 날씨 띠와 패턴 셋업의 시장 판단도 이 문장을 읽는다. 다른 칸에는 숫자와 사실만 적는다.
- 시장 날씨가 나빠도 FTD가 나와 있으면 총자금의 10% 안에서만 시험 매수한다. FTD가 없으면 날씨가 좋아도 기다린다.
- 하루 늦은 FTD 자료는 조심할 이유로만 쓰고, 며칠 자료인지 화면에 적는다.
- 지켜볼 종목의 조건과 종목 팝업의 결론은 `radar/picks.mjs` 에 있다. 주가가 묶인 종목은 목록에서 빼지 않고 '주가 묶임' 표시를 붙이되, 지켜볼 종목에는 넣지 않는다.
- 내 종목(매수가·손절가)은 공개 사이트라서 서버나 저장소에 올리지 않고 브라우저(`localStorage`)에만 둔다.
- 검사: `tests/today.test.mjs`, `tests/radar_today_browser.py`(오래 걸리는 `radar_browser.py` 와 동시에 돌린다).

## 한국 회사 설명과 업종 (2026-12-29 사용자 요청)

사업보고서에 'dram', '플랫폼' 같은 낱말이 나오면 그 업종의 설명을 통째로 붙이던 방식 때문에 삼양식품이 메모리 회사로, 에스원이
'메모리 반도체' 업종으로 적혔다. 본문 낱말로 업종이나 설명을 짐작하는 코드는 지웠고 다시 넣지 않는다.

- 회사 설명은 `taxonomy/kr_company_profiles.json` 에 손으로 쓴다(네이버 증권 회사 개요를 읽고 새로 쓴 문장). 없으면 `index.html` 의 고정 DB,
  그것도 없으면 사업보고서에서 뽑은 문장을 쓴다. 새로 들어온 회사는 수집 결과의 `unreviewed` 목록에 나온다.
- 업종은 `wamo_industry_map_KR.json`(고칠 때는 `wamo_industry_map_build.py` 의 MANUAL 도 함께) → 위 파일의 `sector` → 거래소 업종 순서로 정한다.
- 검사: `tests/test_business_profiles.py`

## 종목 팝업의 회사 설명 (2026-12-31 사용자 요청)

종목을 누르면 '무엇으로 돈을 버는 회사인가'가 결론 바로 아래에 나온다. 글은 `taxonomy/company_biz/{KR,US,JP,TW,ETC}.json` 에 손으로 써 두고,
레이더(`radar/biz.js`)와 시장상황판(industry-strength `docs/stock.js`)이 이 파일을 함께 읽는다. 그래서 글은 이 저장소에서만 고친다.

- 한국 검수 파일(`taxonomy/kr_company_profiles.json`)을 고치면 `python3 tools/company_biz.py sync` 로 `KR.json` 에 옮긴다. 검사가 어긋남을 막는다.
- 새로 들어온 종목은 글이 없으면 칸이 뜨지 않는다. 빠진 종목은 자료를 받은 뒤 `python3 tools/company_biz.py missing --board /home/user/industry-strength` 로 찾는다.
- 글은 두세 문장으로 쓴다. 무엇을 누구에게 팔고 돈이 어디서 들어오는지, 무엇이 달라지면 실적이 움직이는지를 회사 이름 없이 바로 시작한다.
  매출 비중이나 점유율 같은 숫자는 금방 묵으니 쓰지 않는다. 네이버 증권 회사 개요(대만은 야후 대만)에서 사실만 뽑아 새로 쓰고, 개요 문장을 옮기지 않는다.
- 확실히 모르는 회사는 지어내지 않고 비워 둔다. 쓴 뒤에는 `python3 tools/company_biz.py check` 를 0건으로 만든다.
- 검사: `tests/test_company_biz.py`
