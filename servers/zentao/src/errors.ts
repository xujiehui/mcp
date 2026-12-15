export type ErrorCode = 'CONFIG_ERROR' | 'AUTH_REQUIRED' | 'AUTH_FAILED' | 'PERMISSION_DENIED' |
  'NOT_FOUND' | 'UNSUPPORTED_API' | 'VALIDATION_ERROR' | 'BUSINESS_ERROR' | 'RATE_LIMITED' |
  'UPSTREAM_ERROR' | 'INVALID_RESPONSE' | 'RESPONSE_TOO_LARGE' | 'NETWORK_ERROR' | 'TIMEOUT' | 'CANCELLED' | 'INTERNAL_ERROR';

export class ZentaoError extends Error {
  outcome?: 'unknown';
  constructor(public code: ErrorCode, message: string, public status?: number, public details?: unknown) {
    super(message);
  }
  toJSON() {
    return {
      code: this.code, message: this.message,
      ...(this.status === undefined ? {} : { status: this.status }),
      ...(this.details === undefined ? {} : { details: this.details }),
      ...(this.outcome ? { outcome: this.outcome, nextStep: '写入结果不确定。请先查询目标对象确认结果，不要直接重复提交。' } : {}),
    };
  }
}

const sensitiveKey = /^(?:token|password|passwd|pwd|authorization|cookie|set-cookie|secret|authkey|apikey|sessionid|sessionkey|credential)$/i;
export function redact(value: unknown, secrets: string[]): unknown {
  if (typeof value === 'string') {
    let safe = value;
    for (const secret of secrets.filter(Boolean).sort((a, b) => b.length - a.length)) safe = safe.split(secret).join('[REDACTED]');
    return safe.replace(/\b(?:Bearer|Token)\s+[A-Za-z0-9._~+/=-]+/gi, '[REDACTED]');
  }
  if (Array.isArray(value)) return value.map(item => redact(item, secrets));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sensitiveKey.test(key) ? '[REDACTED]' : redact(item, secrets)]));
  }
  return value;
}
