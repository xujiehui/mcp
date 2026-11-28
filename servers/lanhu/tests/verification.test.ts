import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it } from 'vitest';
import { createServer, createServices } from '../src/server.js';
import { verify } from '../scripts/verify-live.mjs';
import { fixtureConfig, fixtureFetcher, projectUrl } from './fixtures.js';
it('runs the live-verification workflow through a real MCP client without printing private data', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lanhu-verifier-'));
  const server = createServer(createServices(fixtureConfig(dir), fixtureFetcher().fetcher));
  const client = new Client({ name: 'verifier-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(a); await client.connect(b);
    const report = await verify(client, projectUrl, true);
    expect(report.ok).toBe(true); expect(report.steps).toHaveLength(9);
    expect(report.steps.every((s: any) => s.status === 'passed')).toBe(true);
    expect(JSON.stringify(report)).not.toMatch(/fixture-session-value|image_id|欢迎|Signature=/);
  } finally { await client.close(); await server.close(); await rm(dir, { recursive: true, force: true }); }
});
it('returns a sanitized failing report when credentials are unavailable', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lanhu-verifier-'));
  const server = createServer(createServices(fixtureConfig(dir, { LANHU_COOKIE: '' }), fixtureFetcher().fetcher));
  const client = new Client({ name: 'verifier-test', version: '1' }); const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(a); await client.connect(b);
    const report = await verify(client, projectUrl);
    expect(report.ok).toBe(false); expect(report.steps.at(-1)).toMatchObject({ step: 'list_pages', code: 'AUTH_REQUIRED' });
  } finally { await client.close(); await server.close(); await rm(dir, { recursive: true, force: true }); }
});
