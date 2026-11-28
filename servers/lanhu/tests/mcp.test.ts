import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Server } from 'node:http';
import { request } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { createHttpApp } from '../src/http.js';
import { createServer, createServices } from '../src/server.js';
import { fixtureConfig, fixtureFetcher, source, png, svg, url, projectUrl } from './fixtures.js';
describe('official MCP interoperability', () => {
  let directory: string, sourceFile: string, listener: Server, endpoint: string;
  const clients: Client[] = [];
  const call = async (c: Client, name: string, args: Record<string, unknown> = {}) => {
    const r = await c.callTool({ name: `lanhu_${name}`, arguments: args });
    expect(r.isError, JSON.stringify(r.structuredContent)).not.toBe(true); return r;
  };
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'lanhu-protocol-')); sourceFile = join(directory, 'source.json');
    await writeFile(sourceFile, JSON.stringify(source()));
    let current = source(); const mock = fixtureFetcher(() => current);
    const fetcher = (async (u: any, init: any) => { current = JSON.parse(await readFile(sourceFile, 'utf8')); return mock.fetcher(u, init); }) as typeof fetch;
    const app = createHttpApp(createServices(fixtureConfig(join(directory, 'http')), fetcher));
    listener = await new Promise<Server>((res, rej) => { const s = app.listen(0, '127.0.0.1', () => res(s)); s.on('error', rej); });
    endpoint = `http://127.0.0.1:${(listener.address() as any).port}/mcp`;
    const stdio = new Client({ name: 'lanhu-test-stdio', version: '1' }); clients.push(stdio);
    await stdio.connect(new StdioClientTransport({ command: process.execPath, args: ['--import', 'tsx', resolve('tests/stdio-fixture.ts')], env: { ...process.env as Record<string, string>, MOCK_ASSET_DIR: join(directory, 'stdio'), MOCK_SOURCE_FILE: sourceFile }, stderr: 'pipe' }));
    const http = new Client({ name: 'lanhu-test-http', version: '1' }); clients.push(http);
    await http.connect(new StreamableHTTPClientTransport(new URL(endpoint)));
  }, 20000);
  afterAll(async () => {
    await Promise.all(clients.map(c => c.close()));
    if (listener) await new Promise<void>(r => { listener.close(() => r()); listener.closeAllConnections(); });
    if (directory) await rm(directory, { recursive: true, force: true });
  });
  it('discovers exactly 19 tools and returns equivalent business data on both transports', async () => {
    for (const c of clients) {
      const tools = (await c.listTools()).tools;
      expect(tools).toHaveLength(19); expect(tools.every(t => t.name.startsWith('lanhu_'))).toBe(true);
      expect(tools.find(t => t.name === 'lanhu_get_design_context')).toBeDefined();
      expect(JSON.stringify(tools.find(t => t.name === 'lanhu_get_node_style')?.inputSchema)).toContain('textRuns');
      expect(JSON.stringify(tools)).not.toContain('[REDACTED]Runs');
      const runs = await call(c, 'get_node_style', { url, nodeId: 'title', fields: ['textRuns'] });
      expect((runs.structuredContent as any).style).toHaveProperty('textRuns');
    }
    for (const [name, args] of [ ['parse_url', { url }], ['list_pages', { url: projectUrl }], ['get_metadata', { url }], ['get_metadata', { url, nodeId: 'root', maxDepth: 1 }], ['get_design_context', { url, nodeId: 'root', format: 'compact' }], ['get_node_style', { url, nodeId: 'title', cssUnit: 'rpx' }], ['get_node_styles', { url, nodeIds: ['title', 'missing', 'icon'] }], ['search_nodes', { url, query: '欢迎' }], ['get_variable_defs', { url, exportFormat: 'json' }], ['get_component_map', { url }], ['clear_cache', {}] ] as const) {
      const [a, b] = await Promise.all(clients.map(c => call(c, name, args)));
      expect(a).toEqual(b); expect(JSON.stringify(a)).not.toContain('Signature='); expect(JSON.stringify(a)).not.toContain('fixture-session-value');
    }
  });
  it('reports credential state and readonly probe scope without exposing credentials', async () => {
    for (const c of clients) {
      const r = await call(c, 'diagnose', { url });
      expect(r.structuredContent).toMatchObject({ credentialStatus: { configured: true, authMode: 'cookie', ddsEnabled: true, ddsConfigured: true, ddsAuthSource: 'LANHU_COOKIE' }, probe: { scope: 'design-file', sourceReadable: true, dds: { available: true } } });
      expect(JSON.stringify(r)).not.toContain('fixture-session-value');
    }
  });
  it('exposes DDS version absence in successful source probes and metadata without echoing upstream messages', async () => {
    const mock = fixtureFetcher();
    const services = createServices(fixtureConfig(join(directory, 'dds-missing')), (async (input: any, init?: RequestInit) => new URL(input).hostname === 'dds.lanhuapp.com'
      ? new Response(JSON.stringify({ code: '10011', msg: '版本数据不存在 fixture-session-value https://lanhuapp.com/private?Signature=secret' })) : mock.fetcher(input, init)) as typeof fetch);
    const server = createServer(services), client = new Client({ name: 'dds-error-test', version: '1' });
    const [local, remote] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(remote); await client.connect(local);
      const diagnosed = await call(client, 'diagnose', { url });
      const expected = { available: false, reason: 'DDS_VERSION_UNAVAILABLE', upstreamCode: '10011', httpStatus: 200, stage: 'dds-api', retryable: false };
      expect(diagnosed.structuredContent).toMatchObject({ credentialStatus: { ddsConfigured: true }, probe: { status: 'readable', sourceReadable: true, dds: expected } });
      const meta = await call(client, 'get_metadata', { url });
      expect(meta.structuredContent).toMatchObject({ capabilities: { originalSource: true, dds: expected }, version: { id: 'v2' } });
      expect(JSON.parse((diagnosed.content[0] as any).text)).toEqual(diagnosed.structuredContent);
      const recent = await call(client, 'diagnose');
      expect((recent.structuredContent as any).observations.recent).toContainEqual(expect.objectContaining({ status: 'success', phases: expect.arrayContaining([expect.objectContaining({ stage: 'dds-api', code: 'DDS_VERSION_UNAVAILABLE' })]) }));
      for (const result of [diagnosed, meta, recent]) {
        expect(JSON.stringify(result)).not.toContain('fixture-session-value'); expect(JSON.stringify(result)).not.toContain('Signature=');
      }
    } finally { await client.close(); await server.close(); }
  });
  it('enforces complete JSON response budgets, paginates and reports per-node errors', async () => {
    for (const c of clients) {
      const result = await call(c, 'get_design_context', { url, maxNodes: 50, maxBytes: 8192, format: 'compact' });
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(8192);
      const a = await call(c, 'get_metadata', { url, nodeId: 'root', maxNodes: 1 });
      const b = await call(c, 'get_metadata', { url, nodeId: 'root', maxNodes: 1, cursor: (a.structuredContent as any).nextCursor });
      expect((b.structuredContent as any).tree[0].id).toBe('title');
      const batch = await call(c, 'get_node_styles', { url, nodeIds: ['title', 'bad'], fields: ['css'] });
      expect((batch.structuredContent as any).results.map((r: any) => r.success)).toEqual([true, false]);
      const huge = source(); huge.artboard.layers[0].name = 'X'.repeat(10000); await writeFile(sourceFile, JSON.stringify(huge));
      try { const fail = await c.callTool({ name: 'lanhu_get_node_style', arguments: { url, nodeId: 'title', maxBytes: 4096, forceRefresh: true } }); expect(fail.structuredContent).toMatchObject({ code: 'RESPONSE_TOO_LARGE' }); }
      finally { await writeFile(sourceFile, JSON.stringify(source())); await call(c, 'clear_cache'); }
    }
  });
  it('returns exact-version screenshots and never substitutes missing node screenshots', async () => {
    for (const c of clients) {
      const r = await call(c, 'get_screenshot', { url: `${url}&versionId=v1` });
      expect(r.structuredContent).toMatchObject({ available: true, version: { id: 'v1' } });
      expect(r.content).toContainEqual({ type: 'image', mimeType: 'image/png', data: png.toString('base64') });
      const missing = await call(c, 'get_screenshot', { url, nodeId: 'title' });
      expect(missing.structuredContent).toMatchObject({ available: false, requestedNodeId: 'title' });
      expect((missing.content as any[]).some(x => x.type === 'image')).toBe(false);
    }
  });
  it('downloads assets, reads image/SVG/resources and reassembles exact byte chunks', async () => {
    for (const c of clients) {
      const r = await call(c, 'download_assets', { url, assets: [{ nodeId: 'icon', type: 'slice', format: 'base' }, { nodeId: 'icon', type: 'slice', format: 'svg' }, { nodeId: 'missing', type: 'image' }] });
      const [raster, vector, failure] = (r.structuredContent as any).results;
      expect(failure.success).toBe(false); expect(raster.versionId).toBe('v2');
      const preview = await call(c, 'read_asset', { assetId: raster.id }); expect(preview.content).toContainEqual({ type: 'image', mimeType: 'image/png', data: png.toString('base64') });
      const resource = await c.readResource({ uri: raster.uri }); expect(resource.contents[0]).not.toHaveProperty('blob');
      const vectorRead = await call(c, 'read_asset', { assetId: vector.id }); expect(vectorRead.content).toContainEqual({ type: 'text', text: svg });
      expect((await c.readResource({ uri: vector.uri })).contents[0]).toMatchObject({ text: svg });
      const chunks: Buffer[] = []; let offset = 0;
      for (;;) { const data = (await call(c, 'read_asset', { assetId: raster.id, format: 'base64', offset, length: 13 })).structuredContent as any; chunks.push(Buffer.from(data.data, 'base64')); if (data.nextOffset === null) break; offset = data.nextOffset; }
      expect(Buffer.concat(chunks)).toEqual(png); await call(c, 'cleanup_assets');
    }
  });
  it('accepts explicit PNG for the existing base export and file preview on both transports', async () => {
    for (const c of clients) {
      const response = await call(c, 'download_assets', { url, assets: [{ nodeId: 'icon', type: 'slice' }, { nodeId: 'icon', type: 'slice', format: 'png' }, { type: 'file', format: 'png' }, { nodeId: 'icon', type: 'slice', format: 'jpeg' }] });
      const [implicit, explicit, preview, wrong] = (response.structuredContent as any).results;
      expect(implicit.success).toBe(true); expect(explicit.success).toBe(true); expect(preview.success).toBe(true);
      expect(explicit.id).toBe(implicit.id); expect(wrong).toMatchObject({ success: false, error: { code: 'ASSET_UNAVAILABLE' } });
      expect((await call(c, 'read_asset', { assetId: explicit.id })).content).toContainEqual({ type: 'image', mimeType: 'image/png', data: png.toString('base64') });
    }
  });
  it('persists local component mappings and version snapshots and reports incremental differences', async () => {
    for (const c of clients) {
      await call(c, 'set_component_map', { url, mappings: [{ nodeId: 'icon', componentName: 'Icon', importPath: '@/Icon' }] });
      expect((await call(c, 'get_component_map', { url })).structuredContent).toMatchObject({ mappings: [{ nodeId: 'icon', componentName: 'Icon' }] });
      const saved = await call(c, 'save_snapshot', { url, label: 'Baseline', forceRefresh: true });
      const snapshotId = (saved.structuredContent as any).id;
      expect((await call(c, 'list_snapshots', { url })).structuredContent).toMatchObject({ snapshots: [{ id: snapshotId }] });
      const update = source(); update.artboard.layers[0].text.value = 'Changed'; update.artboard.layers[1].cornerRadius = 8;
      await writeFile(sourceFile, JSON.stringify(update));
      try {
        const a = await call(c, 'diff', { url, snapshotId, forceRefresh: true, limit: 1 });
        expect(a.structuredContent).toMatchObject({ totalChanges: 2, changes: [{ nodeId: 'title', textChanged: true }] });
        const b = await call(c, 'diff', { url, snapshotId, cursor: (a.structuredContent as any).nextCursor });
        expect(b.structuredContent).toMatchObject({ changes: [{ nodeId: 'icon', styleChanged: true }] });
        update.artboard.name = 'Later'; await writeFile(sourceFile, JSON.stringify(update));
        const fail = await c.callTool({ name: 'lanhu_diff', arguments: { url, snapshotId, cursor: (a.structuredContent as any).nextCursor, forceRefresh: true } });
        expect(fail.structuredContent).toMatchObject({ code: 'STALE_CURSOR' });
      } finally { await writeFile(sourceFile, JSON.stringify(source())); await call(c, 'clear_cache'); }
    }
  });
  it('rejects foreign Host/Origin and unsupported HTTP methods', async () => {
    const hostStatus = await new Promise<number>(res => { const req = request(endpoint, { method: 'POST', headers: { Host: 'evil.test' } }, r => { r.resume(); res(r.statusCode!); }); req.end('{}'); });
    expect(hostStatus).toBe(403);
    expect((await fetch(endpoint, { method: 'POST', headers: { Origin: 'https://evil.test' } })).status).toBe(403);
    for (const method of ['GET', 'DELETE']) expect((await fetch(endpoint, { method })).status).toBe(405);
  });
});
