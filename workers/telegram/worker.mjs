import {DurableObject} from 'cloudflare:workers';

const seoulDate = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'});
const seoulHour = new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Seoul', hour: '2-digit', hourCycle: 'h23'});
const tomorrowInSeoul = time => seoulDate.format(new Date(time + 24 * 60 * 60 * 1000));
const site = 'https://gwuiinkim.github.io/power-english-review/';
const workerUrl = 'https://power-english-telegram.investor-gwuiinkim.workers.dev';
const firestore = 'https://firestore.googleapis.com/v1/projects/power-english-review/databases/(default)/documents';
const messageLimit = 3900;
const copyTextLimit = 256;
const validText = x => typeof x === 'string' && Boolean(x.trim());
const lessonDatePattern = /^20\d{2}-\d{2}-\d{2}$/;
const shortLessonDatePattern = /^(\d{2})\.(\d{1,2})\.(\d{1,2})$/;

function validLessonDate(date) {
  if (!lessonDatePattern.test(date)) return false;
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date;
}

function parseLessonDate(input) {
  const shortDate = shortLessonDatePattern.exec(input);
  if (!shortDate) return input;
  const [, year, month, day] = shortDate;
  return `20${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

function displayLessonDate(date) {
  const [year, month, day] = date.split('-');
  return `${year.slice(-2)}.${Number(month)}.${Number(day)}`;
}

function isOwnerChat(env, from, chat) {
  const chatId = env.TELEGRAM_CHAT_ID;
  return Boolean(chatId && chat?.type === 'private' && String(from?.id) === chatId && String(chat.id) === chatId);
}

function matchesSecret(actual, expected) {
  if (!actual || !expected) return false;
  const encoder = new TextEncoder();
  const a = encoder.encode(actual);
  const b = encoder.encode(expected);
  return a.length === b.length && crypto.subtle.timingSafeEqual(a, b);
}

async function telegram(env, method, body) {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token ?? '')) throw new Error('Telegram is not configured.');
  let response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', signal: AbortSignal.timeout(10_000),
      headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)
    });
  } catch (_) { throw new Error(`Telegram ${method} request failed.`); }
  if (!response.ok) throw new Error(`Telegram ${method} failed (${response.status}).`);
  const result = await response.json();
  if (!result.ok) throw new Error(`Telegram ${method} was rejected.`);
  return result.result;
}

async function readLesson(env, date, fieldPaths) {
  if (!env.BOT_FIREBASE_EMAIL || !env.BOT_FIREBASE_PASSWORD || !env.FIREBASE_API_KEY) {
    throw new Error('Firebase sender is not configured.');
  }
  const authUrl = new URL('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword');
  authUrl.searchParams.set('key', env.FIREBASE_API_KEY);
  const auth = await fetch(authUrl, {
    method: 'POST', signal: AbortSignal.timeout(8_000),
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email: env.BOT_FIREBASE_EMAIL, password: env.BOT_FIREBASE_PASSWORD, returnSecureToken: true})
  });
  if (!auth.ok) throw new Error(`Firebase sender authentication failed (${auth.status}).`);
  const {idToken} = await auth.json();
  if (!idToken) throw new Error('Firebase sender token is missing.');
  const url = new URL(`${firestore}/lessons/${date}`);
  for (const field of fieldPaths) url.searchParams.append('mask.fieldPaths', field);
  const response = await fetch(url, {signal: AbortSignal.timeout(8_000), headers: {Authorization: `Bearer ${idToken}`}});
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Firebase lesson read failed (${response.status}).`);
  return (await response.json()).fields ?? {};
}

function list(fields, key) {
  return (fields?.[key]?.arrayValue?.values ?? []).map(value => value.mapValue?.fields ?? {});
}

function splitLongText(text) {
  const parts = [];
  let part = '';
  for (const line of text.split('\n')) {
    // Telegram measures message length after parsing. Keep each part under its limit.
    for (const segment of line.match(/.{1,1800}/gu) ?? ['']) {
      const joined = part ? `${part}\n${segment}` : segment;
      if (joined.length > messageLimit) { parts.push(part); part = segment; }
      else part = joined;
    }
  }
  if (part.trim()) parts.push(part);
  return parts;
}

