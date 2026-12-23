// 오늘의 결론 하나. '오늘' 화면, 시장 날씨 띠, 패턴 셋업의 시장 판단이 모두 이 판단을 읽는다.
// 예전에는 칸마다 따로 조언을 적어서 '현금 비중 확대'와 '평소대로 매매합니다'가 한 화면에 같이 나왔다(2026-12-23).
// 원칙(2026-12-23 사용자 결정): 시장 날씨가 나빠도 FTD가 나와 있으면 총자금의 10% 안에서만 시험 매수한다.
const num = v => typeof v === 'number' && Number.isFinite(v);
const KO = { KOSPI: '코스피', KOSDAQ: '코스닥', KOSPI200: '코스피200' };
export const indexName = label => KO[label] || label || '지수';
/** 받침에 맞는 조사. 숫자로 끝나면 읽는 소리로 고른다(500 → 오백은, 225 → 이백이십오는). */
export function josa(word, withBatchim, without) {
  const c = String(word).trim().replace(/[)\]'"]+$/, '').at(-1) || '';
  let has = false;
  if (/[0-9]/.test(c)) has = '013678'.includes(c);
  else if (c >= '가' && c <= '힣') has = (c.charCodeAt(0) - 0xac00) % 28 > 0;
  else has = /[lmnLMNR]/.test(c);
  return `${word}${has ? withBatchim : without}`;
}
const level = v => v.toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const koDate = d => d ? `${+d.slice(5, 7)}월 ${+d.slice(8, 10)}일` : '';
const join = names => names.length > 1 ? `${josa(names[0], '과', '와')} ${names.slice(1).join(', ')}` : names[0] || '';

/** 지수별 단계를 하나로. 두 지수 가운데 하나라도 FTD가 살아 있으면 FTD가 나온 것으로 본다. */
function ftdState(indexes) {
  const by = p => indexes.filter(x => p.includes(x.phase));
  if (!indexes.length) return 'NONE';
  if (by(['CONFIRMED']).length) return 'CONFIRMED';
  if (by(['PRESSURE']).length) return 'PRESSURE';
  if (by(['RALLY', 'LATE', 'CORRECTION', 'EXPIRED']).length === indexes.length) return 'WAIT';
  return 'OUTSIDE';
}

const TITLE = {
  TRIAL: ['총자금의 10% 안에서만 시험 매수합니다', 'mid'],
  PRESSURE: ['더 사지 않고 시험 매수한 종목만 지켜봅니다', 'bad'],
  WAIT: ['새로 사지 않고 FTD를 기다립니다', 'bad'],
  HOLD: ['새로 사기보다 들고 있는 종목부터 지킵니다', 'bad'],
  CAREFUL: ['확실한 종목만 조금씩 삽니다', 'mid'],
  START: ['돌파 종목을 총자금의 10%까지만 사 봅니다', 'good'],
  GO: ['신고가를 돌파하는 종목을 적극적으로 찾아봅니다', 'good'],
  UNKNOWN: ['시장 자료가 들어오면 판단합니다', 'none'],
};
// 날씨 띠와 패턴 셋업에 들어가는 한 줄.
const SHORT = {
  TRIAL: '시장은 아직 약하지만 FTD가 나왔으니, 사더라도 총자금의 10% 안에서만 시험 매수합니다.',
  PRESSURE: 'FTD가 나온 뒤 시장이 다시 약해져서, 더 사지 않고 시험 매수한 종목만 지켜봅니다.',
  WAIT: '아직 FTD가 나오지 않아서 새로 사지 않고, 강한 종목을 골라 두고 기다립니다.',
  HOLD: '시장이 약해서 새로 사기보다 들고 있는 종목의 손절선부터 챙기는 편이 낫습니다.',
  CAREFUL: '좋은 신호와 나쁜 신호가 섞여 있어서, 사더라도 확실한 종목만 조금씩 사는 편이 낫습니다.',
  START: '시장이 좋아졌고 FTD도 나왔습니다. 처음에는 총자금의 10%까지만 사고, 선도주가 더 나오면 비중을 늘립니다.',
  GO: '시장이 받쳐 주고 있어서 신고가를 돌파하는 종목을 적극적으로 찾아봐도 됩니다.',
  UNKNOWN: '시장 자료가 아직 들어오지 않아서, 종목만 보고 매수를 정하지 않습니다.',
};
/** 새로 사도 되는 날인가(종목 팝업의 결론이 쓴다). */
export const canBuy = key => ['TRIAL', 'CAREFUL', 'START', 'GO'].includes(key);

