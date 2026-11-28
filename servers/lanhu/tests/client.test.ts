import { describe, it, expect, vi } from 'vitest';
import { LanhuClient, parseLanhuUrl, readLimited } from '../src/client.js';
import { loadConfig, ddsAuthSource } from '../src/config.js';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { redact } from '../src/errors.js';
import { fixtureConfig, fixtureFetcher, url, projectUrl, source } from './fixtures.js';
const cfg = () => fixtureConfig('/tmp/lanhu-client-tests');
describe('Lanhu API contract and credentials', () => {
  it('parses canonical fragments, aliases and historical versions without authentication', () => {
    expect(parseLanhuUrl(`${url}&versionId=v1`)).toMatchObject({ teamId: 'TEAM', projectId: 'PROJECT', imageId: 'DESIGN', versionId: 'v1' });
    expect(parseLanhuUrl('https://lanhuapp.com/web/#/item/project/detailDetach?project_id=P&docId=I')).toMatchObject({ projectId: 'P', imageId: 'I', teamId: null });
    expect(parseLanhuUrl(projectUrl).imageId).toBe(null);
    expect(() => parseLanhuUrl(`${url}&docId=OTHER`)).toThrow(/Conflicting/);
    for (const value of ['http://lanhuapp.com/web/#/item/project/product?pid=P', 'https://evil.test/web/#/item/project/product?pid=P', 'https://lanhuapp.com/link/test', 'https://lanhuapp.com/web/#/item/project/product?pid=a%2Fb']) expect(() => parseLanhuUrl(value)).toThrow();
  });
  it('preserves safe design links while redacting Cookie values and resource signatures', () => {
    const result = JSON.stringify(redact({ url, raw: 'session=fixture-session-value', secret: 'x', image: 'https://lanhuapp.com/file.png?Signature=ABC', message: 'fixture-session-value' }, ['session=fixture-session-value']));
    expect(result).toContain('image_id=DESIGN'); expect(result).not.toContain('fixture-session-value'); expect(result).not.toContain('Signature');
  });
  it('lists designs and groups within API budget, retaining usable URLs', async () => {
    const mock = fixtureFetcher(), c = new LanhuClient(cfg(), mock.fetcher);
    const list = await c.listPages(projectUrl);
    expect(list.groups[0].name).toBe('Auth'); expect(parseLanhuUrl(list.nodes[0].url).imageId).toBe('DESIGN');
    mock.calls.length = 0; await c.listPages(projectUrl, 1, 1); expect(mock.calls).toHaveLength(1);
  });
  it('selects exact version and does not send credentials to original JSON or CDN', async () => {
    const mock = fixtureFetcher(), c = new LanhuClient(cfg(), mock.fetcher);
    const data = await c.getDesign(`${url}&versionId=v1`);
    expect(data.version.id).toBe('v1'); expect(data.node.preview.normal).toContain('v1.png');
    expect(mock.calls.find(x => x.url.pathname.endsWith('v1.json'))).toBeTruthy();
    expect(new Headers(mock.calls[0].init?.headers).get('cookie')).toBe(cfg().cookie);
    expect(new Headers(mock.calls[0].init?.headers).get('referer')).toBe('https://lanhuapp.com/web/');
    expect(new Headers(mock.calls[1].init?.headers).has('cookie')).toBe(false);
    await expect(c.getDesign(`${url}&versionId=MISSING`)).rejects.toMatchObject({ code: 'VERSION_UNAVAILABLE' });
    expect(mock.calls.every(x => x.init?.redirect === 'error')).toBe(true);
  });
  it('binds cursors to design identity and version even when source bytes match', async () => {
    const c = new LanhuClient(cfg(), fixtureFetcher().fetcher);
    const a = await c.getDesign(url), b = await c.getDesign(`${url}&versionId=v1`);
    expect(a.revision).not.toBe(b.revision);
    expect(() => b.document.tree({ maxNodes: 1, cursor: a.document.tree({ maxNodes: 1 }).nextCursor! })).toThrow(/changed/);
  });
  it('uses independent DDS Cookie only for DDS API and never overrides source CSS', async () => {
    const mock = fixtureFetcher(), c = new LanhuClient(fixtureConfig('/tmp/lanhu-client-tests', { LANHU_DDS_COOKIE: 'dds=separate-cookie' }), mock.fetcher);
    const data = await c.getDesign(url);
    const ddsCall = mock.calls.find(x => x.url.hostname === 'dds.lanhuapp.com')!;
    expect(new Headers(ddsCall.init?.headers).get('cookie')).toBe('dds=separate-cookie');
    expect(new Headers(mock.calls.find(x => x.url.pathname === '/api/project/image')!.init?.headers).get('cookie')).toBe(cfg().cookie);
    expect(new Headers(mock.calls.find(x => x.url.pathname === '/dds.json')!.init?.headers).has('cookie')).toBe(false);
    expect(data.dds.available).toBe(true); expect(data.document.style(data.document.select('title')).css.color).toBe('#123456');
  });
  it('reuses the main Cookie for same-version DDS without forwarding it to source or schema storage', async () => {
    const mock = fixtureFetcher(), config = cfg();
    const data = await new LanhuClient(config, mock.fetcher).getDesign(`${url}&versionId=v1`);
    const ddsCall = mock.calls.find(x => x.url.hostname === 'dds.lanhuapp.com')!;
    expect(ddsCall.url.pathname).toBe('/api/dds/image/store_schema_revise');
    expect(ddsCall.url.searchParams.get('version_id')).toBe('v1');
    expect(new Headers(ddsCall.init?.headers).get('cookie')).toBe(config.cookie);
    expect(config.ddsCookie).toBe(''); expect(ddsAuthSource(config)).toBe('LANHU_COOKIE');
    expect(data.dds.available).toBe(true);
    const style = data.document.style(data.document.select('title'));
    expect(style.css.color).toBe('#123456'); expect(style.layoutHints.source).toBe('dds-derived-layout');
    for (const call of mock.calls.filter(call => !call.url.pathname.startsWith('/api/'))) {
      expect(new Headers(call.init?.headers).has('cookie')).toBe(false);
      expect(new Headers(call.init?.headers).has('authorization')).toBe(false);
    }
  });
  it('can disable DDS even when a shared or override Cookie is present', async () => {
    const mock = fixtureFetcher(), config = fixtureConfig('/tmp/lanhu-client-tests', { LANHU_DDS_ENABLED: 'false', LANHU_DDS_COOKIE: 'dds=override-cookie' });
    const client = new LanhuClient(config, mock.fetcher), data = await client.getDesign(url);
    expect(data.dds).toEqual({ available: false, reason: 'DDS_DISABLED' });
    expect(data.document.entries.length).toBeGreaterThan(0); expect(ddsAuthSource(config)).toBe(null);
    expect(mock.calls.some(call => call.url.hostname === 'dds.lanhuapp.com')).toBe(false);
    await expect(client.api('/api/dds/image/store_schema_revise', { version_id: 'v1' }, {}, true)).rejects.toMatchObject({ code: 'DDS_DISABLED' });
  });
  it('supplies the public Lanhu page Referer to approved download origins without credentials', async () => {
    const fetcher = vi.fn(async (_url: any, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      return headers.get('referer') === 'https://lanhuapp.com/web/'
        ? new Response('image') : new Response('', { status: 403 });
    });
    const client = new LanhuClient(cfg(), fetcher as typeof fetch);
    for (const origin of ['https://alipic.lanhuapp.com', 'https://lanhu.oss-cn-beijing.aliyuncs.com', 'https://lanhu-dds-backend.oss-cn-beijing.aliyuncs.com']) {
      expect((await client.fetchBinary(`${origin}/preview.png?Signature=fixture`)).buffer.toString()).toBe('image');
    }
    expect(fetcher).toHaveBeenCalledTimes(3);
    for (const [, init] of fetcher.mock.calls) {
      const headers = new Headers(init?.headers);
      expect([...headers.keys()]).toEqual(['referer']);
      expect(init?.redirect).toBe('error');
    }
  });
  it.each(['shared', 'override'])('continues original source reads when %s DDS authentication fails', async mode => {
    const mock = fixtureFetcher(), ddsRequests = vi.fn(async () => new Response('', { status: 401 }));
    const c = new LanhuClient(fixtureConfig('/tmp/lanhu-client-tests', mode === 'override' ? { LANHU_DDS_COOKIE: 'dds=other' } : {}), (async (v: any, init: any) => String(v).includes('dds.lanhuapp.com') ? ddsRequests() : mock.fetcher(v, init)) as typeof fetch);
    const data = await c.getDesign(url);
    expect(data.dds).toMatchObject({ available: false, reason: 'AUTH_EXPIRED' });
    expect(data.document.style(data.document.select('title')).css.color).toBe('#123456');
    expect(ddsRequests).toHaveBeenCalledTimes(1);
  });
  it('surfaces business failures inside HTTP 200 and requires local credentials', async () => {
    const expired = new LanhuClient(cfg(), (async () => new Response(JSON.stringify({ code: '401', msg: 'fixture-session-value' }))) as typeof fetch);
    await expect(expired.getDesign(url)).rejects.toMatchObject({ code: 'AUTH_EXPIRED' });
    await expect(new LanhuClient(loadConfig({}), fixtureFetcher().fetcher).getDesign(url)).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
  });
  it.each([['10011', 'DDS_VERSION_UNAVAILABLE', false], ['59999', 'UPSTREAM_ERROR', true]])('reports DDS business code %s without losing the selected original version', async (upstreamCode, reason, retryable) => {
    const mock = fixtureFetcher();
    const client = new LanhuClient(cfg(), (async (input: any, init?: RequestInit) => new URL(input).hostname === 'dds.lanhuapp.com'
      ? new Response(JSON.stringify({ code: upstreamCode, msg: 'fixture-session-value https://lanhuapp.com/private?Signature=private' })) : mock.fetcher(input, init)) as typeof fetch);
    const data = await client.diagnostics.run('test-dds', () => client.getDesign(`${url}&versionId=v1`));
    expect(data.dds).toMatchObject({ available: false, reason, stage: 'dds-api', upstreamCode, httpStatus: 200, retryable });
    expect(data.dds.suggestedAction).toBeTruthy();
    expect(JSON.stringify(data.dds)).not.toContain('fixture-session-value'); expect(JSON.stringify(data.dds)).not.toContain('Signature=');
    expect(data.version.id).toBe('v1'); expect(data.node.preview.normal).toContain('v1.png');
    expect(data.document.style(data.document.select('title')).css.color).toBe('#123456');
    expect(data.document.capabilities().dds).toEqual(data.dds);
    expect(mock.calls.some(call => call.url.pathname === '/dds.json')).toBe(false);
    expect(client.diagnostics.snapshot().recent[0].phases).toContainEqual(expect.objectContaining({ stage: 'dds-api', code: reason }));
  });
  it.each([undefined, 'v1'])('reports the web plugin-switch hint only for the latest version, requested=%s', async requested => {
    const mock = fixtureFetcher();
    const client = new LanhuClient(cfg(), (async (input: any, init?: RequestInit) => {
      const target = new URL(input);
      if (target.hostname === 'dds.lanhuapp.com') return new Response(JSON.stringify({ code: '10011' }));
      const response = await mock.fetcher(input, init);
      if (target.pathname !== '/api/project/image') return response;
      const body = await response.json(); body.result.dds_jump_status = 4;
      return new Response(JSON.stringify(body));
    }) as typeof fetch);
    const data = await client.getDesign(requested ? `${url}&versionId=${requested}` : url);
    expect(data.dds).toMatchObject({ reason: 'DDS_VERSION_UNAVAILABLE', upstreamCode: '10011' });
    if (requested) { expect(data.dds.webEntry).toBeUndefined(); expect(data.dds.suggestedAction).not.toContain('重新上传'); }
    else { expect(data.dds.webEntry).toMatchObject({ status: 4, scope: 'latest-design' }); expect(data.dds.suggestedAction).toContain('设计图转代码'); }
    expect(data.document.capabilities().dds).toEqual(data.dds);
    expect(data.node.preview.normal).toContain(requested ?? 'v2');
  });
  it('does not assign DDS-specific meaning to a main API business code', async () => {
    const client = new LanhuClient(cfg(), (async () => new Response(JSON.stringify({ code: '10011', msg: 'other main API error' }))) as typeof fetch);
    await expect(client.getDesign(url)).rejects.toMatchObject({ code: 'UPSTREAM_ERROR', stage: 'lanhu-api', details: { upstreamCode: '10011', httpStatus: 200 } });
  });
  it('does not accept missing raw source, mismatched designs or arbitrary resource origins', async () => {
    const c = new LanhuClient(cfg(), fixtureFetcher().fetcher);
    for (const link of ['https://evil.test/a', 'http://lanhuapp.com/a', 'https://lanhuapp.com:444/a', 'https://user:pass@lanhuapp.com/a', 'https://127.0.0.1/a']) await expect(c.fetchBinary(link)).rejects.toMatchObject({ code: 'INVALID_ASSET' });
    const mismatch = new LanhuClient(cfg(), (async () => new Response(JSON.stringify({ code: '00000', result: { id: 'OTHER' } }))) as typeof fetch);
    await expect(mismatch.getDesign(url)).rejects.toMatchObject({ code: 'DESIGN_MISMATCH' });
    await expect(c.getDesign(projectUrl)).rejects.toMatchObject({ code: 'DESIGN_REQUIRED' });
  });
  it('bounds streaming bodies regardless of content-length and handles invalid JSON', async () => {
    await expect(readLimited(new Response('123456'), 3)).rejects.toMatchObject({ code: 'SIZE_LIMIT' });
    await expect(readLimited(new Response('x', { headers: { 'content-length': '100' } }), 3)).rejects.toMatchObject({ code: 'SIZE_LIMIT' });
    await expect(new LanhuClient(cfg(), (async () => new Response('<html>login</html>')) as typeof fetch).getDesign(url)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
  it('retries transient responses within bounds but never replays authentication failures', async () => {
    const mock = fixtureFetcher(); let count = 0;
    const retry = new LanhuClient(cfg(), (async (v: any, init: any) => ++count === 1 ? new Response('', { status: 429, headers: { 'retry-after': '0' } }) : mock.fetcher(v, init)) as typeof fetch);
    await retry.getDesign(url); expect(count).toBe(5);
    const failed = vi.fn(async () => new Response('', { status: 403 }));
    await expect(new LanhuClient(cfg(), failed as typeof fetch).getDesign(url)).rejects.toMatchObject({ code: 'FORBIDDEN' }); expect(failed).toHaveBeenCalledTimes(1);
  });
  it('merges concurrent reads; cancelling one waiter leaves another active', async () => {
    const mock = fixtureFetcher(); let unblock!: () => void;
    const gate = new Promise<void>(r => { unblock = r; });
    const c = new LanhuClient(cfg(), (async (v: any, init: any) => { await gate; return mock.fetcher(v, init); }) as typeof fetch);
    const controller = new AbortController(), a = c.getDesign(url, { signal: controller.signal }), b = c.getDesign(url);
    controller.abort(); await expect(a).rejects.toMatchObject({ code: 'CANCELLED' }); unblock();
    await b; expect(mock.calls).toHaveLength(4); await c.getDesign(url); expect(mock.calls).toHaveLength(4);
    await c.getDesign(url, { forceRefresh: true }); expect(mock.calls).toHaveLength(8);
    c.clearCache(); expect(c.cacheStats().entries).toBe(0);
  });
  it('aborts upstream when the last waiter cancels and enforces deadlines', async () => {
    let signal: AbortSignal | undefined;
    const fetcher = (async (_v: any, init: RequestInit) => { signal = init.signal!; return new Promise((_r, reject) => signal!.addEventListener('abort', () => reject(signal!.reason))); }) as typeof fetch;
    const c = new LanhuClient(cfg(), fetcher), controller = new AbortController();
    const request = c.getDesign(url, { signal: controller.signal }); controller.abort();
    await expect(request).rejects.toMatchObject({ code: 'CANCELLED' }); expect(signal?.aborted).toBe(true);
    await expect(new LanhuClient(fixtureConfig('/tmp/lanhu-client-tests', { LANHU_TIMEOUT_MS: '10' }), fetcher).getDesign(url)).rejects.toMatchObject({ code: 'TIMEOUT' });
  });
  it('paginates project lists and rejects stale list cursors', async () => {
    const mock = fixtureFetcher(); let expanded = false;
    const fetcher = (async (u: any, init: any) => {
      const response = await mock.fetcher(u, init);
      if (String(u).includes('/api/project/images?')) {
        const body = await response.json(); body.data.images.push({ id: 'OTHER', name: expanded ? 'Changed' : 'Second' });
        return new Response(JSON.stringify(body));
      }
      return response;
    }) as typeof fetch;
    const c = new LanhuClient(cfg(), fetcher), first = await c.listPages(projectUrl, 1);
    expect(first.nextCursor).toBeTruthy();
    expect((await c.listPages(projectUrl, 1, 50, { cursor: first.nextCursor! })).nodes[0].id).toBe('OTHER');
    expanded = true;
    await expect(c.listPages(projectUrl, 1, 50, { cursor: first.nextCursor! })).rejects.toMatchObject({ code: 'STALE_CURSOR' });
  });
  it('does not redact ordinary design digits because a preference Cookie has a short value', () => {
    expect(redact({ color: '#123456', text: '1' }, ['preference=1; session=fixture-session-value'])).toEqual({ color: '#123456', text: '1' });
  });
  it('isolates persistent data for different configured sessions', () => {
    const a = cfg(), b = fixtureConfig('/tmp/lanhu-client-tests', { LANHU_COOKIE: 'session=other-account' });
    expect(a.assetDir).not.toBe(b.assetDir); expect(a.componentMapPath).not.toBe(b.componentMapPath); expect(a.snapshotDir).not.toBe(b.snapshotDir);
    expect(() => loadConfig({ LANHU_COOKIE: 'a=b\r\nInjected: x' })).toThrow();
  });
  it('preserves legacy storage paths when shared-cookie DDS is enabled or disabled', () => {
    const config = cfg(), disabled = fixtureConfig('/tmp/lanhu-client-tests', { LANHU_DDS_ENABLED: 'false' });
    const namespace = createHash('sha256').update(JSON.stringify([config.cookie, ''])).digest('hex').slice(0, 24);
    expect(config.assetDir).toBe(join('/tmp/lanhu-client-tests/assets', namespace));
    expect(config.assetDir).toBe(disabled.assetDir); expect(config.componentMapPath).toBe(disabled.componentMapPath); expect(config.snapshotDir).toBe(disabled.snapshotDir);
    const override = fixtureConfig('/tmp/lanhu-client-tests', { LANHU_DDS_COOKIE: config.cookie });
    expect(override.assetDir).not.toBe(config.assetDir); expect(ddsAuthSource(override)).toBe('LANHU_DDS_COOKIE');
    expect(ddsAuthSource(loadConfig({}))).toBe(null);
    expect(() => loadConfig({ LANHU_DDS_ENABLED: 'invalid' })).toThrow('LANHU_DDS_ENABLED');
  });
});
