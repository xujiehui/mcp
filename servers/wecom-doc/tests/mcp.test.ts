import { createServer as httpServer, request, type Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BrowserReader } from '../src/browser.js';
import { WecomService } from '../src/service.js';
import { createHttpApp } from '../src/http.js';
import { fixtureLaunch, fixtureUrl, fixtureText } from './fixture-browser.mjs';
import { testConfig } from './helpers.js';

function stdio(script: string) {
  const transport = new StdioClientTransport({
    command: process.execPath, args: [resolve(script)], stderr: 'pipe',
    env: {
      PATH: process.env.PATH || '', DOTENV_CONFIG_PATH: resolve('tests/nonexistent.env'),
      ...(process.env.LD_LIBRARY_PATH ? { LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH } : {}),
      ...(process.env.FONTCONFIG_FILE ? { FONTCONFIG_FILE: process.env.FONTCONFIG_FILE } : {}),
      ...(process.env.WECOM_DOC_BROWSER_EXECUTABLE ? { WECOM_DOC_BROWSER_EXECUTABLE: process.env.WECOM_DOC_BROWSER_EXECUTABLE } : {}),
      ...(process.env.PLAYWRIGHT_BROWSERS_PATH ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH } : {}),
      ...(process.env.WECOM_DOC_NO_SANDBOX ? { WECOM_DOC_NO_SANDBOX: process.env.WECOM_DOC_NO_SANDBOX } : {}),
    },
  });
  return transport;
}
describe('official SDK clients over HTTP and stdio', () => {
  let listener: Server, endpoint: string, profile: string, service: WecomService;
  const clients: Client[] = [];
  beforeAll(async () => {
    profile = await mkdtemp(join(tmpdir(), 'wecom-http-test-'));
    service = new WecomService(new BrowserReader(testConfig(profile), fixtureLaunch));
    listener = httpServer(createHttpApp(service));
    await new Promise<void>(resolve => listener.listen(0, '127.0.0.1', resolve));
    endpoint = `http://127.0.0.1:${(listener.address() as { port: number }).port}/mcp`;
    const http = new Client({ name: 'wecom-http-test', version: '1' });
    await http.connect(new StreamableHTTPClientTransport(new URL(endpoint))); clients.push(http);
    const stdioClient = new Client({ name: 'wecom-stdio-test', version: '1' });
    await stdioClient.connect(stdio('tests/stdio-fixture.mjs')); clients.push(stdioClient);
  }, 20000);
  afterAll(async () => {
    await Promise.all(clients.map(client => client.close()));
    if (listener) await new Promise<void>(resolve => { listener.close(() => resolve()); listener.closeAllConnections(); });
    await service?.close();
    if (profile) await rm(profile, { recursive: true, force: true });
  });
  it('discovers identical tools and read-only annotations through both transports', async () => {
    const lists = await Promise.all(clients.map(client => client.listTools()));
    expect(lists[0]).toEqual(lists[1]);
    expect(lists[0].tools.map(tool => tool.name)).toEqual(['wecom_status', 'wecom_read_document', 'wecom_read_document_chunk']);
    for (const tool of lists[0].tools) expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  });
  it('reads through the real browser and reconstructs snapshot chunks on both transports', async () => {
    for (const client of clients) {
      const result = await client.callTool({ name: 'wecom_read_document', arguments: { url: fixtureUrl, format: 'text', limit: 500 } });
      expect(result.isError).not.toBe(true);
      let page = result.structuredContent as any;
      expect(JSON.parse((result.content as any)[0].text)).toEqual(page);
      expect(page).toMatchObject({ title: 'MCP 测试文档', completeness: 'unknown', format: 'text' });
      let text = page.text;
      while (page.nextOffset !== null) {
        const next = await client.callTool({ name: 'wecom_read_document_chunk', arguments: { snapshotId: page.snapshotId, offset: page.nextOffset, limit: 500 } });
        expect(next.isError).not.toBe(true);
        page = next.structuredContent; text += page.text;
      }
      expect(text).toBe(fixtureText);
    }
  }, 20000);
  it('returns business errors and rejects invalid tool parameters', async () => {
    for (const client of clients) {
      for (const [url, code] of [['https://example.com/doc/x', 'UNSUPPORTED_URL'], ['https://doc.weixin.qq.com/doc/login', 'LOGIN_REQUIRED'], ['https://doc.weixin.qq.com/doc/denied', 'ACCESS_DENIED']] as const) {
        const result = await client.callTool({ name: 'wecom_read_document', arguments: { url } });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({ ok: false, code });
      }
      expect((await client.callTool({ name: 'wecom_read_document_chunk', arguments: { snapshotId: '00000000-0000-4000-8000-000000000000', offset: 0 } })).structuredContent).toMatchObject({ code: 'SNAPSHOT_EXPIRED' });
      expect((await client.callTool({ name: 'wecom_read_document', arguments: { url: fixtureUrl, limit: 100001 } })).isError).toBe(true);
    }
  }, 15000);
  it('reads canvas documents and reassembles the same snapshot over stdio and HTTP', async () => {
    for (const client of clients) {
      const result = await client.callTool({ name: 'wecom_read_document', arguments: { url: 'https://doc.weixin.qq.com/doc/melo', format: 'text', limit: 500 } });
      expect(result.isError).not.toBe(true);
      let chunk = result.structuredContent as any, text = chunk.text;
      expect(chunk).toMatchObject({ title: '画布分页测试', completeness: 'unknown' });
      while (chunk.nextOffset !== null) {
        const next = await client.callTool({ name: 'wecom_read_document_chunk', arguments: { snapshotId: chunk.snapshotId, offset: chunk.nextOffset, limit: 500 } });
        chunk = next.structuredContent; text += chunk.text;
      }
      expect(text).toBe(fixtureText);
    }
  }, 15000);
  it('runs the production stdio CLI without browser startup or stdout contamination', async () => {
    const client = new Client({ name: 'production-cli-test', version: '1' });
    const transport = stdio('dist/cli.js');
    let stderr = '';
    transport.stderr?.on('data', chunk => { stderr += String(chunk); });
    try {
      await client.connect(transport);
      expect((await client.callTool({ name: 'wecom_status', arguments: {} })).structuredContent).toMatchObject({ browserRunning: false, loginState: 'unknown' });
      expect((await client.callTool({ name: 'wecom_read_document', arguments: { url: 'file:///private' } })).structuredContent).toMatchObject({ code: 'UNSUPPORTED_URL' });
      expect(stderr).toBe('');
    } finally { await client.close(); }
    expect(execFileSync(process.execPath, ['dist/cli.js', '--version'], { encoding: 'utf8' }).trim()).toBe('0.1.0');
    expect(execFileSync(process.execPath, ['dist/cli.js', '--help'], { encoding: 'utf8' })).toContain('login');
  }, 15000);
  it('cancels MCP reads and allows a subsequent request to use the same browser', async () => {
    for (const client of clients) {
      const controller = new AbortController();
      const running = client.callTool({ name: 'wecom_read_document', arguments: { url: 'https://doc.weixin.qq.com/doc/slow' } }, undefined, { signal: controller.signal });
      const rejected = expect(running).rejects.toBeDefined();
      setTimeout(() => controller.abort(), 100);
      await rejected;
      expect((await client.callTool({ name: 'wecom_read_document', arguments: { url: fixtureUrl, limit: 50 } })).isError).not.toBe(true);
    }
  }, 15000);
  it('restricts HTTP methods, Host, Origin and request bodies', async () => {
    expect((await fetch(endpoint)).status).toBe(405);
    expect((await fetch(endpoint, { method: 'DELETE' })).status).toBe(405);
    expect((await fetch(endpoint, { method: 'POST', headers: { Origin: 'https://attacker.test' } })).status).toBe(403);
    expect((await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' })).status).toBe(400);
    expect((await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'x'.repeat(270000) }) })).status).toBe(413);
    const invalidHost = await new Promise<number>(resolve => {
      const req = request(endpoint, { method: 'POST', headers: { Host: 'attacker.test' } }, res => { res.resume(); resolve(res.statusCode!); });
      req.end();
    });
    expect(invalidHost).toBe(403);
  });
});
