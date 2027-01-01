import {DurableObject} from 'cloudflare:workers';

const tokenUrl = 'https://kauth.kakao.com/oauth/token';
const memoUrl = 'https://kapi.kakao.com/v2/api/talk/memo/default/send';
const linkExpiry = 10 * 60 * 1000;
const tokenMargin = 60 * 1000;

function credentials(env) {
  const config = JSON.parse(env.KAKAO_OAUTH ?? '{}');
  if (!config.client_id || !config.client_secret) throw new Error('Kakao OAuth is not configured.');
  return {client_id: config.client_id, client_secret: config.client_secret};
}

async function requestToken(env, params) {
  const response = await fetch(tokenUrl, {
    method: 'POST',
    body: new URLSearchParams({...credentials(env), ...params}),
    signal: AbortSignal.timeout(8_000)
  });
  const data = await response.json();
  if (data.error === 'invalid_grant') return null;
  if (!response.ok || !data.access_token || !(data.expires_in > 0)) {
    throw new Error(`Kakao token request failed (${response.status}).`);
  }
  return data;
}

function tokensFrom(data, previous) {
  const refreshToken = data.refresh_token ?? previous?.refreshToken;
  if (!refreshToken) throw new Error('Kakao refresh token is missing.');
  return {
    accessToken: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
    refreshToken
  };
}

async function sendMemo(accessToken, text, lessonUrl) {
  const response = await fetch(memoUrl, {
    method: 'POST',
    headers: {Authorization: `Bearer ${accessToken}`},
    body: new URLSearchParams({template_object: JSON.stringify({
      object_type: 'text',
      text,
      link: {web_url: lessonUrl, mobile_web_url: lessonUrl},
      button_title: '표현 5개 다시 보기'
    })}),
    signal: AbortSignal.timeout(8_000)
  });
  const result = await response.json();
  if (response.ok && result.result_code === 0) return 'sent';
  if (result.code === -401) return 'expired';
  if (result.code === -402) return 'reconnect';
  throw new Error(`Kakao memo send failed (${response.status}).`);
}

export class KakaoAccount extends DurableObject {
  sending = false;

  async connectionUrl(date, redirectUri) {
    const stored = await this.ctx.storage.get('tokens');
    if (stored) return null;
    const pending = await this.ctx.storage.get('pending');
    const link = pending?.date === date && pending.expiresAt > Date.now()
      ? pending : {state: crypto.randomUUID(), date, expiresAt: Date.now() + linkExpiry};
    const {client_id} = credentials(this.env);
    if (link !== pending) await this.ctx.storage.put('pending', link);
    const params = new URLSearchParams({client_id, redirect_uri: redirectUri, response_type: 'code', scope: 'talk_message', state: link.state});
    return `https://kauth.kakao.com/oauth/authorize?${params}`;
  }

  async completeLink(state, code, redirectUri) {
    const pending = await this.ctx.storage.transaction(async txn => {
      const link = await txn.get('pending');
      if (!link || link.state !== state || link.expiresAt <= Date.now()) return null;
      await txn.delete('pending');
      return link;
    });
    if (!pending || !code) return null;
    const data = await requestToken(this.env, {grant_type: 'authorization_code', code, redirect_uri: redirectUri});
    if (!data || (typeof data.scope === 'string' && !data.scope.split(/\s+/).includes('talk_message'))) return null;
    await this.ctx.storage.put('tokens', tokensFrom(data));
    return pending.date;
  }

  async refresh(stored) {
    const data = await requestToken(this.env, {grant_type: 'refresh_token', refresh_token: stored.refreshToken});
    if (!data) {
      await this.ctx.storage.delete('tokens');
      return null;
    }
    const tokens = tokensFrom(data, stored);
    await this.ctx.storage.put('tokens', tokens);
    return tokens;
  }

  async send(parts, lessonUrl) {
    if (this.sending) return {status: 'busy', sent: 0};
    this.sending = true;
    let sent = 0;
    try {
      let tokens = await this.ctx.storage.get('tokens');
      if (tokens && tokens.expiresAt <= Date.now() + tokenMargin) tokens = await this.refresh(tokens);
      if (!tokens) return {status: 'reconnect', sent};
      for (const part of parts) {
        let result = await sendMemo(tokens.accessToken, part, lessonUrl);
        if (result === 'expired') {
          tokens = await this.refresh(tokens);
          result = tokens ? await sendMemo(tokens.accessToken, part, lessonUrl) : 'reconnect';
        }
        if (result !== 'sent') {
          await this.ctx.storage.delete('tokens');
          return {status: 'reconnect', sent};
        }
        sent += 1;
      }
      return {status: 'sent', sent};
    } catch (error) {
      console.error('Kakao memo:', error.message);
      return {status: 'failed', sent};
    } finally {
      this.sending = false;
    }
  }
}