function pick(weather, ftd, emerged) {
  if (!['GREEN', 'YELLOW', 'RED'].includes(weather)) return 'UNKNOWN';
  if (ftd === 'PRESSURE' || ftd === 'WAIT') return ftd;
  if (ftd === 'CONFIRMED') return weather !== 'GREEN' ? 'TRIAL' : emerged ? 'GO' : 'START';
  return { GREEN: 'GO', YELLOW: 'CAREFUL', RED: 'HOLD' }[weather];
}

/** 지수가 이동평균선 어디에 있는지 한 문장. 두 지수가 같으면 묶고 다르면 나눠 쓴다. */
function trendSentence(idx) {
  if (!idx.length) return '';
  const place = i => i.aboveMa200 === false ? 'LOW' : i.aboveMa50 === false ? 'DIP' : 'UP';
  const names = idx.map(i => indexName(i.label)), places = idx.map(place), all = names.length > 1 ? ' 모두' : '';
  if (new Set(places).size === 1) {
    const who = josa(join(names), '이', '가') + all, falling = idx.every(i => i.ma50Dir === 'down');
    if (places[0] === 'LOW') return `${who} 200일선 아래에 있고, ${falling ? '50일선도 계속 내려가고 있습니다' : '50일선은 이제 내려가지 않습니다'}.`;
    if (places[0] === 'DIP') return `${who} 50일선 아래로 내려왔지만 200일선은 지키고 있습니다.`;
    return `${who} 50일선과 200일선 위에서 움직이고 있습니다.`;
  }
  const tell = { LOW: ['200일선 아래로 내려갔고', '200일선 아래로 내려갔습니다'], DIP: ['50일선 아래로 내려왔고', '50일선 아래로 내려왔습니다'], UP: ['50일선과 200일선을 모두 지키고 있고', '50일선과 200일선을 모두 지키고 있습니다'] };
  return idx.map((i, k) => `${josa(names[k], '은', '는')} ${tell[places[k]][k === idx.length - 1 ? 1 : 0]}`).join(', ') + '.';
}

function ftdSentence(key, fresh, e, alone) {
  const on = fresh.filter(x => ['CONFIRMED', 'PRESSURE'].includes(x.phase) && x.ftd?.date);
  if (on.length) {
    const days = new Set(on.map(x => x.ftd.date));
    const when = days.size === 1 ? `${koDate(on[0].ftd.date)}에 ${join(on.map(x => indexName(x.label)))}에서 FTD가 나왔`
      : `${on.map(x => `${josa(indexName(x.label), '은', '는')} ${koDate(x.ftd.date)}`).join(', ')}에 FTD가 나왔`;
    if (key === 'PRESSURE') {
      const low = on.filter(x => num(x.ftd.low) && num(x.latest?.close) && x.latest.close < x.ftd.low);
      return `${when}지만, ${low.length ? `${josa(join(low.map(x => indexName(x.label))), '이', '가')} FTD가 나온 날의 저가보다 낮게 마감했습니다` : '그 뒤로 분산일이 쌓이고 있습니다'}.`;
    }
    if (!e?.ftd || !num(e.count) || !num(e.need)) return `${when}습니다.`;
    if (e.status === 'CONFIRMED') return `${when}고, 그 뒤로 선도주 ${e.count}종목이 신고가를 돌파해 기준인 ${e.need}종목을 넘겼습니다.`;
    if (e.status === 'WATCHING') return `${when}습니다. 선도주가 ${e.need}종목 넘게 신고가를 돌파해야 믿을 만한데, 지금까지 ${e.count}종목이 돌파했습니다.`;
    return `${when}지만, 신고가를 돌파한 선도주가 ${e.count}종목에 그쳐 기준인 ${e.need}종목을 채우지 못했습니다.`;
  }
  const rally = fresh.filter(x => ['RALLY', 'LATE'].includes(x.phase) && x.rally?.day);
  if (rally.length) {
    const same = rally.length > 1 && rally.every(x => x.rally.day === rally[0].rally.day);
    // 지수가 하나뿐인 시장(일본·대만)은 바로 앞 문장에서 이름을 말했으니 되풀이하지 않는다.
    const who = same ? '두 지수 모두 반등을' : alone ? '반등을' : `${josa(indexName(rally[0].label), '이', '가')} 반등을`;
    return `${who} 시작한 지 ${rally[0].rally.day}거래일째지만 아직 FTD가 나오지 않았습니다.`;
  }
  if (fresh.length && fresh.every(x => x.phase === 'CORRECTION')) return '아직 반등 첫날도 나오지 않았습니다.';
  return '';
}

