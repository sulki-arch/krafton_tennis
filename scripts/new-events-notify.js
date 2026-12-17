// 새로 등록된 일정을 모아서 Slack에 알림 (10분마다 실행, 한 번에 묶어서 발송)
// 실행: SLACK_BOT_TOKEN=... SLACK_CHANNEL=C0123... node scripts/new-events-notify.js [--dry]
// TEST=1 이면 "이미 알림" 기록을 읽지도 쓰지도 않고 최근 등록 3건을 보낸다 (수동 테스트용)
const DB = 'https://krafton-tennis-default-rtdb.asia-southeast1.firebasedatabase.app';
const APP_URL = 'https://krafton-tennis.web.app/krafton_tennis/';
const STATE_PATH = '_slackNotified';
const QUIET_MS = 2 * 60 * 1000;    // 등록한 지 2분 안 된 일정은 다음 회차로 (몰아서 등록하는 중일 수 있음)
const MAX_LIST = 15;
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
const DRY = process.argv.includes('--dry');
const TEST = process.env.TEST === '1';

const arr = v => !v ? [] : Array.isArray(v) ? v.filter(Boolean) : Object.values(v);
const dow = s => new Date(s + 'T00:00:00Z').getUTCDay();
const md = s => `${+s.slice(5, 7)}/${+s.slice(8, 10)}(${DAYS[dow(s)]})`;
const hm = t => { const [h, m] = t.split(':'); return +m ? `${+h}시${+m}분` : `${+h}시`; };
const createdAt = e => parseInt(String(e.id).slice(0, 8), 36) || 0;   // id = Date.now().toString(36) + 랜덤
const get = async p => (await fetch(`${DB}/${p}.json`)).json();

(async () => {
  const events = arr(await get('cal/events'));
  const ids = events.map(e => e.id);
  const state = TEST ? null : await get(STATE_PATH);

  if (!TEST && state === null) {   // 최초 실행: 기존 일정은 전부 "이미 알림"으로 기록만 하고 발송하지 않는다
    if (!DRY) await fetch(`${DB}/${STATE_PATH}.json`, { method: 'PUT', body: JSON.stringify(Object.fromEntries(ids.map(i => [i, true]))) });
    console.log(`init: ${ids.length} events marked as notified`);
    return;
  }

  const now = Date.now();
  const visible = events.filter(e => (e.scope || 'all') === 'all');   // 그룹 전용 일정은 알리지 않음
  const fresh = TEST
    ? [...visible].sort((a, b) => createdAt(b) - createdAt(a)).slice(0, 3)
    : visible.filter(e => !state[e.id] && now - createdAt(e) > QUIET_MS);

  if (fresh.length) {
    fresh.sort((a, b) => (a.startDate + (a.startTime || '')).localeCompare(b.startDate + (b.startTime || '')));
    const line = e => {
      const date = e.endDate && e.endDate !== e.startDate ? `${md(e.startDate)}~${md(e.endDate)}` : md(e.startDate);
      const time = e.startTime ? ` ${hm(e.startTime)}${e.endTime ? '~' + hm(e.endTime) : ''}` : '';
      return `• ${date}${time} : ${e.title}`;
    };
    const shown = fresh.slice(0, MAX_LIST).map(line).join('\n');
    const more = fresh.length > MAX_LIST ? `\n… 외 ${fresh.length - MAX_LIST}개` : '';
    const text = `🎾 *새로운 일정이 ${fresh.length}개 등록되었습니다.*\n${shown}${more}\n<${APP_URL}|앱에서 확인하고 참석 신청하기>`;

    const { SLACK_BOT_TOKEN: token, SLACK_CHANNEL: channel } = process.env;
    if (DRY || !(token && channel)) console.log(text);
    else {
      const r = await fetch('https://slack.com/api/chat.postMessage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ channel, text, unfurl_links: false }),
      });
      const j = await r.json();
      if (!j.ok) throw new Error(`Slack API: ${j.error}`);   // 실패하면 기록하지 않아서 다음 회차에 재시도
      console.log(`sent: ${fresh.length} new events`);
    }
  } else console.log('no new events');

  if (!TEST && !DRY) {   // 알린 일정 + 기존 기록을 합치고, 삭제된 일정은 정리
    const sent = new Set(fresh.map(e => e.id));
    const next = Object.fromEntries(ids.filter(i => state[i] || sent.has(i)).map(i => [i, true]));
    await fetch(`${DB}/${STATE_PATH}.json`, { method: 'PUT', body: JSON.stringify(next) });
  }
})().catch(e => { console.error(e); process.exit(1); });
