export interface Config {
  apiBase?: string;
  cookie: string;
  token: string;
  account: string;
  password: string;
  port: number;
  timeoutMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const positive = (key: string, fallback: number, max: number) => {
    if (!env[key]) return fallback;
    const n = Number(env[key]);
    if (!Number.isSafeInteger(n) || n < 1 || n > max) throw new Error(`${key} must be an integer between 1 and ${max}.`);
    return n;
  };
  let apiBase: string | undefined;
  if (env.ZENTAO_BASE_URL?.trim()) {
    let url: URL;
    try { url = new URL(env.ZENTAO_BASE_URL.trim()); }
    catch { throw new Error('ZENTAO_BASE_URL must be an absolute HTTP(S) site URL.'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error('ZENTAO_BASE_URL must be HTTP(S), without embedded credentials, query or fragment.');
    }
    const path = url.pathname.replace(/\/+$/, '');
    if (/\/api\.php\/v\d+$/.test(path) && !path.endsWith('/api.php/v1')) throw new Error('Only REST API v1 is supported.');
    url.pathname = path.endsWith('/api.php/v1') ? `${path}/` : `${path}/api.php/v1/`;
    apiBase = url.toString();
  }
  const cookie = env.ZENTAO_COOKIE?.trim() ?? '';
  if (cookie && (cookie.length > 16_384 || !/^[\x20-\x7e]+$/.test(cookie) ||
    !cookie.split(';').every(part => /^[!#$%&'*+.^_`|~0-9A-Za-z-]+=[\x20-\x7e]*$/.test(part.trim())))) {
    throw new Error('ZENTAO_COOKIE must be a Cookie header value such as name=value; other=value, without control characters (max 16 KiB).');
  }
  return {
    apiBase,
    cookie,
    token: env.ZENTAO_TOKEN?.trim() ?? '',
    account: env.ZENTAO_ACCOUNT?.trim() ?? '',
    password: env.ZENTAO_PASSWORD ?? '',
    port: positive('ZENTAO_PORT', 3335, 65535),
    timeoutMs: positive('ZENTAO_TIMEOUT_MS', 30_000, 300_000),
  };
}
