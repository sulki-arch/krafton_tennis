// 매주 월요일 주간 일정 요약 → Slack Incoming Webhook
// 실행: SLACK_BOT_TOKEN=... SLACK_CHANNEL=C0123... (또는 SLACK_WEBHOOK_URL=...) node scripts/weekly-summary.js [--dry] [--from=YYYY-MM-DD]
const DB = 'https://krafton-tennis-default-rtdb.asia-southeast1.firebasedatabase.app';
const APP_URL = 'https://krafton-tennis.web.app/krafton_tennis/';
const DEFAULT_MAX = { personal: 8 };   // 정원이 DB에 없는 카테고리(정기코트)의 기본 정원
const OWNER_SLACK_ID = 'U031VHU3ALX';  // 문의 멘션 대상
const GREETING = '안녕하세요 🙂 이번 주 코트일정 알려드립니다 🎾';
const FOOTER = [
  `• *참석 방법* : <${APP_URL}|테니스 일정 공유 웹&앱>에 회사 메일 아이디(만)로 로그인하셔서 일정 확인하시고 참석 버튼을 눌러주세요`,
  '    ◦ *게스트 초대 테스트 운영* : 인원이 3명 이하로 모일 경우 가족 또는 친구를 게스트로 초대하여 최소 5명이 함께 이용하면 좋겠습니다! 목요일까지 상황보시고 금요일에 모임 댓글에 게스트 참여 여부를 남겨주시면 게스트에게도 우선권을 부여하겠습니다!',
  '    ◦ 토요일 오전까지 구성원+게스트 4명이 안모일 경우, 참석자 분이 원하시면 *스매시 초대* 하셔도 됩니다. 스매시는 1인당 만원씩! 그마저도 안 모이면 공짜까지 😭',
  '    ◦ 👮 종종 참석 누르시고 노쇼하시는 분들이 있습니다. 불참 시에는 다른 분이 이용하실 수 있도록 노티에 신경 써주시길 바랍니다. 👮',
  `    ◦ 차주 일정도 확인해보시고 최대한 매주 목요일까지 해주세요. (문의는 <@${OWNER_SLACK_ID}>에게 디엠 보내주세요)`,
].join('\n');
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
const DRY = process.argv.includes('--dry');

const kstToday = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dow = s => new Date(s + 'T00:00:00Z').getUTCDay();
const hm = t => { const [h, m] = t.split(':'); return +m ? `${+h}시${+m}분` : `${+h}시`; };
const md = s => `${+s.slice(5, 7)}/${+s.slice(8, 10)}(${DAYS[dow(s)]})`;
const arr = v => !v ? [] : Array.isArray(v) ? v.filter(Boolean) : Object.values(v);
const get = async p => (await fetch(`${DB}/cal/${p}.json`)).json();

(async () => {
  // 기준일: 실행일이 속한 주의 월~일 (월요일 실행 기준 "이번 주")
  const from = (process.argv.find(a => a.startsWith('--from=')) || '').slice(7) || kstToday();
  const start = addDays(from, -((dow(from) + 6) % 7));
  const end = addDays(start, 6);

  const [events, users, cats] = await Promise.all([get('events'), get('users'), get('cats')]);
  const name = Object.fromEntries(arr(users).map(u => [u.id, u.name || u.username]));
  const cat = Object.fromEntries(arr(cats).map(c => [c.id, c.name]));

  const list = arr(events)
    .filter(e => (e.scope || 'all') === 'all')              // 그룹 전용 일정 제외
    .filter(e => e.startDate <= end && (e.endDate || e.startDate) >= start)
    .sort((a, b) => (a.startDate + (a.startTime || '')).localeCompare(b.startDate + (b.startTime || '')));

  const header = `${GREETING}\n(${md(start)} ~ ${md(end)})`;
  let body;
  if (!list.length) body = '이번 주 등록된 일정이 없습니다.';
  else body = list.map(e => {
    const att = arr(e.attendees).length;
    const max = e.maxAttendees || DEFAULT_MAX[e.categoryId];
    const date = e.endDate && e.endDate !== e.startDate ? `${md(e.startDate)}~${md(e.endDate)}` : md(e.startDate);
    const time = e.startTime ? ` ${hm(e.startTime)}${e.endTime ? '~' + hm(e.endTime) : ''}` : '';
    const cnt = max ? `(${att}/${max})` : `(${att}명)`;
    const memo = e.memo ? `\n    ◦ ${e.memo}` : '';
    return `• *${date}${time} : ${e.title}${cnt}*${memo}`;
  }).join('\n');

  const text = `${header}\n\n${body}\n\n${FOOTER}`;
  const payload = { text, unfurl_links: false };

  const { SLACK_BOT_TOKEN: token, SLACK_CHANNEL: channel, SLACK_WEBHOOK_URL: hook } = process.env;
  if (DRY || !(token && channel) && !hook) { console.log(text); return; }

  if (token && channel) {                       // 봇 토큰 방식 (chat:write)
    const r = await fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ channel, ...payload }),
    });
    const j = await r.json();
    if (!j.ok) throw new Error(`Slack API: ${j.error}`);   // not_in_channel, channel_not_found 등
  } else {                                      // Incoming Webhook 방식
    const r = await fetch(hook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    if (!r.ok) throw new Error(`Slack ${r.status} ${await r.text()}`);
  }
  console.log(`sent: ${list.length} events`);
})().catch(e => { console.error(e); process.exit(1); });
