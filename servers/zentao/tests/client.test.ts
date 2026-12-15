import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.js';
import { ZentaoClient } from '../src/client.js';
import { createTools } from '../src/tools.js';

const configuration = (env: Record<string, string> = {}) => loadConfig({ ZENTAO_BASE_URL: 'https://example.test/zentao/', ZENTAO_TOKEN: 'private-token', ...env });
const json = (data: unknown, status = 200) => Response.json(data, { status });

describe('configuration and REST authentication', () => {
  it('preserves deployment paths and accepts the full v1 base', () => {
    for (const path of ['/zentao', '/zentao/', '/zentao/api.php/v1', '/zentao/api.php/v1/']) {
      expect(configuration({ ZENTAO_BASE_URL: `https://example.test${path}` }).apiBase).toBe('https://example.test/zentao/api.php/v1/');
    }
    expect(configuration({ ZENTAO_BASE_URL: 'https://example.test/' }).apiBase).toBe('https://example.test/api.php/v1/');
    expect(configuration({ ZENTAO_BASE_URL: 'https://example.test:8000/' }).apiBase).toBe('https://example.test:8000/api.php/v1/');
    for (const value of ['file:///tmp/x', 'https://user:password@example.test', 'https://example.test/?token=secret', 'https://example.test/#x', 'https://example.test/api.php/v2']) {
      expect(() => configuration({ ZENTAO_BASE_URL: value })).toThrow();
    }
    for (const value of ['0', '-1', '1.5', '65536']) expect(() => configuration({ ZENTAO_PORT: value })).toThrow();
  });

  it('prefers the explicit Token header over account/password and sends one page', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json({ products: [], page: 2, limit: 20, total: 0 }));
    const client = new ZentaoClient(configuration({ ZENTAO_ACCOUNT: 'user', ZENTAO_PASSWORD: 'private-password' }), fetcher);
    await client.request('products', { query: { page: 2, limit: 20, status: 'all' } });
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toBe('https://example.test/zentao/api.php/v1/products?page=2&limit=20&status=all');
    expect(init?.headers).toMatchObject({ Token: 'private-token' });
    expect(init?.redirect).toBe('manual');
  });

  it('merges parallel logins and refreshes only on the next independent call after 401', async () => {
    let logins = 0, expired = false;
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (String(url).endsWith('/tokens')) {
        logins++;
        expect(JSON.parse(init!.body as string)).toEqual({ account: 'user', password: 'private-password' });
        await new Promise(resolve => setTimeout(resolve, 10));
        return json({ token: `login-token-${logins}` }, 201);
      }
      return expired ? json({ error: 'Unauthorized' }, 401) : json({ products: [] });
    });
    const client = new ZentaoClient(configuration({ ZENTAO_TOKEN: '', ZENTAO_ACCOUNT: 'user', ZENTAO_PASSWORD: 'private-password' }), fetcher);
    await Promise.all([client.request('products'), client.request('products'), client.request('products')]);
    expect(logins).toBe(1);
    expired = true;
    const before = fetcher.mock.calls.length;
    await expect(client.request('tasks/4/start', { method: 'POST', body: { left: 2 } })).rejects.toMatchObject({ code: 'AUTH_FAILED' });
    expect(fetcher.mock.calls.length - before).toBe(1);
    expired = false;
    await client.request('products');
    expect(logins).toBe(2);
  });

  it('cancels one login waiter without aborting login for another caller', async () => {
    let logins = 0;
    const fetcher = vi.fn<typeof fetch>(async url => {
      if (String(url).endsWith('/tokens')) {
        logins++;
        await new Promise(resolve => setTimeout(resolve, 30));
        return json({ token: 'shared-login-token' });
      }
      return json({ products: [] });
    });
    const client = new ZentaoClient(configuration({ ZENTAO_TOKEN: '', ZENTAO_ACCOUNT: 'user', ZENTAO_PASSWORD: 'password' }), fetcher);
    const controller = new AbortController();
    const cancelled = client.request('products', { signal: controller.signal });
    const other = client.request('products');
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ code: 'CANCELLED' });
    await expect(other).resolves.toEqual({ products: [] });
    expect(logins).toBe(1);
  });

  it('reports missing configuration and credentials without network traffic', async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(new ZentaoClient(loadConfig({}), fetcher).request('products')).rejects.toMatchObject({ code: 'CONFIG_ERROR' });
    await expect(new ZentaoClient(configuration({ ZENTAO_TOKEN: '' }), fetcher).request('products')).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('uses Cookie directly for reads and writes, ahead of Token and account/password', async () => {
    const cookie = 'zentaosid=session-fixture-value; gatewayAuth=gateway-fixture-value';
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json({ id: 5 }));
    const client = new ZentaoClient(configuration({ ZENTAO_COOKIE: cookie, ZENTAO_ACCOUNT: 'user', ZENTAO_PASSWORD: 'private-password' }), fetcher);
    await client.request('products');
    await client.request('tasks/5', { method: 'PUT', body: { name: 'updated' } });
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetcher.mock.calls) {
      expect(String(url)).not.toContain('/tokens');
      expect(init?.headers).toMatchObject({ Cookie: cookie });
      expect(new Headers(init?.headers).has('Token')).toBe(false);
      expect(init?.redirect).toBe('manual');
    }
  });

  it('reports expired Cookie without falling back to other credentials or replaying a write', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json({ error: 'session-fixture-value expired' }, 401));
    const client = new ZentaoClient(configuration({ ZENTAO_COOKIE: 'zentaosid=session-fixture-value', ZENTAO_ACCOUNT: 'user', ZENTAO_PASSWORD: 'password' }), fetcher);
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await client.request('bugs/8/close', { method: 'POST', body: {} });
        expect.fail('Expected failure');
      } catch (error) {
        expect(error).toMatchObject({ code: 'AUTH_FAILED' });
        expect((error as Error).message).toContain('ZENTAO_COOKIE');
        expect(JSON.stringify(error)).not.toContain('session-fixture-value');
      }
    }
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls.every(([url]) => String(url).endsWith('/bugs/8/close'))).toBe(true);
  });

  it('redacts full Cookie and individual cookie values in successful data and diagnostics', async () => {
    const cookie = 'zentaosid=session-fixture-value; gatewayAuth=gateway-fixture-value';
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json({ products: [], cookie, description: 'session-fixture-value gateway-fixture-value' }));
    const client = new ZentaoClient(configuration({ ZENTAO_COOKIE: cookie }), fetcher);
    const data = await client.request('products');
    expect(JSON.stringify(data)).not.toMatch(/session-fixture-value|gateway-fixture-value/);
    const diagnose = await createTools(client).find(t => t.name === 'zentao_diagnose')!.execute({});
    expect(diagnose).toMatchObject({ ok: true, configuration: { authMode: 'cookie' } });
    expect(JSON.stringify(diagnose)).not.toMatch(/session-fixture-value|gateway-fixture-value/);
  });

  it('does not follow a login redirect or forward Cookie to another origin', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 302, headers: { location: 'https://other.test/login' } }));
    const client = new ZentaoClient(configuration({ ZENTAO_COOKIE: 'zentaosid=session-fixture-value' }), fetcher);
    await expect(client.request('products')).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 302 });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('preserves business text and string IDs when browser Cookie includes preference values', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json({ id: '137', title: 'online', language: 'zh-cn', description: 'session-fixture-value', cookiePair: 'lastProduct=1' }));
    const client = new ZentaoClient(configuration({ ZENTAO_COOKIE: 'zentaosid=session-fixture-value; lang=zh-cn; keepLogin=on; lastProduct=1' }), fetcher);
    const data = await client.request('bugs/137');
    expect(data).toMatchObject({ id: '137', title: 'online', language: 'zh-cn', description: '[REDACTED]', cookiePair: '[REDACTED]' });
  });

  it.each(['zentaosid=secret\r\nX-Injected: header', 'Cookie: zentaosid=secret', 'missingEquals', 'sid=' + 'x'.repeat(16_384)])('rejects malformed Cookie configuration', value => {
    expect(() => configuration({ ZENTAO_COOKIE: value })).toThrow('ZENTAO_COOKIE');
  });
});

