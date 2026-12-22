"""Telegram alerts from wamo_trend.json (free; optional).

Sends one message per market per trading day, only when the repository has
TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID secrets. Without them this module does
nothing. wamo_watchlist.json lists the stocks you care about most.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
from pathlib import Path
import json
import os
import re
import urllib.parse
import urllib.request

from wamo_industry_names import group_of

STATE = 'wamo_alert_state.json'
# 2026-11-25 사용자 요청: 00:00~07:55 KST 텔레그램은 바로 보내지 않고 이 파일(data 브랜치)에 보류한다.
# wamo_claude_bot 의 scripts/tg_gate.py 가 07:55 뒤 새벽 알림 묶음을 보낼 때 이 파일을 읽어 함께 넣는다.
# (이 저장소 워크플로에는 wamo_claude_bot 에 쓸 권한이 없어 읽기 방식으로 잇는다.)
HOLD = 'wamo_tg_hold.json'
QUIET_END = (7, 55)
WATCHLIST = 'wamo_watchlist.json'
LIGHT = {'GREEN': '🟢', 'YELLOW': '🟡', 'RED': '🔴', 'UNKNOWN': '⚪'}
TITLE = {'KR': '한국장', 'US': '미국장', 'JP': '일본장', 'TW': '대만장'}
# Same words as the radar's FTD tab (radar/ftd-model.mjs PHASES).
FTD_PHASE = {'OUTSIDE': '하락장 아님', 'CORRECTION': '하락장', 'RALLY': '반등 시도 중',
             'LATE': '반등 시도 중 · 늦은 구간', 'CONFIRMED': 'FTD 나옴 · 상승 전환 신호',
             'PRESSURE': 'FTD 흔들림 · 경고', 'UNAVAILABLE': '판단 보류'}
FTD_FRESH_SESSIONS = 3  # only alert on an FTD from the last few sessions (catch-up after a failed run)


def read_json(path, default):
    try:
        return json.loads(Path(path).read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return default


def site_url():
    if os.getenv('WAMO_SITE_URL'):
        return os.environ['WAMO_SITE_URL'].rstrip('/') + '/'
    owner, _, repo = (os.getenv('GITHUB_REPOSITORY') or 'dhandori/wamo-choochoo-dashboard').partition('/')
    return f'https://{owner}.github.io/{repo}/'


def watch_symbols(watchlist, market):
    items = watchlist.get(market) if isinstance(watchlist, dict) else None
    return {str(x).strip().upper() for x in items or [] if str(x).strip()}


# 알림에 실을 RS선 후보: 주가가 고점에서 멀면 지수가 더 빠져서 RS선만 오른 것일 수 있어 뺀다(2026-12-22 사용자 요청)
RS_PICK = {'maxFromHigh': 15, 'minRs': 80, 'stage': 2}
US_SUFFIX = re.compile(r'\s+(?:Class [A-Z]\b.*|(?:Common|Ordinary|Capital) (?:Stock|Shares?)\b.*|American Depositary\b.*|'
                       r'Depositary (?:Shares|Receipts)\b.*|ADSs?\b.*|ADRs?\b.*|New York Registry\b.*)$', re.I)
US_CORP = re.compile(r',?\s+(?:Inc|Corp|Corporation|Incorporated|Company|Co|Ltd|Limited|plc|N\.?V|S\.?A|(?:Holdings?|Group)(?= (?:Inc|Corp|Ltd|plc)))\.?$', re.I)


def short_name(market, item):
    """미국 이름에서 주식 종류와 회사 꼬리말을 떼고 티커를 붙인다. 한국 이름은 그대로 쓴다."""
    name = str(item.get('name') or item['symbol'])
    if market != 'US':
        return name
    name = re.sub(r'\s*\((?:The|DE)\)', '', name)
    name = re.sub(r'\s+(?:and|&)$', '', US_CORP.sub('', US_SUFFIX.sub('', name)).strip()) or item['symbol']
    return f"{name}({item['symbol']})"


def weather_reasons(w):
    """날씨를 가른 이유만 적는다. 항목마다 붙은 행동 조언은 맨 위 판단과 어긋날 수 있어 뺀다."""
    out = []
    for score, mark in ((-1, '▼'), (1, '▲')):
        for f in w.get('factors') or []:
            if f.get('score') == score:
                text = re.sub(r'\([+-][\d.]+%\)', '', re.split(r'\.\s', f['text'])[0]).strip().rstrip('.')
                out.append(f"{mark} {f['label']}: {text}" if f.get('label') else f'{mark} {text}')
    return out


def ftd_lines(block):
    """지수마다 FTD 단계와 그 뜻. 같은 단계인 지수는 한 줄로 묶는다."""
    groups = {}
    for idx in (block.get('ftd') or {}).get('indexes', []):
        phase = idx.get('phase')
        if idx.get('status') != 'OK' or phase == 'OUTSIDE':
            continue
        name = idx.get('label', idx.get('symbol', '지수'))
        head, ev = FTD_PHASE.get(phase, phase), idx.get('ftd') or {}
        if phase in ('RALLY', 'LATE') and idx.get('rally'):
            head += f" (Day {idx['rally']['day']})"
        elif phase == 'CONFIRMED' and ev:
            head += ' (잠정 · 거래량 확정 전)' if volume_estimate(idx, ev) else ''
            name += f"({ev['date'][5:].replace('-', '/')})" if ev.get('date') else ''
        groups.setdefault((phase, head), []).append(name)
    meaning = {'RALLY': '아직 상승 전환 신호가 없어 새로 사기에는 이릅니다.',
               'LATE': '아직 상승 전환 신호가 없고, 이제 나와도 늦은 신호라 힘이 약한 편입니다.',
               'CORRECTION': '반등 첫날도 아직 나오지 않았습니다.',
               'PRESSURE': '상승 전환 신호가 약해져서 새로 사기보다 지켜볼 때입니다.'}
    weak = (block.get('weather') or {}).get('level') in ('RED', 'YELLOW')
    out = []
    for (phase, head), names in groups.items():
        text = meaning.get(phase, '')
        if phase == 'CONFIRMED':
            text = '신호는 나왔지만 시장 날씨가 아직 좋지 않아, 산다면 시험 매수 정도가 어울립니다.' if weak else ''
        out.append(f"FTD 상태 · {', '.join(names)}: {head}" + (f". {text}" if text else ''))
    return out


def next_check(block):
    """다음 거래일에 볼 것 한 줄. 정해진 조건과 가격만 적는다."""
    idx = [x for x in (block.get('ftd') or {}).get('indexes', []) if x.get('status') == 'OK']
    name = lambda x: x.get('label', x.get('symbol', '지수'))
    waiting = [x for x in idx if x.get('phase') in ('RALLY', 'LATE')]
    if waiting:
        gain = (waiting[0].get('policy') or {}).get('gainPct', 1.7)
        lows = ', '.join(f"{name(x)} {x['bottom']:,.0f}" for x in waiting if x.get('bottom'))
        return (f"👀 다음 확인: 지수가 하루 {gain}% 이상 오르고 거래량도 전날보다 늘면 상승 전환 신호(FTD)입니다."
                + (f" 반대로 장중에 {lows} 아래로 내려가면 이번 반등은 무효입니다." if lows else ''))
    held = [x for x in idx if x.get('phase') in ('CONFIRMED', 'PRESSURE') and (x.get('ftd') or {}).get('low')]
    if held:
        lows = ', '.join(f"{name(x)} {x['ftd']['low']:,.0f}" + (f"(지금 {x['latest']['close']:,.0f})" if (x.get('latest') or {}).get('close') else '')
                         for x in held)
        return f"👀 다음 확인: FTD가 나온 날의 저가를 지키는지 봅니다. {lows} 아래로 마감하면 신호가 약해진 것으로 봅니다."
    return None


def by_industry(market, items, tell):
    """큰 업종으로 묶어 한 줄씩. 종목이 많은 업종부터 적는다."""
    groups = {}
    for x in items:
        groups.setdefault(group_of(market, x['industry']) if x.get('industry') else '업종 없음', []).append(x)
    return [f"· {k}: " + ', '.join(tell(x) for x in v) for k, v in sorted(groups.items(), key=lambda g: -len(g[1]))]


def rs_picks(block):
    """(RS선만 먼저 신고가인 종목, RS선과 주가가 함께 고점인 종목). 고점에 가까운 순."""
    ok = [x for x in (block.get('rsLeaders') or {}).get('items', [])
          if x.get('highDistancePct') is not None and x['highDistancePct'] <= RS_PICK['maxFromHigh']
          and (x.get('rs') or 0) >= RS_PICK['minRs'] and x.get('stage') == RS_PICK['stage']]
    ok.sort(key=lambda x: x['highDistancePct'])
    first = [x for x in ok if x.get('leading')]
    both = [x for x in ok if not x.get('leading') and x.get('rsHighDaysAgo') == 0 and x['highDistancePct'] <= 1]
    return first[:10], both[:8]


def compose(market, block, watchlist):
    w = block.get('weather') or {}
    lines = [f"📊 WAMO {TITLE[market]} 추세 알림 · {block.get('asOf')} 종가", '',
             f"시장 날씨: {LIGHT.get(w.get('level'), '⚪')} {w.get('label', '판단 보류')}",
             w.get('advice', '')]
    lines.extend(weather_reasons(w))
    lines.extend(ftd_lines(block))

    industries = [x for x in ((block.get('leadership') or {}).get('industries') or {}).get('items', [])
                  if (x.get('above50Pct') or 0) >= 50][:4]
    if industries:
        lines += ['', '🧭 강한 업종 (RS 순위, 절반 넘게 50일선 위)',
                  '· ' + ', '.join(f"{x['label']} {x['rank']}위" + (f"(한 주 새 {x['rankChange5']}계단 상승)" if (x.get('rankChange5') or 0) >= 3 else '')
                                   for x in industries)]

    first, both = rs_picks(block)
    if first:
        lines += ['', '🚀 RS선이 주가보다 먼저 신고가를 낸 종목',
                  'RS선은 주가를 지수로 나눈 선이라, 지수가 밀릴 때 잘 버틴 종목에서 먼저 오릅니다. 지금 바로 사라는 신호는 아니고, 주가가 고점을 넘는 날 먼저 볼 명단입니다. 숫자는 고점까지 남은 폭입니다.',
                  *by_industry(market, first, lambda x: f"{short_name(market, x)} {x['highDistancePct']:.1f}%")]
    if both:
        lines += ['', '✅ RS선과 주가가 함께 고점에 온 종목',
                  '지수보다 강하고 주가도 고점까지 올라온 종목입니다. 거래량이 늘었는지와 50일선에서 너무 멀지 않은지를 차트에서 확인하면 됩니다.',
                  *by_industry(market, both, lambda x: short_name(market, x))]

    watch = watch_symbols(watchlist, market)
    if watch:
        notes = []
        for item in (block.get('sellWarnings') or {}).get('items', []):
            if item['symbol'].upper() in watch:
                notes.append(f"⚠️ {short_name(market, item)}: {', '.join(r['label'] for r in item['reasons'])}")
        for item in (block.get('rsLeaders') or {}).get('items', []):
            if item['symbol'].upper() in watch:
                far = f", 고점까지 {item['highDistancePct']:.1f}%" if item.get('leading') and item.get('highDistancePct') is not None else ''
                notes.append(f"🚀 {short_name(market, item)}: RS선 신고가" + (f" (주가보다 먼저{far})" if item.get('leading') else ''))
        for item in (block.get('earnings') or {}).get('upcoming', []):
            if item['symbol'].upper() in watch and item['daysUntil'] <= 5:
                notes.append(f"📅 {short_name(market, item)}: 실적발표 D-{item['daysUntil']} ({item['date']} {item['time']})")
        lines += ['', '⭐ 관심 종목', *(notes or ['· 오늘은 특별한 신호가 없습니다.'])]

    strong = [x for x in (block.get('sellWarnings') or {}).get('items', []) if x.get('severity') == 'HIGH'][:5]
    if strong:
        lines += ['', '⚠️ 추세가 크게 꺾인 종목 (들고 있다면 손절선부터 확인)']
        lines += [f"· {short_name(market, x)}: {', '.join(r['label'] for r in x['reasons'][:2])}" for x in strong]

    soon = [x for x in (block.get('earnings') or {}).get('upcoming', []) if x['daysUntil'] <= 3 and x.get('inTrend')][:6]
    if soon:
        lines += ['', '📅 3일 안에 실적발표 (추세 종목)']
        lines += [f"· {short_name(market, x)}: D-{x['daysUntil']} {x['time']}" for x in soon]

    check = next_check(block)
    lines += ['', *([check] if check else []), f"자세히 보기: {site_url()}radar.html?market={market}&tab=trend"]
    return '\n'.join(line for line in lines if line is not None)[:4000]


def fresh_ftds(market, block):
    """[(key, index, event)] for FTD events in the last few sessions of each index."""
    found = []
    for idx in (block.get('ftd') or {}).get('indexes', []):
        if idx.get('status') not in ('OK', 'STALE'):
            continue
        recent = {r.get('date') for r in (idx.get('series') or [])[-FTD_FRESH_SESSIONS:]}
        for ev in idx.get('events') or []:
            if ev.get('type') == 'FTD' and ev.get('date') in recent:
                found.append((f"{market}:{idx.get('symbol')}:{ev['date']}", idx, ev))
    return found


def volume_estimate(idx, ev):
    """The FTD rests on an estimated volume: today's Yahoo volume is still the first (preliminary)
    figure and, as observed, it is NOT above yesterday's final volume. The model scales it by
    yesterday's own revision factor (wamo_ftd.same_basis_latest), so the FTD may still disappear
    once today's volume is final. Returns (raw ratio, scale) or None when nothing is estimated."""
    p = idx.get('volumePrelim') or {}
    scale, ratio = p.get('scale'), ev.get('volumeRatio')
    if p.get('date') != ev.get('date') or not scale or not ratio:
        return None
    raw = ratio / scale
    return (raw, scale) if raw <= 1 else None


