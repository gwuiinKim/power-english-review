import { DurableObject } from 'cloudflare:workers';

const seoulDate = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'});
const validDate = /^20\d{2}-\d{2}-\d{2}$/;
const validItem = item => ['en', 'ko'].every(key => (
  typeof item?.[key] === 'string' && item[key].trim().length > 0 && item[key].length <= 280
));
const site = 'https://gwuiinkim.github.io/power-english-review/?tab=review';

function delivery(env) {
  return env.DELIVERY.getByName('daily-expressions');
}

async function authorized(request, env) {
  const token = env.FEED_TOKEN;
  const header = request.headers.get('Authorization') ?? '';
  if (!token || header.length !== token.length + 7) return false;
  const encoder = new TextEncoder();
  return crypto.subtle.timingSafeEqual(encoder.encode(header), encoder.encode(`Bearer ${token}`));
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (!['/feed', '/test'].includes(path)) return new Response(null, {status: 404});
    if (!(await authorized(request, env))) return new Response(null, {status: 401});
    if (path === '/test' && request.method === 'POST') {
      await delivery(env).testSend(seoulDate.format(new Date()));
      return new Response(null, {status: 204});
    }
    if (path !== '/feed' || request.method !== 'PUT') return new Response(null, {status: 405});
    const body = await request.json().catch(() => null);
    if (!Array.isArray(body?.lessons) || body.lessons.length > 4 || !body.lessons.every(lesson => (
      validDate.test(lesson?.date) && Array.isArray(lesson?.items) && lesson.items.length === 5 && lesson.items.every(validItem)
    ))) return new Response(null, {status: 400});
    await delivery(env).storeFeed(body.lessons);
    return new Response(null, {status: 204});
  },
  async scheduled(event, env) {
    await delivery(env).sendOnce(seoulDate.format(new Date(event.scheduledTime)));
  }
};

export class Delivery extends DurableObject {
  sending = new Set();

  async storeFeed(lessons) {
    const today = seoulDate.format(new Date());
    const existing = await this.ctx.storage.list({prefix: 'lesson:'});
    for (const key of existing.keys()) {
      if (key.slice('lesson:'.length) < today) await this.ctx.storage.delete(key);
    }
    for (const {date, items} of lessons) {
      if (date >= today) await this.ctx.storage.put(`lesson:${date}`, items.map(({en, ko}) => ({en: en.trim(), ko: ko.trim()})));
    }
  }

  async testSend(date) {
    const items = await this.ctx.storage.get(`lesson:${date}`);
    await this.sendMessage(items ? `연결 테스트\n\n${this.formatReview(date, items)}` : `Power English Review 알림 연결을 확인했어요.\n\n오늘 복습 열기\n${site}`);
  }

  async sendOnce(date) {
    if (this.sending.has(date)) return;
    this.sending.add(date);
    try {
      const items = await this.ctx.storage.get(`lesson:${date}`);
      if (!items) return;
      const previousDate = await this.ctx.storage.get('last-sent');
      if (previousDate && previousDate >= date) return;
      await this.sendMessage(this.formatReview(date, items));
      await this.ctx.storage.put('last-sent', date);
    } finally {
      this.sending.delete(date);
    }
  }

  formatReview(date, items) {
    const [, month, day] = date.split('-');
    const expressions = items.map(({en, ko}, index) => `${index + 1}. ${en} — ${ko}`).join('\n');
    return `${Number(month)}월 ${Number(day)}일 · 오늘의 표현 5개\n\n${expressions}\n\n오늘 복습 열기\n${site}`;
  }

  async sendMessage(text) {
    const {TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chatId} = this.env;
    if (!/^\d+:[A-Za-z0-9_-]+$/.test(token ?? '') || !/^\d+$/.test(chatId ?? '')) {
      throw new Error('Telegram is not configured.');
    }
    let response;
    try {
      response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({chat_id: chatId, text, link_preview_options: {is_disabled: true}})
      });
    } catch (_) { throw new Error('Telegram request failed.'); }
    if (!response.ok || !(await response.json()).ok) throw new Error(`Telegram delivery failed (${response.status}).`);
  }
}
