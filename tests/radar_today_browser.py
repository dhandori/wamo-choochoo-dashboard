"""'오늘' 화면과 종목 팝업 결론의 브라우저 검사(2026-12-23). 오래 걸리는 radar_browser.py 와 나눠 동시에 돌린다."""
import re as _re
from playwright.sync_api import sync_playwright, expect
from radar_site import CLOCK, TREND, OUT, server, base

STEP_OF={'today':'today','trend':'market','ftd':'market','leaders':'sector','industries':'sector','ai':'sector','near':'stock','high':'stock','high60':'stock','movers':'stock','patterns':'stock'}
def go_tab(page,tab):
    # 2026-10-28 3단계 탭: 휴대폰은 고른 단계의 탭만 보이므로 다른 단계 탭은 단계 칸을 먼저 누른다.
    b=page.locator(f'[data-tab={tab}]')
    if not b.is_visible():page.locator(f'[data-step-go={STEP_OF[tab]}]').click()
    b.click()

with sync_playwright() as p:
    browser=p.chromium.launch()
    # 2026-12-23 '오늘' 화면: 결론은 하나이고, 추세 신호·패턴 셋업의 시장 판단과 같은 문장을 쓴다. 기존 탭은 모두 그대로 있어야 한다.
    for width in (1440,884,390):
        for market in ('KR','US','JP','TW'):
            context=browser.new_context(viewport={'width':width,'height':1000},has_touch=width<1000)
            if CLOCK:context.clock.set_fixed_time(CLOCK)
            page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
            page.route('**/*',lambda route:route.continue_() if route.request.url.startswith(base) else route.abort())
            page.goto(f'{base}/radar.html?market={market}',wait_until='networkidle')
            expect(page.locator('.td-title')).to_have_count(1)
            assert page.locator('.td-why').inner_text().strip()
            assert page.locator('.td-sec h3').all_inner_texts()==['전 거래일과 달라진 점','지켜볼 종목','강한 업종','내 종목','신호 성적']
            assert page.locator('.td-row:not(.td-hold)').count()<=5
            text=page.locator('.td').inner_text()
            assert not _re.search(r'undefined|NaN|null',text),text
            dims=page.evaluate('({scroll:document.documentElement.scrollWidth,client:document.documentElement.clientWidth})')
            assert dims['scroll']<=dims['client'],dims
            assert page.locator('[data-tab]').count()==11,'기존 탭 10개와 오늘 탭이 모두 있어야 한다'
            short=page.evaluate("async(m)=>{const v=await import('./radar/verdict.mjs');const t=await(await fetch('./wamo_trend.json')).json();return v.readMarket(t.markets[m]).short}",market)
            go_tab(page,'trend');expect(page.locator('.tr-weather-text')).to_contain_text(short)
            go_tab(page,'patterns')
            if TREND['markets'][market].get('weather'):expect(page.locator('.pt-gate')).to_contain_text(short)
            go_tab(page,'near')
            links=page.locator('.stock-link:visible')
            if links.count()>1:
                links.first.click();expect(page.locator('#detail .judge h3')).to_be_visible()
                expect(page.locator('#detail .biz p').first).to_contain_text('니다.')   # 무엇으로 돈을 버는 회사인지
                before=page.locator('#detail h2').first.inner_text()
                page.get_by_role('button',name='다음 종목').click()
                expect(page.locator('#detail h2').first).not_to_have_text(before)
                expect(page.locator('#detail .stat').first).to_be_attached()
                form=page.locator('#detail .hold-form')
                if not form.evaluate('(n)=>n.open'):form.locator('summary').click()
                form.locator('input').nth(0).fill('1,000');form.locator('input').nth(1).fill('900');form.get_by_role('button',name='담기').click()
                expect(page.locator('#detail .hold-msg')).to_contain_text('저장했습니다')
                page.keyboard.press('Escape');go_tab(page,'today')
                expect(page.locator('.td-hold')).to_have_count(1)
            page.screenshot(path=str(OUT/f'radar-today-{market}-{width}.png'),full_page=True)
            assert not errors,errors
            context.close();print('RADAR TODAY PASS',market,width)
    browser.close()
server.shutdown()