def compose_ftd(market, idx, ev):
    q = sum(1 for ok in (not ev.get('late'), (ev.get('changePct') or 0) >= 2.0,
                         (ev.get('volumeVsAvg') or 0) > 1) if ok)
    name = idx.get('label') or idx.get('symbol')
    est = volume_estimate(idx, ev)
    if est:
        raw, scale = est
        lines = [f"🟠 잠정 FTD · {TITLE.get(market, market)} {name} · {ev['date']} 종가 (거래량 확정 전)",
                 f"반등 {ev.get('rallyDay')}일째에 {ev.get('changePct', 0):.2f}% 올라 상승률 조건은 채웠습니다.",
                 f"거래량은 아직 확정 전이고, 지금 숫자로는 전일의 {raw:.2f}배라 전일보다 많지 않습니다. "
                 f"전날 거래량이 확정되며 늘어난 비율({scale:.2f}배)만큼 오늘도 늘면 전일의 {ev.get('volumeRatio', 0):.2f}배가 됩니다.",
                 '거래량이 확정되면 FTD가 맞는지 다시 알려 드리겠습니다.']
    else:
        lines = [f"🚨 FTD 발생 · {TITLE.get(market, market)} {name} · {ev['date']} 종가",
                 f"반등 {ev.get('rallyDay')}일째에 {ev.get('changePct', 0):.2f}% 올랐고, 거래량은 전일의 {ev.get('volumeRatio', 0):.2f}배였습니다."]
    if ev.get('volumeVsAvg'):
        lines.append(f"50일 평균 거래량의 {ev['volumeVsAvg']:.2f}배")
    lines.append(f"신호 품질 {q}/3" + (" · 늦은 FTD(반등 8일째 이후)" if ev.get('late') else ''))
    lines.append('')
    lines.append('하락장이 끝나고 오름세로 돌아설 수 있다는 첫 신호입니다. 보통은 총자금 10% 안에서 시험 매수부터 합니다.')
    if ev.get('low'):
        lines.append(f"FTD 당일 저가 {ev['low']:,.2f} 아래로 마감하면 신호가 약해진 것으로 봅니다.")
    lines.append('WAMO 고정 규칙으로 잡은 참고 신호이고, 주가가 오른다고 보장하지는 않습니다.')
    lines.append('')
    lines.append(f"자세히 보기: {site_url()}radar.html?market={market}&tab=ftd")
    return '\n'.join(lines)[:4000]