function tradeSentence(w, idx) {
  const factor = k => (w.factors || []).find(f => f.key === k)?.score, out = [];
  if (factor('distribution') === -1) {
    const worst = idx.filter(x => x.dist?.status === 'OK').sort((a, b) => b.dist.count - a.dist.count)[0];
    if (worst) out.push(`${indexName(worst.label)}에서는 최근 25거래일 동안 분산일이 ${worst.dist.count}번이나 나왔습니다.`);
  }
  const br = w.breadth;
  if (br?.status === 'OK' && num(br.above50Pct) && factor('breadth')) {
    const p = Math.round(br.above50Pct);
    out.push(factor('breadth') < 0 ? `50일선을 지키는 종목도 ${p}%밖에 되지 않습니다.` : `50일선을 지키는 종목도 ${p}%로 많은 편입니다.`);
  }
  return out;
}

/** 무엇이 바뀌면 판단도 바뀌는지. 정해 둔 조건과 가격만 적는다. */
function turns(key, idx, fresh, e) {
  const names = list => list.map(x => indexName(x.label));
  const goodHead = ['TRIAL', 'CAREFUL', 'START'].includes(key) ? '비중을 더 늘리려면' : key === 'GO' ? '계속 사려면' : '매수를 다시 검토하려면';
  const under = idx.filter(i => i.aboveMa50 === false && num(i.ma50)), under200 = idx.filter(i => i.aboveMa50 && i.aboveMa200 === false && num(i.ma200));
  const back = under.length ? `${josa(indexName(under[0].label), '이', '가')} 종가로 50일선(${level(under[0].ma50)}) 위로 올라서` : under200.length ? `${josa(indexName(under200[0].label), '이', '가')} 종가로 200일선(${level(under200[0].ma200)}) 위로 올라서` : '';
  let good, risk = '';
  const rally = fresh.filter(x => x.rally && num(x.rally.low)), held = fresh.filter(x => ['CONFIRMED', 'PRESSURE'].includes(x.phase) && num(x.ftd?.low));
  if (key === 'WAIT') {
    const gain = fresh[0]?.policy?.gainPct ?? 1.7, who = names(rally);
    if (who.length) {
      const early = rally.every(x => x.rally.day < 3) ? '반등 4거래일째부터 ' : '';
      const either = who.length > 1 ? `${josa(who[0], '이나', '나')} ${who.slice(1).join(', ')}` : who[0];
      good = `${josa(either, '이', '가')} ${early}거래량을 늘리면서 하루 ${gain}% 이상 올라 FTD가 나와야 합니다.`;
      risk = rally.map(x => `${josa(indexName(x.label), '은', '는')} ${level(x.rally.low)}`).join(', ') + ' 아래로 장중에 내려가면 반등 일수를 처음부터 다시 셉니다.';
    } else {
      good = `지수가 반등을 시작하고, 4거래일째부터 거래량을 늘리면서 하루 ${gain}% 이상 올라 FTD가 나와야 합니다.`;
      risk = '지수가 저점을 계속 낮추면 FTD를 기다리는 시간도 그만큼 길어집니다.';
    }
  } else if (held.length) {
    const more = e?.status === 'CONFIRMED' ? '신고가를 돌파한 선도주들이 손절선 위에서 버텨야 합니다.' : '신고가를 돌파하는 선도주도 늘어나야 합니다.';
    good = back ? `${back}고, ${more}` : more;
    // 지금 값에서 가장 가까운 지수부터 적는다.
    const near = held.filter(x => num(x.latest?.close)).sort((a, b) => a.latest.close / a.ftd.low - b.latest.close / b.ftd.low)[0] || held[0];
    const nm = josa(indexName(near.label), '이', '가'), broke = near.latest?.close < near.ftd.low;
    risk = `${nm} ${broke ? '' : `${level(near.ftd.low)} 아래로 마감하면 FTD가 흔들리고, `}${num(near.rally?.low) ? `장중에 ${level(near.rally.low)} 아래로 내려가면 FTD가 무효가 됩니다.` : ''}`.replace(/고, $/, '기 시작합니다.');
  } else {
    good = back ? `${back}고, 50일선을 지키는 종목도 60%를 넘어야 합니다.` : '산 종목이 손절선 위에서 버티고, 신고가를 돌파하는 종목도 계속 나와야 합니다.';
    const guard = idx.filter(i => i.aboveMa50 && num(i.ma50)).sort((a, b) => a.close / a.ma50 - b.close / b.ma50)[0], guard200 = idx.filter(i => i.aboveMa200 && num(i.ma200))[0];
    risk = guard ? `${josa(indexName(guard.label), '이', '가')} 50일선(${level(guard.ma50)}) 아래로 마감하면 새로 사는 양부터 줄입니다.`
      : guard200 ? `${josa(indexName(guard200.label), '이', '가')} 200일선(${level(guard200.ma200)}) 아래로 마감하면 현금을 더 늘립니다.` : '지수가 저점을 더 낮추면 손절선에 가까운 종목부터 정리합니다.';
  }
  return { good: { head: goodHead, text: good }, risk: { head: '이러면 더 조심합니다', text: risk } };
}

