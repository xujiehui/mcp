import { createServer as createHttpServer, request, type Server } from 'node:http';
import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ZentaoClient } from '../src/client.js';
import { loadConfig } from '../src/config.js';
import { createHttpApp } from '../src/http.js';

async function listen(server: Server): Promise<string> {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}
async function close(server?: Server) {
  if (server) await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
}

describe('official MCP SDK interoperability', () => {
  let backend: Server, listener: Server, cookieListener: Server, endpoint: string;
  const clients: Client[] = [];
  const requests: { path: string; method: string; body: Record<string, unknown> }[] = [];
  beforeAll(async () => {
    backend = createHttpServer(async (req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.headers.token !== 'fixture-token' && req.headers.cookie !== 'zentaosid=fixture-session-cookie') { res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' })); return; }
      if (req.headers.cookie && req.headers.token) { res.writeHead(400).end(JSON.stringify({ error: 'Mixed authentication' })); return; }
      const url = new URL(req.url!, 'http://fixture.test');
      const path = url.pathname.replace('/zentao/api.php/v1/', '');
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
      requests.push({ path, method: req.method!, body });
      if (path === 'bugs/999') { res.writeHead(403).end(JSON.stringify({ error: `${req.headers.token ?? req.headers.cookie} denied` })); return; }
      if (req.method !== 'GET') { res.end(JSON.stringify({ id: 5, ...body })); return; }
      if (path === 'products') { res.end(JSON.stringify({ products: [{ id: 2, name: '测试产品' }], page: 1, limit: Number(url.searchParams.get('limit')), total: 1 })); return; }
      if (path === 'tasks/5') { res.end(JSON.stringify({ id: 5, name: '测试任务', status: 'wait' })); return; }
      if (path === 'executions/137/bugs') { res.end(JSON.stringify({ bugs: [{ id: 8, execution: 137, title: '执行中的 Bug' }], page: 1, limit: 20, total: 1 })); return; }
      if (path === 'executions/4/testcases') { res.end(JSON.stringify({ cases: [{ id: 9, title: '合成用例' }], page: 1, limit: 20, total: 1 })); return; }
      if (path === 'testcases/9') { res.end(JSON.stringify({ id: 9, precondition: '已登录', steps: [{ desc: '打开页面', expect: '显示内容', type: 'step' }] })); return; }
      res.writeHead(404).end(JSON.stringify({ error: 'Not found' }));
    });
    const base = await listen(backend);
    const config = loadConfig({ ZENTAO_BASE_URL: `${base}/zentao/`, ZENTAO_TOKEN: 'fixture-token' });
    listener = createHttpServer(createHttpApp(new ZentaoClient(config)));
    endpoint = `${await listen(listener)}/mcp`;
    const http = new Client({ name: 'zentao-http-test', version: '1' });
    await http.connect(new StreamableHTTPClientTransport(new URL(endpoint)));
    clients.push(http);
    const stdio = new Client({ name: 'zentao-stdio-test', version: '1' });
    await stdio.connect(new StdioClientTransport({
      command: process.execPath, args: ['--import', 'tsx', resolve('src/cli.ts')],
      env: { PATH: process.env.PATH!, DOTENV_CONFIG_PATH: '/dev/null', ZENTAO_BASE_URL: `${base}/zentao/`, ZENTAO_TOKEN: 'fixture-token' }, stderr: 'pipe',
    }));
    clients.push(stdio);
    const cookieConfig = loadConfig({ ZENTAO_BASE_URL: `${base}/zentao/`, ZENTAO_COOKIE: 'zentaosid=fixture-session-cookie' });
    cookieListener = createHttpServer(createHttpApp(new ZentaoClient(cookieConfig)));
    const cookieHttp = new Client({ name: 'zentao-cookie-http-test', version: '1' });
    await cookieHttp.connect(new StreamableHTTPClientTransport(new URL(`${await listen(cookieListener)}/mcp`)));
    clients.push(cookieHttp);
    const cookieStdio = new Client({ name: 'zentao-cookie-stdio-test', version: '1' });
    await cookieStdio.connect(new StdioClientTransport({
      command: process.execPath, args: ['--import', 'tsx', resolve('src/cli.ts')],
      env: { PATH: process.env.PATH!, DOTENV_CONFIG_PATH: '/dev/null', ZENTAO_BASE_URL: `${base}/zentao/`, ZENTAO_COOKIE: 'zentaosid=fixture-session-cookie' }, stderr: 'pipe',
    }));
    clients.push(cookieStdio);
  }, 20_000);
  afterAll(async () => {
    await Promise.all(clients.map(c => c.close()));
    await close(listener); await close(cookieListener); await close(backend);
  });

  it('discovers read and write tools with matching schemas and annotations on both transports', async () => {
    const lists = await Promise.all(clients.map(c => c.listTools()));
    for (const list of lists) expect(list).toEqual(lists[0]);
    expect(lists[0].tools).toHaveLength(33);
    expect(lists[0].tools.find(t => t.name === 'zentao_get_task')?.annotations?.readOnlyHint).toBe(true);
    expect(lists[0].tools.find(t => t.name === 'zentao_create_task')?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: false });
    expect(lists[0].tools.some(t => /delete|request|http/.test(t.name))).toBe(false);
  });

  it('returns equivalent structured data and JSON text for queries and diagnostics', async () => {
    for (const [name, args] of [['zentao_list_products', {}], ['zentao_get_task', { id: 5 }], ['zentao_list_bugs', { executionId: 137 }]] as const) {
      const results = await Promise.all(clients.map(c => c.callTool({ name, arguments: args })));
      expect(results[0]).toEqual(results[1]);
      expect(results[0].isError).not.toBe(true);
      expect(JSON.parse((results[0].content as { type: string; text: string }[])[0].text)).toEqual(results[0].structuredContent);
      expect(JSON.stringify(results)).not.toContain('fixture-token');
      expect(JSON.stringify(results)).not.toContain('fixture-session-cookie');
    }
  });

  it('reports the selected authentication mode without exposing credentials', async () => {
    for (const [index, client] of clients.entries()) {
      const result = await client.callTool({ name: 'zentao_diagnose', arguments: {} });
      expect(result.structuredContent).toMatchObject({ ok: true, configuration: { authMode: index < 2 ? 'token' : 'cookie' } });
      expect(JSON.stringify(result)).not.toMatch(/fixture-token|fixture-session-cookie/);
    }
  });

  it('resolves a browser link, lists cases and reads full steps on all four clients', async () => {
    for (const client of clients) {
      const before = requests.length;
      const parsed = await client.callTool({ name: 'zentao_parse_url', arguments: { url: `http://127.0.0.1:${(backend.address() as { port: number }).port}/zentao/index.php?m=execution&amp;f=testcase&amp;executionID=4` } });
      expect(parsed.isError).not.toBe(true);
      expect(parsed.structuredContent).toMatchObject({ tool: 'zentao_list_testcases', arguments: { executionId: 4 } });
      expect(requests).toHaveLength(before);
      const listed = await client.callTool({ name: 'zentao_list_testcases', arguments: { executionId: 4 } });
      expect(listed.structuredContent).toMatchObject({ items: [{ id: 9 }], nextPage: null });
      const detail = await client.callTool({ name: 'zentao_get_testcase', arguments: { id: 9 } });
      expect(detail.isError).not.toBe(true);
      expect(detail.structuredContent).toMatchObject({ precondition: '已登录', steps: [{ desc: '打开页面', expect: '显示内容' }] });
      expect(JSON.parse((detail.content as { text: string }[])[0].text)).toEqual(detail.structuredContent);
      expect(requests).toHaveLength(before + 2);
      const invalid = await client.callTool({ name: 'zentao_list_testcases', arguments: { executionId: 4, caseType: 'feature' } });
      expect(invalid.isError).toBe(true);
      expect(requests).toHaveLength(before + 2);
    }
  });

  it('executes creation, editing and named actions through both transports without replay', async () => {
    for (const client of clients) {
      const before = requests.length;
      const create = await client.callTool({ name: 'zentao_create_task', arguments: { executionId: 4, name: '测试任务', type: 'devel', assignedTo: 'dev', estStarted: '2026-11-17', deadline: '2026-11-18' } });
      expect(create.structuredContent).toMatchObject({ id: 5, name: '测试任务', assignedTo: 'dev' });
      expect((await client.callTool({ name: 'zentao_update_task', arguments: { id: 5, fields: { name: 'updated' } } })).structuredContent).toMatchObject({ id: 5, name: 'updated' });
      expect((await client.callTool({ name: 'zentao_assign_task', arguments: { id: 5, assignedTo: 'qa' } })).isError).not.toBe(true);
      expect(requests.length - before).toBe(3);
      expect(requests.slice(-3).map(r => [r.method, r.path])).toEqual([['POST', 'executions/4/tasks'], ['PUT', 'tasks/5'], ['POST', 'tasks/5/assignto']]);
    }
  });

  it('rejects invalid inputs without an upstream call and returns business errors with isError', async () => {
    for (const client of clients) {
      const before = requests.length;
      const invalid = await client.callTool({ name: 'zentao_update_task', arguments: { id: 5, fields: { status: 'done' } } });
      expect(invalid.isError).toBe(true);
      expect(requests.length).toBe(before);
      const denied = await client.callTool({ name: 'zentao_get_bug', arguments: { id: 999 } });
      expect(denied.isError).toBe(true);
      expect(denied.structuredContent).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
      expect(JSON.stringify(denied)).not.toContain('fixture-token');
    }
  });

  it('enforces local HTTP method, Host, Origin, JSON and body-size restrictions', async () => {
    expect((await fetch(endpoint)).status).toBe(405);
    expect((await fetch(endpoint, { method: 'DELETE' })).status).toBe(405);
    expect((await fetch(endpoint, { method: 'POST', headers: { origin: 'https://attacker.test' } })).status).toBe(403);
    expect((await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' })).status).toBe(400);
    expect((await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'a'.repeat(1024 * 1024) }) })).status).toBe(413);
    const status = await new Promise<number>(resolve => {
      const req = request(endpoint, { method: 'POST', headers: { Host: 'attacker.test' } }, res => { res.resume(); resolve(res.statusCode!); });
      req.end();
    });
    expect(status).toBe(403);
  });
});
