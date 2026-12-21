const BASE = 'https://5dang.ebs.co.kr';
const PAGE = `${BASE}/auschool/sub/replay?prodId=191`;
const DOCUMENT = 'https://firestore.googleapis.com/v1/projects/power-english-review/databases/(default)/documents/public/ebsEpisodes';

function seoulDate(time) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date(time));
}

async function readDocument() {
  const response = await fetch(DOCUMENT);
  if (!response.ok) throw new Error(`Firestore read failed: ${response.status}`);
  return response.json();
}

async function findEpisode(date) {
  const page = await fetch(PAGE, {headers: {'User-Agent': 'Mozilla/5.0'}});
  if (!page.ok) throw new Error(`EBS page failed: ${page.status}`);
  const html = await page.text();
  const fields = {};
  for (const name of ['prodId', 'courseId', 'stepId', 'lectId']) {
    const match = html.match(new RegExp(`id=["']${name}["']\\s+value=["']([^"']*)["']`));
    if (!match) throw new Error(`EBS page missing ${name}`);
    fields[name] = match[1].replace(/&amp;/g, '&');
  }
  const cookies = page.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ');
  const body = new URLSearchParams({...fields, pageNum: '1', orderby: 'NEW', pdfOnly: '',
    situ: '', startDate: '', endDate: '', date: '', pageSize: '10', subMenuId: '', prodChrgClsNm: '유료'});
  const response = await fetch(`${BASE}/auschool/replayAjax`, {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Mozilla/5.0',
      'Referer': PAGE, 'X-Requested-With': 'XMLHttpRequest', ...(cookies ? {Cookie: cookies} : {})},
    body
  });
  if (!response.ok) throw new Error(`EBS list failed: ${response.status}`);
  const rows = (await response.text()).match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || [];
  const target = date.replaceAll('-', '.');
  for (const row of rows) {
    const text = row.replace(/<[^>]*>/g, ' ');
    if (!text.includes(target)) continue;
    const match = row.match(/[?&](?:amp;)?lectId=(\d+)/i);
    if (match) return match[1];
  }
  throw new Error(`EBS episode not found for ${date}`);
}

async function updateToday(date, id) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await readDocument();
    const episodes = current.fields?.episodes?.mapValue?.fields;
    if (!episodes || !current.updateTime) throw new Error('Firestore episode document is invalid');
    if (episodes[date]) {
      const existing = episodes[date].stringValue;
      if (existing !== id) throw new Error(`Existing EBS ID differs for ${date}`);
      return 'already registered';
    }
    const url = new URL(DOCUMENT);
    url.searchParams.set('currentDocument.updateTime', current.updateTime);
    url.searchParams.set('updateMask.fieldPaths', 'episodes');
    const response = await fetch(url, {
      method: 'PATCH',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({fields: {episodes: {mapValue: {fields: {
        ...episodes, [date]: {stringValue: id}
      }}}}})
    });
    if (response.ok) {
      const saved = await readDocument();
      if (saved.fields?.episodes?.mapValue?.fields?.[date]?.stringValue !== id) {
        throw new Error('Firestore verification failed');
      }
      return 'registered and verified';
    }
    if (![409, 412].includes(response.status)) throw new Error(`Firestore write failed: ${response.status}`);
  }
  throw new Error('Firestore changed repeatedly');
}

export async function run(time = Date.now()) {
  const now = new Date(time);
  const date = seoulDate(now);
  const weekday = new Intl.DateTimeFormat('en-US', {timeZone: 'Asia/Seoul', weekday: 'short'}).format(now);
  if (weekday === 'Sun') return;
  const current = await readDocument();
  if (current.fields?.episodes?.mapValue?.fields?.[date]?.stringValue) {
    console.log(`${date}: already registered`);
    return;
  }
  const id = await findEpisode(date);
  console.log(`${date}: ${await updateToday(date, id)} (${id})`);
}

export default {
  async scheduled() {
    await run();
  }
};