export function readMarket(block) {
  const w = block?.weather;
  if (!w) return { key: 'UNKNOWN', title: TITLE.UNKNOWN[0], tone: 'none', short: SHORT.UNKNOWN, why: [], turns: null, asOf: null };
  const all = block.ftd?.indexes || [];
  const now = all.filter(x => x.status === 'OK' && x.asOf === block.asOf), e = block.leadership?.emergence;
  // 지수 거래량이 하루 늦게 들어오는 날이 있다(일본·대만). 그때는 마지막 단계를 쓰되, 살 이유로는 쓰지 않고 조심할 이유로만 쓴다.
  const late = !now.length, fresh = late ? all.filter(x => ['OK', 'STALE'].includes(x.status) && x.phase && x.asOf) : now;
  let state = ftdState(fresh);
  if (late && state === 'CONFIRMED' && w.level === 'RED') state = 'NONE';
  const key = pick(w.level, state, !late && e?.status === 'CONFIRMED');
  const idx = [block.index && { ...block.index, dist: w.distribution }, block.index2 && { ...block.index2, dist: block.index2.distribution }].filter(i => i && !i.synthetic);
  const why = [trendSentence(idx), ftdSentence(key, fresh, e, idx.length === 1), ...(fresh.some(x => ['CONFIRMED', 'PRESSURE'].includes(x.phase)) ? [] : tradeSentence(w, idx))].filter(Boolean);
  if (late && fresh.length) why.push(`지수 거래량이 아직 들어오지 않아 FTD는 ${koDate(fresh[0].asOf)} 자료로 판단했습니다.`);
  else if (late && all.length) why.push('지수 자료가 들어오지 않아 FTD는 다음 갱신 때 다시 확인합니다.');
  return { key, title: TITLE[key][0], tone: TITLE[key][1], short: SHORT[key], why, turns: key === 'UNKNOWN' ? null : turns(key, idx, fresh, e), asOf: block.asOf };
}
