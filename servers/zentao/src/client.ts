import type { Config } from './config.js';
import { redact, ZentaoError, type ErrorCode } from './errors.js';

export type JsonObject = Record<string, unknown>;
type Fetcher = typeof fetch;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

function withSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export class ZentaoClient {
  private cachedToken?: string;
  private login?: Promise<string>;
  // A bounded history also redacts in-flight results after a token is invalidated.
  private tokenHistory: string[] = [];
  constructor(readonly config: Config, private fetcher: Fetcher = fetch) {}

  sanitize(value: unknown) {
    const cookieSecrets = this.config.cookie ? this.config.cookie.split(';').flatMap(part => {
      const pair = part.trim();
      const separator = pair.indexOf('=');
      const name = pair.slice(0, separator);
      const value = pair.slice(separator + 1);
      // Preference cookies such as lang=zh-cn or lastProduct=1 must not rewrite
      // ordinary business text or IDs. Always redact pairs; redact standalone
      // session/auth values and long opaque values used by other login systems.
      return [pair, ...(/session|sid|auth|token|ticket|secret|key/i.test(name) || value.length >= 16 ? [value] : [])];
    }) : [];
    return redact(value, [this.config.password, this.config.token, this.config.cookie, ...cookieSecrets, ...this.tokenHistory]);
  }

  private async authenticate(): Promise<string | undefined> {
    if (this.config.cookie) return undefined;
    if (this.config.token) return this.config.token;
    if (this.cachedToken) return this.cachedToken;
    if (!this.config.account || !this.config.password) throw new ZentaoError('AUTH_REQUIRED', '请配置 ZENTAO_COOKIE、ZENTAO_TOKEN，或 ZENTAO_ACCOUNT 与 ZENTAO_PASSWORD。');
    if (!this.login) {
      this.login = (async () => {
        const result = await this.send('tokens', 'POST', { account: this.config.account, password: this.config.password }, undefined, AbortSignal.timeout(this.config.timeoutMs), true);
        if (typeof result.token !== 'string' || !result.token || /[\r\n]/.test(result.token)) throw new ZentaoError('INVALID_RESPONSE', '禅道登录响应缺少有效 Token。');
        this.cachedToken = result.token;
        this.tokenHistory.push(result.token);
        if (this.tokenHistory.length > 16) this.tokenHistory.shift();
        return result.token;
      })().finally(() => { this.login = undefined; });
    }
    return this.login;
  }

  async request(path: string, options: { method?: 'GET' | 'POST' | 'PUT'; query?: JsonObject; body?: JsonObject; signal?: AbortSignal; collection?: boolean } = {}): Promise<JsonObject> {
    if (!this.config.apiBase) throw new ZentaoError('CONFIG_ERROR', '请配置 ZENTAO_BASE_URL。');
    const deadline = AbortSignal.timeout(this.config.timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
    const method = options.method ?? 'GET';
    let sent = false;
    let token: string | undefined;
    try {
      signal.throwIfAborted();
      token = await withSignal(this.authenticate(), signal);
      signal.throwIfAborted();
      sent = true;
      const result = await this.send(path, method, options.body, token, signal, false, options.query, options.collection);
      return this.sanitize(result) as JsonObject;
    } catch (error) {
      if (error instanceof ZentaoError && error.code === 'AUTH_FAILED' && token && !this.config.token && this.cachedToken === token) this.cachedToken = undefined;
      const failure = signal.aborted
        ? new ZentaoError(deadline.aborted && !options.signal?.aborted ? 'TIMEOUT' : 'CANCELLED', deadline.aborted && !options.signal?.aborted ? '禅道请求超时。' : '禅道请求已取消。')
        : error instanceof ZentaoError ? error : new ZentaoError('NETWORK_ERROR', '无法连接禅道 API。');
      if (sent && method !== 'GET' && ['NETWORK_ERROR', 'TIMEOUT', 'CANCELLED', 'UPSTREAM_ERROR', 'INVALID_RESPONSE', 'RESPONSE_TOO_LARGE'].includes(failure.code)) failure.outcome = 'unknown';
      throw failure;
    }
  }

  private async send(path: string, method: string, body: JsonObject | undefined, token: string | undefined, signal: AbortSignal, login = false, query?: JsonObject, collection = false): Promise<JsonObject> {
    const url = new URL(path, this.config.apiBase);
    for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined) url.searchParams.set(key, String(value));
    let response: Response;
    try {
      response = await this.fetcher(url, {
        method, signal, redirect: 'manual',
        headers: {
          Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(!login && this.config.cookie ? { Cookie: this.config.cookie } : token ? { Token: token } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      if (signal.aborted) throw new ZentaoError(signal.reason?.name === 'TimeoutError' ? 'TIMEOUT' : 'CANCELLED', '禅道请求超时或已取消。');
      throw new ZentaoError('NETWORK_ERROR', '无法连接禅道 API。');
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new ZentaoError('INVALID_RESPONSE', '禅道 API 返回重定向。请检查站点地址、登录态和 API 路径；服务不会跟随重定向发送凭据。', response.status);
    }
    let data: unknown;
    try {
      const reader = response.body?.getReader();
      const chunks: Uint8Array[] = [];
      let length = 0;
      if (reader) {
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > MAX_RESPONSE_BYTES) { await reader.cancel(); throw new ZentaoError('RESPONSE_TOO_LARGE', '禅道响应超过 4 MiB，请缩小查询范围。'); }
            chunks.push(value);
          }
        } finally { reader.releaseLock(); }
      }
      data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch (error) {
      if (error instanceof ZentaoError) throw error;
      if (signal.aborted) throw error;
      if (response.ok) throw new ZentaoError('INVALID_RESPONSE', '禅道 API 未返回有效 JSON 对象。请检查 REST API 地址和反向代理配置。', response.status);
    }
    const object = data && typeof data === 'object' && !Array.isArray(data) ? data as JsonObject : undefined;
    const failed = object && (object.error !== undefined || object.status === 'fail' || object.result === 'fail');
    if (!response.ok || failed) {
      let code: ErrorCode = 'BUSINESS_ERROR';
      if (response.status === 401 || (login && (response.ok || [400, 422].includes(response.status)))) code = 'AUTH_FAILED';
      else if (response.status === 403) code = 'PERMISSION_DENIED';
      else if (response.status === 404) code = collection ? 'UNSUPPORTED_API' : 'NOT_FOUND';
      else if ([405, 501].includes(response.status)) code = 'UNSUPPORTED_API';
      else if ([400, 422].includes(response.status)) code = 'VALIDATION_ERROR';
      else if (response.status === 429) code = 'RATE_LIMITED';
      else if (response.status >= 500) code = 'UPSTREAM_ERROR';
      const messages: Partial<Record<ErrorCode, string>> = {
        AUTH_FAILED: this.config.cookie ? '禅道 Cookie 无效或会话已过期。请重新登录浏览器、更新 ZENTAO_COOKIE 并重启服务。' : '禅道认证失败或 Token 已过期；账号密码模式将在下一次独立调用重新登录。',
        PERMISSION_DENIED: '当前账号没有此操作权限。', NOT_FOUND: '对象不存在、不可访问，或当前版本不支持此接口。',
        UNSUPPORTED_API: '当前实例未提供此 REST API，或代理未正确转发该接口。',
        VALIDATION_ERROR: '禅道拒绝参数，请检查字段及实例必填项配置。', RATE_LIMITED: '禅道限制了请求频率。', UPSTREAM_ERROR: '禅道服务发生错误。',
      };
      const details = object ? this.sanitize(object.error ?? object.message) : undefined;
      // Never echo an HTML login page, raw fetch error, credentials, or an unbounded error body.
      const bounded = details === undefined ? undefined : JSON.stringify(details).slice(0, 2000);
      throw new ZentaoError(code, messages[code] ?? '禅道业务操作失败。', response.status, bounded);
    }
    if (!object) throw new ZentaoError('INVALID_RESPONSE', '禅道 API 未返回 JSON 对象。', response.status);
    return object;
  }
}
