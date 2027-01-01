import {DurableObject} from 'cloudflare:workers';

const tokenUrl = 'https://kauth.kakao.com/oauth/token';
const memoUrl = 'https://kapi.kakao.com/v2/api/talk/memo/send';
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

async function sendMemo(accessToken, templateId, args) {
  const response = await fetch(memoUrl, {
    method: 'POST',
    headers: {Authorization: `Bearer ${accessToken}`},
    body: new URLSearchParams({template_id: templateId, template_args: JSON.stringify(args)}),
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

  async send(args) {
    if (this.sending) return 'busy';
    this.sending = true;
    try {
      const templateId = this.env.KAKAO_MEMO_TEMPLATE_ID;
      if (!/^\d+$/.test(templateId ?? '')) throw new Error('Kakao memo template is not configured.');
      let tokens = await this.ctx.storage.get('tokens');
      if (tokens && tokens.expiresAt <= Date.now() + tokenMargin) tokens = await this.refresh(tokens);
      if (!tokens) return 'reconnect';
      let result = await sendMemo(tokens.accessToken, templateId, args);
      if (result === 'expired') {
        tokens = await this.refresh(tokens);
        result = tokens ? await sendMemo(tokens.accessToken, templateId, args) : 'reconnect';
      }
      if (result === 'sent') return result;
      await this.ctx.storage.delete('tokens');
      return 'reconnect';
    } catch (error) {
      console.error('Kakao memo:', error.message);
      return 'failed';
    } finally {
      this.sending = false;
    }
  }
}
