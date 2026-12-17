// 매주 월요일 주간 일정 요약 → Slack Incoming Webhook
// 실행: SLACK_BOT_TOKEN=... SLACK_CHANNEL=C0123... (또는 SLACK_WEBHOOK_URL=...) node scripts/weekly-summary.js [--dry] [--from=YYYY-MM-DD]
const DB = 'https://krafton-tennis-default-rtdb.asia-southeast1.firebasedatabase.app';
const APP_URL = 'https://krafton-tennis.web.app/krafton_tennis/'; // TODO: 실제 서비스 주소 확인
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
const DRY = process.argv.includes('--dry');

const kstToday = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dow = s => new Date(s + 'T00:00:00Z').getUTCDay();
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

  const header = `🎾 *KTC 주간 일정* ${md(start)} ~ ${md(end)}`;
  let body;
  if (!list.length) body = '이번 주 등록된 일정이 없습니다.';
  else body = list.map(e => {
    const att = arr(e.attendees), max = e.maxAttendees;
    const date = e.endDate && e.endDate !== e.startDate ? `${md(e.startDate)}~${md(e.endDate)}` : md(e.startDate);
    const time = e.startTime ? ` ${e.startTime}${e.endTime ? '-' + e.endTime : ''}` : '';
    const cnt = max ? `${att.length}/${max}명` : `${att.length}명`;
    const full = max && att.length >= max ? ' 🔴마감' : '';
    const wait = arr(e.waitlist).length ? ` (대기 ${arr(e.waitlist).length})` : '';
    const memo = e.memo ? `\n      ${e.memo}` : '';
    const who = att.length ? `\n      참석: ${att.map(i => name[i] || i).join(', ')}` : '';
    return `• *${date}${time}* [${cat[e.categoryId] || '기타'}] ${e.title} — ${cnt}${wait}${full}${memo}${who}`;
  }).join('\n');

  const payload = { text: header, blocks: [
    { type: 'section', text: { type: 'mrkdwn', text: header } },
    { type: 'section', text: { type: 'mrkdwn', text: body.slice(0, 2900) } },   // Slack 블록 3000자 제한
    { type: 'context', elements: [{ type: 'mrkdwn', text: `<${APP_URL}|앱에서 참석 신청하기>` }] },
  ] };

  const { SLACK_BOT_TOKEN: token, SLACK_CHANNEL: channel, SLACK_WEBHOOK_URL: hook } = process.env;
  if (DRY || !(token && channel) && !hook) { console.log(header + '\n' + body); return; }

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