function messageParts(sections) {
  const parts = [];
  let part = '';
  for (const section of sections) {
    for (const block of section.length > messageLimit ? splitLongText(section) : [section]) {
      const joined = part ? `${part}\n\n${block}` : block;
      if (joined.length > messageLimit) { parts.push(part); part = block; }
      else part = joined;
    }
  }
  if (part) parts.push(part);
  return parts;
}

function expressionPairs(fields) {
  const items = list(fields, 'items').map(item => [item.en?.stringValue, item.ko?.stringValue]);
  if (items.length !== 5 || !items.every(pair => pair.every(validText))) throw new Error('Lesson does not contain five expression pairs.');
  return items.map(([en, ko]) => [en.trim(), ko.trim()]);
}

function expressionSummary(heading, fields) {
  const expressions = expressionPairs(fields).map(([en, ko], index) => `${index + 1}. ${en} — ${ko}`).join('\n');
  return `${heading}\n\n${expressions}`;
}

function dailyText(date, fields, preview = false) {
  const label = preview ? '내일 예습 · 표현 5개' : '오늘의 표현 5개';
  return expressionSummary(`${displayLessonDate(date)} · ${label}`, fields);
}

function expressionSections(detail, number) {
  const en = detail?.en?.stringValue;
  if (!validText(en)) return null;
  const ko = detail.ko?.stringValue?.trim();
  const examples = detail.examples?.stringValue?.trim();
  let explanation = (detail.explanation?.stringValue ?? '').replace(/^뜻:[ \t]*[^\n]*/gm, '').trim();
  if (ko && (explanation === ko || explanation.startsWith(`${ko} `) || explanation.startsWith(`${ko}\n`))) {
    explanation = explanation.slice(ko.length).trimStart();
  }
  const heading = [`${number}. ${en.trim()}`, ko ? `뜻: ${ko}` : ''].filter(Boolean).join('\n');
  return [heading, explanation ? `뜻과 사용법\n${explanation}` : '', examples ? `예문\n${examples}` : ''].filter(Boolean);
}

async function sendMessage(env, text, replyMarkup, {silent = false, entities} = {}) {
  const chatId = env.TELEGRAM_CHAT_ID;
  if (!/^\d+$/.test(chatId ?? '')) throw new Error('Telegram recipient is not configured.');
  await telegram(env, 'sendMessage', {
    chat_id: chatId, text, entities, link_preview_options: {is_disabled: true}, reply_markup: replyMarkup, disable_notification: silent
  });
}

function expressionDetailsButton(date) {
  return {text: '표현 자세히 보기', callback_data: `details:${date}`};
}

function expressionButton(date, number, label) {
  return {text: label, callback_data: `detail:${date}:${number}`};
}

function detailButtons(date, fields) {
  const text = expressionSummary(`${displayLessonDate(date)} · 표현 5개`, fields);
  const copy = text.length <= copyTextLimit ? {copy_text: {text}} : {callback_data: `copy:${date}`};
  const today = seoulDate.format(new Date());
  const tab = date < today ? 'history' : date > today ? 'preview' : 'review';
  const studyLabel = {history: '수업 학습 바로가기', preview: '내일 예습 바로가기', review: '오늘 학습 바로가기'}[tab];
  const studyUrl = new URL(`?tab=${tab}&date=${date}`, site).href;
  return {inline_keyboard: [[
    {text: studyLabel, url: studyUrl}
  ], [
    {text: '대화문 보기', callback_data: `dialog:${date}`},
    expressionDetailsButton(date)
  ], [
    {text: '클립보드로 복사하기', ...copy}
  ]]};
}