describe('failures, cancellation and credential redaction', () => {
  it.each([
    [400, 'VALIDATION_ERROR'], [401, 'AUTH_FAILED'], [403, 'PERMISSION_DENIED'], [404, 'NOT_FOUND'],
    [405, 'UNSUPPORTED_API'], [422, 'VALIDATION_ERROR'], [429, 'RATE_LIMITED'], [500, 'UPSTREAM_ERROR'],
  ])('maps HTTP %s to %s without replaying a write', async (status, code) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json({ error: { message: 'bad private-token private-password', token: 'another-secret' } }, status));
    const client = new ZentaoClient(configuration({ ZENTAO_PASSWORD: 'private-password' }), fetcher);
    try {
      await client.request('bugs/8/close', { method: 'POST', body: {} });
      expect.fail('Expected failure');
    } catch (error) {
      expect(error).toMatchObject({ code });
      expect(JSON.stringify(error)).not.toMatch(/private-token|private-password|another-secret/);
    }
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('separates unavailable collection APIs from missing objects and handles 200 business errors', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ error: 'not found' }, 404)).mockResolvedValueOnce(json({ result: 'fail', message: 'business failure' }));
    const client = new ZentaoClient(configuration(), fetcher);
    await expect(client.request('modules', { collection: true })).rejects.toMatchObject({ code: 'UNSUPPORTED_API' });
    await expect(client.request('bugs/1')).rejects.toMatchObject({ code: 'BUSINESS_ERROR' });
  });

  it('rejects invalid JSON, oversized bodies and redirects without following them', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('<html>login private-token</html>'))
      .mockResolvedValueOnce(new Response('x'.repeat(4 * 1024 * 1024 + 1)))
      .mockResolvedValueOnce(new Response('', { status: 302, headers: { location: 'https://other.test' } }));
    const client = new ZentaoClient(configuration(), fetcher);
    for (const code of ['INVALID_RESPONSE', 'RESPONSE_TOO_LARGE', 'INVALID_RESPONSE']) {
      await expect(client.request('tasks/1', { method: 'PUT', body: { name: 'x' } })).rejects.toMatchObject({ code, outcome: 'unknown' });
    }
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it.each(['timeout', 'cancel', 'network'])('marks %s write results unknown and never retries', async kind => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (kind === 'network') throw new Error('secret transport private-token');
      return new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true }));
    });
    const client = new ZentaoClient(configuration({ ZENTAO_TIMEOUT_MS: '20' }), fetcher);
    const controller = new AbortController();
    const pending = client.request('bugs/1/close', { method: 'POST', body: {}, signal: controller.signal });
    if (kind === 'cancel') setTimeout(() => controller.abort(), 5);
    await expect(pending).rejects.toMatchObject({ code: kind === 'timeout' ? 'TIMEOUT' : kind === 'cancel' ? 'CANCELLED' : 'NETWORK_ERROR', outcome: 'unknown' });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('redacts sensitive keys and configured credentials in successful results too', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json({ id: 1, token: 'upstream-secret', description: 'private-token private-password', nested: { password: 'different-secret' } }));
    const data = await new ZentaoClient(configuration({ ZENTAO_PASSWORD: 'private-password' }), fetcher).request('bugs/1');
    expect(JSON.stringify(data)).not.toMatch(/private-token|private-password|upstream-secret|different-secret/);
  });
});

describe('bounded list results', () => {
  it('locally pages builds and flattened modules when upstream has no pagination', async () => {
    const fetcher = vi.fn<typeof fetch>(async url => String(url).includes('/modules')
      ? json({ modules: [{ id: 1, name: 'root', children: [{ id: 2, parent: 1 }, { id: 3, parent: 1 }] }] })
      : json({ builds: [{ id: 1 }, { id: 2 }, { id: 3 }] }));
    const tools = createTools(new ZentaoClient(configuration(), fetcher));
    const call = (name: string, args: unknown) => tools.find(t => t.name === name)!.execute(args);
    expect(await call('zentao_list_builds', { projectId: 1, page: 2, limit: 2 })).toMatchObject({ items: [{ id: 3 }], total: 3, nextPage: null, pagination: 'local' });
    expect(await call('zentao_list_modules', { objectId: 1, type: 'task', limit: 1 })).toMatchObject({ items: [{ id: 1, name: 'root' }], total: 3, nextPage: 2, pagination: 'local' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