def ftd_followups(market, block, sent_keys, provisional, closed):
    """Messages for FTDs already alerted: confirmed once the volume is final, or withdrawn when the
    model no longer finds the FTD on that day. Returns [(key, kind, text)]."""
    out = []
    for idx in (block.get('ftd') or {}).get('indexes', []):
        if idx.get('status') not in ('OK', 'STALE'):
            continue
        sym = idx.get('symbol')
        recent = [r.get('date') for r in (idx.get('series') or [])[-FTD_FRESH_SESSIONS:]]
        ftd_by_date = {ev.get('date'): ev for ev in idx.get('events') or [] if ev.get('type') == 'FTD'}
        name = idx.get('label') or sym
        for key in sent_keys:
            m, _, rest = key.partition(':')
            s, _, day = rest.rpartition(':')
            if m != market or s != sym or key in closed or day not in recent:
                continue
            ev = ftd_by_date.get(day)
            if ev is None:
                out.append((key, 'withdrawn', '\n'.join([
                    f"↩️ FTD 취소 · {TITLE.get(market, market)} {name} · {day}",
                    f"{day[5:].replace('-', '/')}에 보낸 FTD 알림을 취소합니다. 다시 계산해 보니 이날은 FTD 조건을 채우지 못했습니다(거래량 확정 또는 판정 기준 변경).",
                    '아직 반등 시도 중이라 다음 FTD를 기다려야 합니다.',
                    '',
                    f"자세히 보기: {site_url()}radar.html?market={market}&tab=ftd"])[:4000]))
            elif ev is not None and key in provisional and not volume_estimate(idx, ev):
                out.append((key, 'confirmed', '\n'.join([
                    f"✅ FTD 확정 · {TITLE.get(market, market)} {name} · {day}",
                    f"거래량이 확정됐습니다. {day[5:].replace('-', '/')} 거래량은 전일의 {ev.get('volumeRatio', 0):.2f}배로, 잠정으로 알려 드린 FTD가 맞습니다.",
                    '',
                    f"자세히 보기: {site_url()}radar.html?market={market}&tab=ftd"])[:4000]))
    return out