async function respondToLessonCommand(env, message) {
  if (!isOwnerChat(env, message?.from, message?.chat) || typeof message.text !== 'string') return;
  const [first, input = '', ...extra] = message.text.trim().split(/\s+/);
  const hasCommand = first === '/lesson';
  if (!hasCommand && (input || !shortLessonDatePattern.test(first))) return;
  const date = parseLessonDate(hasCommand ? input : first);
  if (extra.length || !validLessonDate(date)) {
    await sendMessage(env, '받을 수업 날짜를 입력해 주세요. 예: 27.1.2');
    return;
  }
  if (date > tomorrowInSeoul(Date.now())) {
    await sendMessage(env, '서울 시간 기준 내일까지의 수업을 요청할 수 있어요.');
    return;
  }

  try {
    const fields = await readLesson(env, date, ['items']);
    if (!fields) {
      await sendMessage(env, `${displayLessonDate(date)} 수업 자료가 아직 없어요.`);
      return;
    }
    await sendMessage(env, expressionSummary(`${displayLessonDate(date)} · 표현 5개`, fields), detailButtons(date, fields));
  } catch (error) {
    console.error(error.message);
    await sendMessage(env, '수업 자료를 가져오지 못했어요. 잠시 후 같은 명령을 다시 보내 주세요.');
  }
}

function lessonReply(date, kind, number, fields) {
  if (kind === 'dialog' || kind === 'translation') {
    const english = kind === 'dialog';
    const body = fields?.[english ? 'dialogEn' : 'dialogKo']?.stringValue;
    if (!validText(body)) return null;
    const buttons = [expressionDetailsButton(date)];
    if (english) buttons.unshift({text: '한국어 해석 보기', callback_data: `translation:${date}`});
    return {sections: [`${displayLessonDate(date)} · ${english ? '대화문' : '한국어 해석'}`, body.trim()], keyboard: [buttons]};
  }
  if (kind === 'detail') {
    const details = list(fields, 'details').slice(0, 5);
    const sections = expressionSections(details[number - 1], number);
    if (!sections) return null;
    const buttons = [{text: '다른 표현 고르기', callback_data: `details:${date}`}];
    if (validText(details[number]?.en?.stringValue)) buttons.unshift(expressionButton(date, number + 1, '다음 표현'));
    return {sections, keyboard: [buttons]};
  }
  const keyboard = list(fields, 'items').slice(0, 5).flatMap((item, index) => {
    const en = item.en?.stringValue;
    if (!validText(en)) return [];
    const label = Array.from(en.trim().replace(/\s+/g, ' '));
    const shortLabel = label.length > 42 ? `${label.slice(0, 41).join('')}…` : label.join('');
    return [[expressionButton(date, index + 1, `${index + 1}. ${shortLabel}`)]];
  });
  return keyboard.length ? {sections: ['자세히 보고 싶은 표현을 골라 주세요.'], keyboard} : null;
}

