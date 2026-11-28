import { authorizationFromCookie } from './auth.js';

export class LanhuError extends Error {
  stage?: string;
  constructor(public readonly code: string, message: string, public readonly details?: unknown) {
    super(message);
    this.name = 'LanhuError';
  }
}

export function redact(value: unknown, secrets: string[] = [], stripUrlQueries = true): unknown {
  const sensitive = /(^|[_-])(authorization|cookies?|credentials?|jwt|password|secret|session|(?:access[_-]?|refresh[_-]?)?token)([_-]|$)/i;
  const tokens = secrets.flatMap(s => {
    const authorization = authorizationFromCookie(s);
    const decodedToken = authorization ? Buffer.from(authorization.slice(6), 'base64').toString('utf8').slice(0, -1) : '';
    return [s, ...(authorization ? [authorization, ...(authorization.slice(6).length >= 12 ? [authorization.slice(6)] : []), ...(decodedToken.length >= 8 ? [decodedToken] : [])] : []), ...s.split(';').flatMap(pair => { const eq = pair.indexOf('='); const value = pair.slice(eq + 1).trim(); return eq >= 0 ? [pair.trim(), ...(value.length >= 8 ? [value] : [])] : []; })];
  }).filter(Boolean).sort((a, b) => b.length - a.length);
  function visit(input: unknown): unknown {
    if (Array.isArray(input)) return input.map(visit);
    if (input && typeof input === 'object') {
      return Object.fromEntries(Object.entries(input).map(([key, val]) => [key, sensitive.test(key) ? '[REDACTED]' : visit(val)]));
    }
    if (typeof input !== 'string') return input;
    let text = input;
    for (const secret of tokens) text = text.split(secret).join('[REDACTED]');
    return text
      .replace(/Bearer\s+[A-Za-z0-9._~+\/-]+/gi, 'Bearer [REDACTED]')
      .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]')
      .replace(/https?:\/\/[^\s<>"']+/g, (raw) => {
        try {
          const url = new URL(raw);
          url.username = ''; url.password = '';
          if (url.hostname === 'lanhuapp.com' && url.pathname === '/web/' && url.hash.startsWith('#/item/project/')) {
            const [route, query = ''] = url.hash.slice(1).split('?');
            const allowed = new URLSearchParams();
            for (const [key, val] of new URLSearchParams(query)) if (['pid', 'tid', 'image_id', 'docId', 'versionId'].includes(key) && /^[\w:;-]+$/.test(val)) allowed.set(key, val);
            url.search = ''; url.hash = `${route}?${allowed}`;
          } else if (stripUrlQueries) { url.search = ''; url.hash = ''; }
          return url.toString();
        } catch { return '[REDACTED_URL]'; }
      });
  }
  return visit(value);
}