def is_quiet(now=None):
    now = now or datetime.now(timezone.utc)
    k = now.astimezone(timezone(timedelta(hours=9)))
    return (k.hour, k.minute) < QUIET_END


def hold(text, source='dashboard', root=None, now=None):
    """새벽 알림을 보류 파일에 쌓는다. 같은 글은 한 번만 넣고 최근 40건만 남긴다."""
    now = now or datetime.now(timezone.utc)
    path = Path(root or Path(__file__).resolve().parent) / HOLD
    data = read_json(path, {'items': []})
    items = data.get('items') if isinstance(data, dict) else []
    items = items if isinstance(items, list) else []
    k = now.astimezone(timezone(timedelta(hours=9)))
    item_id = hashlib.sha1(f"{k:%Y-%m-%d}|{text}".encode('utf-8')).hexdigest()[:12]
    if not any(x.get('id') == item_id for x in items):
        items.append({'id': item_id, 'at': k.strftime('%Y-%m-%d %H:%M'), 'source': source, 'text': text})
    path.write_text(json.dumps({'items': items[-40:]}, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print(f'새벽({k:%H:%M} KST)이라 텔레그램을 보류합니다 · 07:55 뒤 새벽 알림 묶음으로 나갑니다', flush=True)


def telegram_send(token, chat_id, text, opener=None, source='dashboard'):
    """opener 를 넘긴 시험 호출과 WAMO_TG_GATE_OFF=1 일 때는 새벽에도 바로 보낸다."""
    if opener is None and not os.environ.get('WAMO_TG_GATE_OFF') and is_quiet():
        hold(text, source)
        return
    body = urllib.parse.urlencode({'chat_id': chat_id, 'text': text,
                                   'disable_web_page_preview': 'true'}).encode()
    req = urllib.request.Request(f'https://api.telegram.org/bot{token}/sendMessage', data=body,
                                 headers={'Content-Type': 'application/x-www-form-urlencoded'})
    with (opener or urllib.request.urlopen)(req, timeout=15) as resp:
        data = json.loads(resp.read().decode('utf-8'))
    if not data.get('ok'):
        raise RuntimeError('telegram rejected')


def send_for_markets(root, markets, sender=telegram_send, env=None):
    """Return files to publish (the dedupe state) when something was sent."""
    env = env if env is not None else os.environ
    token, chat = env.get('TELEGRAM_BOT_TOKEN'), env.get('TELEGRAM_CHAT_ID')
    if not token or not chat:
        print('텔레그램 알림 꺼짐 · TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID 비밀값 없음', flush=True)
        return []
    root = Path(root)
    trend = read_json(root / 'wamo_trend.json', {}).get('markets', {})
    watchlist = read_json(root / WATCHLIST, {})
    state = read_json(root / STATE, {'sent': {}})
    sent_any = False
    ftd_sent = state.setdefault('ftdSent', [])
    provisional = state.setdefault('ftdProvisional', [])   # alerted as 잠정 (volume estimated)
    closed = state.setdefault('ftdClosed', [])             # confirmed or withdrawn already told
    for market in markets:
        block = trend.get(market) or {}
        for key, kind, text in ftd_followups(market, block, list(ftd_sent), provisional, closed):
            try:
                sender(token, chat, text)
                closed.append(key)
                del closed[:-50]
                if key in provisional:
                    provisional.remove(key)
                state['updatedAt'] = datetime.now(timezone.utc).isoformat()
                sent_any = True
                print(f'텔레그램 FTD {"확정" if kind == "confirmed" else "취소"} 알림 전송 · {key}', flush=True)
            except Exception as exc:  # noqa: BLE001 - never print the token
                print(f'텔레그램 FTD 후속 알림 실패 · {key}: {type(exc).__name__}', flush=True)
        for key, idx, ev in fresh_ftds(market, block):
            if key in ftd_sent:
                continue
            try:
                sender(token, chat, compose_ftd(market, idx, ev))
                ftd_sent.append(key)
                del ftd_sent[:-50]
                if volume_estimate(idx, ev):
                    provisional.append(key)
                    del provisional[:-20]
                state['updatedAt'] = datetime.now(timezone.utc).isoformat()
                sent_any = True
                print(f'텔레그램 FTD 알림 전송 · {key}', flush=True)
            except Exception as exc:  # noqa: BLE001 - never print the token
                print(f'텔레그램 FTD 알림 실패 · {key}: {type(exc).__name__}', flush=True)
    for market in markets:
        block = trend.get(market)
        if not block or market not in ('KR', 'US') or state['sent'].get(market) == block.get('asOf'):
            continue
        try:
            sender(token, chat, compose(market, block, watchlist))
            state['sent'][market] = block.get('asOf')
            state['updatedAt'] = datetime.now(timezone.utc).isoformat()
            sent_any = True
            print(f'텔레그램 알림 전송 · {market} {block.get("asOf")}', flush=True)
        except Exception as exc:  # noqa: BLE001 - never print the token
            print(f'텔레그램 알림 실패 · {market}: {type(exc).__name__}', flush=True)
    if not sent_any:
        return []
    (root / STATE).write_text(json.dumps(state, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    return [STATE] + ([HOLD] if (root / HOLD).exists() else [])   # 새벽 보류분도 함께 올린다


if __name__ == '__main__':
    import sys
    root = Path(__file__).resolve().parent
    if '--preview' in sys.argv:
        trend = read_json(root / 'wamo_trend.json', {}).get('markets', {})
        for m, block in trend.items():
            print(compose(m, block, read_json(root / WATCHLIST, {})))
            print('-' * 40)
    else:
        send_for_markets(root, ['KR', 'US'])