async function respondToButton(env, callback) {
  if (typeof callback?.id !== 'string' || !isOwnerChat(env, callback.from, callback.message?.chat)) return;
  const match = /^(dialog|translation|details|examples|detail|copy|kakao):(20\d{2}-\d{2}-\d{2})(?::([1-5]))?$/.exec(callback.data ?? '');
  if (!match) return;
  const [, kind, date, number] = match;
  if (!validLessonDate(date) || (kind === 'detail') !== Boolean(number)) return;
  const answer = extra => telegram(env, 'answerCallbackQuery', {callback_query_id: callback.id, ...extra});
  if (date > tomorrowInSeoul(Date.now())) {
    await answer({text: '이 수업은 아직 열리지 않았어요.'});
    return;
  }
  await answer({text: kind === 'kakao' ? '기존 버튼을 복사 버튼으로 바꾸고 있어요.' : '자료를 가져오고 있어요.'});
  try {
    const field = {dialog: 'dialogEn', translation: 'dialogKo', detail: 'details'}[kind] ?? 'items';
    const fields = await readLesson(env, date, [field]);
    if ((kind === 'kakao' || kind === 'copy') && !fields) {
      await sendMessage(env, '해당 수업의 표현을 찾을 수 없어요.', undefined, {silent: true});
      return;
    }
    if (kind === 'kakao') {
      await telegram(env, 'editMessageReplyMarkup', {
        chat_id: env.TELEGRAM_CHAT_ID, message_id: callback.message.message_id, reply_markup: detailButtons(date, fields)
      });
      return;
    }
    if (kind === 'copy') {
      const text = expressionSummary(`${displayLessonDate(date)} · 표현 5개`, fields);
      for (const part of messageParts([text])) {
        await sendMessage(env, part, undefined, {silent: true, entities: [{type: 'pre', offset: 0, length: part.length}]});
      }
      return;
    }
    const reply = lessonReply(date, kind, Number(number), fields);
    const parts = messageParts(reply?.sections ?? ['해당 수업의 이 자료는 아직 없어요.']);
    for (const [index, part] of parts.entries()) {
      const followUp = reply?.keyboard && index === parts.length - 1
        ? {inline_keyboard: reply.keyboard}
        : undefined;
      await sendMessage(env, part, followUp, {silent: true});
    }
  } catch (error) {
    console.error(error.message);
    await sendMessage(env, '자료를 가져오지 못했어요. 잠시 후 버튼을 다시 눌러 주세요.', undefined, {silent: true});
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method !== 'POST') return new Response(null, {status: 405});
    const path = url.pathname;
    if (path === '/telegram') {
      if (!matchesSecret(request.headers.get('X-Telegram-Bot-Api-Secret-Token'), env.TELEGRAM_WEBHOOK_SECRET)) {
        return new Response(null, {status: 401});
      }
      const update = await request.json().catch(() => null);
      ctx.waitUntil(update?.callback_query
        ? respondToButton(env, update.callback_query)
        : respondToLessonCommand(env, update?.message));
      return new Response(null, {status: 204});
    }
    if (!['/setup', '/test'].includes(path)) return new Response(null, {status: 404});
    if (!env.CONTROL_TOKEN || !matchesSecret(request.headers.get('Authorization'), `Bearer ${env.CONTROL_TOKEN}`)) {
      return new Response(null, {status: 401});
    }
    const date = seoulDate.format(new Date());
    if (path === '/setup') {
      await telegram(env, 'setWebhook', {
        url: `${workerUrl}/telegram`, secret_token: env.TELEGRAM_WEBHOOK_SECRET, allowed_updates: ['message', 'callback_query']
      });
      return new Response(null, {status: 204});
    }
    const fields = await readLesson(env, date, ['items']);
    if (!fields) return new Response(null, {status: 404});
    await sendMessage(env, `연결 테스트\n\n${dailyText(date, fields)}`, detailButtons(date, fields));
    return new Response(null, {status: 204});
  },
  async scheduled(event, env) {
    const scheduledAt = new Date(event.scheduledTime);
    const hour = seoulHour.format(scheduledAt);
    if (hour !== '06' && hour !== '21') return;
    const runDate = seoulDate.format(scheduledAt);
    if (runDate !== seoulDate.format(new Date())) return;
    const preview = hour === '21';
    const date = preview ? tomorrowInSeoul(event.scheduledTime) : runDate;
    const outcome = await env.DELIVERY.getByName('daily-expressions').sendOnce(date, preview);
    console.log(`Telegram scheduled ${preview ? 'preview' : 'delivery'} ${date}: ${outcome}`);
  }
};

export class Delivery extends DurableObject {
  sending = false;

  async sendOnce(date, preview = false) {
    if (this.sending) return 'in-progress';
    this.sending = true;
    try {
      const key = preview ? 'last-preview-sent' : 'last-sent';
      const previousDate = await this.ctx.storage.get(key);
      if (previousDate && previousDate >= date) return 'already-sent';
      const fields = await readLesson(this.env, date, ['items']);
      if (!fields) return 'no-lesson';
      await sendMessage(this.env, dailyText(date, fields, preview), detailButtons(date, fields));
      await this.ctx.storage.put(key, date);
      return 'sent';
    } finally {
      this.sending = false;
    }
  }
}
