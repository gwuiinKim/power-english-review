import {DurableObject} from 'cloudflare:workers';
export {KakaoAccount} from './kakao.mjs';

const seoulDate = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'});
const seoulHour = new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Seoul', hour: '2-digit', hourCycle: 'h23'});
const tomorrowInSeoul = time => seoulDate.format(new Date(time + 24 * 60 * 60 * 1000));
const site = 'https://gwuiinkim.github.io/power-english-review/';
const workerUrl = 'https://power-english-telegram.investor-gwuiinkim.workers.dev';
const kakaoRedirect = `${workerUrl}/kakao/callback`;
const firestore = 'https://firestore.googleapis.com/v1/projects/power-english-review/databases/(default)/documents';
const messageLimit = 3900;
const validText = x => typeof x === 'string' && Boolean(x.trim());
const lessonDatePattern = /^20\d{2}-\d{2}-\d{2}$/;

function validLessonDate(date) {
  if (!lessonDatePattern.test(date)) return false;
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date;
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

function splitLongText(text, limit) {
  const parts = [];
  let part = '';
  const segmentSize = Math.min(1800, Math.floor(limit / 2));
  const segments = new RegExp(`.{1,${segmentSize}}`, 'gu');
  for (const line of text.split('\n')) {
    // Telegram measures message length after parsing. Keep each part under its limit.
    const lineParts = limit < messageLimit && line.length <= limit ? [line] : line.match(segments) ?? [''];
    for (const segment of lineParts) {
      const joined = part ? `${part}\n${segment}` : segment;
      if (joined.length > limit) { parts.push(part); part = segment; }
      else part = joined;
    }
  }
  if (part.trim()) parts.push(part);
  return parts;
}

function messageParts(sections, limit = messageLimit) {
  const parts = [];
  let part = '';
  for (const section of sections) {
    for (const block of section.length > limit ? splitLongText(section, limit) : [section]) {
      const joined = part ? `${part}\n\n${block}` : block;
      if (joined.length > limit) { parts.push(part); part = block; }
      else part = joined;
    }
  }
  if (part) parts.push(part);
  return parts;
}

function expressionSummary(heading, fields, separator = '\n\n') {
  const items = list(fields, 'items').map(item => [item.en?.stringValue, item.ko?.stringValue]);
  if (items.length !== 5 || !items.every(pair => pair.every(validText))) throw new Error('Lesson does not contain five expression pairs.');
  const expressions = items.map(([en, ko], index) => `${index + 1}. ${en.trim()} — ${ko.trim()}`).join('\n');
  return `${heading}${separator}${expressions}`;
}

function dailyText(date, fields, preview = false) {
  const [, month, day] = date.split('-');
  const label = preview ? '내일 예습 · 표현 5개' : '오늘의 표현 5개';
  const summary = expressionSummary(`${Number(month)}월 ${Number(day)}일 · ${label}`, fields);
  if (!preview) return summary;
  return `${summary}\n\n내일 예습 열기\n${new URL(`?tab=preview&date=${date}`, site).href}`;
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

async function sendMessage(env, text, replyMarkup, {silent = false} = {}) {
  const chatId = env.TELEGRAM_CHAT_ID;
  if (!/^\d+$/.test(chatId ?? '')) throw new Error('Telegram recipient is not configured.');
  await telegram(env, 'sendMessage', {
    chat_id: chatId, text, link_preview_options: {is_disabled: true}, reply_markup: replyMarkup, disable_notification: silent
  });
}

function expressionDetailsButton(date) {
  return {text: '표현 자세히 보기', callback_data: `details:${date}`};
}

function expressionButton(date, number, label) {
  return {text: label, callback_data: `detail:${date}:${number}`};
}

function detailButtons(date) {
  return {inline_keyboard: [[
    {text: '대화문 보기', callback_data: `dialog:${date}`},
    expressionDetailsButton(date)
  ], [
    {text: '카카오톡으로 보내기', callback_data: `kakao:${date}`}
  ]]};
}

function kakaoAccount(env) {
  return env.KAKAO_ACCOUNT.getByName(env.TELEGRAM_CHAT_ID);
}

async function sendKakaoLesson(env, date) {
  const fields = await readLesson(env, date, ['items']);
  if (!fields) return {status: 'missing', sent: 0};
  const text = expressionSummary(`${date} · 표현 5개`, fields, '\n');
  const lessonUrl = new URL(`share.html?date=${date}`, site).href;
  return kakaoAccount(env).send(messageParts([text], 200), lessonUrl);
}

async function sendKakaoConnection(env, url) {
  await sendMessage(env, '처음 한 번만 카카오를 연결해 주세요. 동의하면 방금 고른 수업을 나와의 채팅에 보냅니다.', {
    inline_keyboard: [[{text: '카카오 계정 연결', url}]]
  }, {silent: true});
}

async function respondToKakaoButton(env, date, answer) {
  await answer({text: '카카오톡 나와의 채팅으로 보내는 중이에요.'});
  try {
    const account = kakaoAccount(env);
    const connection = await account.connectionUrl(date, kakaoRedirect);
    if (connection) {
      await sendKakaoConnection(env, connection);
      return;
    }
    const result = await sendKakaoLesson(env, date);
    if (result.status === 'sent' || result.status === 'busy') return;
    if (result.status === 'reconnect' && !result.sent) {
      const link = await account.connectionUrl(date, kakaoRedirect);
      if (link) {
        await sendKakaoConnection(env, link);
        return;
      }
    }
    const message = result.status === 'missing' ? `${date} 수업 자료가 없어요.`
      : result.sent ? '표현 메시지 일부만 전송됐어요. 카카오톡에서 수신 내역을 확인해 주세요.'
      : '카카오톡으로 보내지 못했어요. 잠시 후 다시 눌러 주세요.';
    await sendMessage(env, message, undefined, {silent: true});
  } catch (error) {
    console.error('Kakao button:', error.message);
    await sendMessage(env, '카카오톡으로 보내지 못했어요. 잠시 후 다시 눌러 주세요.', undefined, {silent: true});
  }
}

async function finishKakaoConnection(env, url) {
  const headers = {'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'};
  let message = '카카오 연결을 완료하지 못했어요. 텔레그램에서 카카오톡으로 보내기를 다시 눌러 주세요.';
  let status = 400;
  try {
    const date = await kakaoAccount(env).completeLink(url.searchParams.get('state'), url.searchParams.get('code'), kakaoRedirect);
    if (date) {
      const result = await sendKakaoLesson(env, date);
      if (result.status === 'sent') {
        message = `카카오 연결 완료. ${date} 표현 5개를 나와의 채팅으로 보냈어요. 이제 텔레그램에서 버튼만 누르면 됩니다.`;
      } else {
        message = result.sent ? '카카오 연결을 완료했어요. 카카오톡에서 전송된 내용을 확인해 주세요.'
          : '카카오 연결을 완료했어요. 수업을 보내려면 텔레그램에서 버튼을 다시 눌러 주세요.';
      }
      status = 200;
    }
  } catch (error) {
    console.error('Kakao connection:', error.message);
  }
  return new Response(message, {status, headers});
}

async function respondToLessonCommand(env, message) {
  if (!isOwnerChat(env, message?.from, message?.chat) || typeof message.text !== 'string') return;
  const [command, date, ...extra] = message.text.trim().split(/\s+/);
  if (command !== '/lesson') return;
  if (!date || extra.length || !validLessonDate(date)) {
    await sendMessage(env, '받을 수업 날짜를 입력해 주세요. 예: /lesson 2026-12-31');
    return;
  }
  if (date > tomorrowInSeoul(Date.now())) {
    await sendMessage(env, '서울 시간 기준 내일까지의 수업을 요청할 수 있어요.');
    return;
  }

  try {
    const fields = await readLesson(env, date, ['items']);
    if (!fields) {
      await sendMessage(env, `${date} 수업 자료가 아직 없어요.`);
      return;
    }
    await sendMessage(env, expressionSummary(`${date} · 표현 5개`, fields), detailButtons(date));
  } catch (error) {
    console.error(error.message);
    await sendMessage(env, '수업 자료를 가져오지 못했어요. 잠시 후 같은 명령을 다시 보내 주세요.');
  }
}

function lessonReply(date, kind, number, fields) {
  const [, month, day] = date.split('-');
  const name = `${Number(month)}월 ${Number(day)}일`;
  if (kind === 'dialog' || kind === 'translation') {
    const english = kind === 'dialog';
    const body = fields?.[english ? 'dialogEn' : 'dialogKo']?.stringValue;
    if (!validText(body)) return null;
    const buttons = [expressionDetailsButton(date)];
    if (english) buttons.unshift({text: '한국어 해석 보기', callback_data: `translation:${date}`});
    return {sections: [`${name} · ${english ? '대화문' : '한국어 해석'}`, body.trim()], keyboard: [buttons]};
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
  const match = /^(dialog|translation|details|examples|detail|kakao):(20\d{2}-\d{2}-\d{2})(?::([1-5]))?$/.exec(callback.data ?? '');
  if (!match) return;
  const [, kind, date, number] = match;
  if (!validLessonDate(date) || (kind === 'detail') !== Boolean(number)) return;
  const answer = extra => telegram(env, 'answerCallbackQuery', {callback_query_id: callback.id, ...extra});
  if (date > tomorrowInSeoul(Date.now())) {
    await answer({text: '이 수업은 아직 열리지 않았어요.'});
    return;
  }
  if (kind === 'kakao') return respondToKakaoButton(env, date, answer);
  await answer({text: '자료를 가져오고 있어요.'});
  try {
    const field = {dialog: 'dialogEn', translation: 'dialogKo', detail: 'details'}[kind] ?? 'items';
    const fields = await readLesson(env, date, [field]);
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
    if (request.method === 'GET' && url.pathname === '/kakao/callback') return finishKakaoConnection(env, url);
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
    await sendMessage(env, `연결 테스트\n\n${dailyText(date, fields)}`, detailButtons(date));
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
      await sendMessage(this.env, dailyText(date, fields, preview), detailButtons(date));
      await this.ctx.storage.put(key, date);
      return 'sent';
    } finally {
      this.sending = false;
    }
  }
}
