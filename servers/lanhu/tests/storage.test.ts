import { mkdtemp, rm, readFile, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { createServer, createServices } from '../src/server.js';
import { SnapshotStore } from '../src/snapshots.js';
import { AssetRepository } from '../src/storage.js';
import { fixtureConfig, fixtureFetcher, source, png, url } from './fixtures.js';
const dirs: string[] = [];
async function temp() { const dir = await mkdtemp(join(tmpdir(), 'lanhu-storage-')); dirs.push(dir); return dir; }
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))); });
describe('persistent assets and snapshots', () => {
  it('selects existing PNG bytes by file format or source variant without creating duplicate records', async () => {
    const services = createServices(fixtureConfig(await temp()), fixtureFetcher().fetcher);
    const design = `${url}&versionId=v1`;
    const omitted = await services.assets.download(design, { nodeId: 'icon', type: 'slice' });
    const base = await services.assets.download(design, { nodeId: 'icon', type: 'slice', format: 'base' });
    const explicit = await services.assets.download(design, { nodeId: 'icon', type: 'slice', format: 'png' });
    expect(base.id).toBe(omitted.id); expect(explicit.id).toBe(omitted.id);
    expect(explicit).toMatchObject({ mimeType: 'image/png', versionId: 'v1', bytes: png.length });
    const preview = await services.assets.download(design, { type: 'file', format: 'PNG' });
    expect(preview.id).toBe((await services.assets.download(design, { type: 'file' })).id);
    expect((await services.assets.read(preview.id)).blob).toBe(png.toString('base64'));
    await expect(services.assets.download(design, { nodeId: 'icon', type: 'slice', format: 'jpeg' })).rejects.toMatchObject({ code: 'ASSET_UNAVAILABLE' });
    await expect(services.assets.download(design, { type: 'file', format: 'jpeg' })).rejects.toMatchObject({ code: 'ASSET_UNAVAILABLE' });
  });
  it('validates actual file bytes for extensionless resources and does not substitute or convert formats', async () => {
    const raw = source(); raw.artboard.layers[1].image.imageUrl = 'https://lanhu.oss-cn-beijing.aliyuncs.com/opaque';
    const services = createServices(fixtureConfig(await temp()), fixtureFetcher(() => raw).fetcher);
    expect((await services.assets.download(url, { nodeId: 'icon', type: 'slice', format: 'png' })).mimeType).toBe('image/png');
    await expect(services.assets.download(url, { nodeId: 'icon', type: 'slice', format: 'jpeg' })).rejects.toMatchObject({ code: 'ASSET_UNAVAILABLE', details: { requestedFormat: 'jpeg', actualMimeType: 'image/png' } });
    const svg = await services.assets.download(url, { nodeId: 'icon', type: 'slice', format: 'svg' });
    expect(svg.mimeType).toBe('image/svg+xml');
  });
  it('deduplicates files, retains IDs across restarts and detects corruption', async () => {
    const cfg = fixtureConfig(await temp()), services = createServices(cfg, fixtureFetcher().fetcher);
    const a = await services.assets.download(url, { nodeId: 'icon', type: 'slice' });
    const b = await services.assets.download(url, { nodeId: 'icon', type: 'slice' });
    expect(a.id).toBe(b.id); expect(a.path).toBe(b.path);
    const other = createServices(cfg, fixtureFetcher().fetcher);
    expect((await other.assets.read(a.id)).blob).toBe(png.toString('base64'));
    await writeFile(a.path, 'corrupt');
    await expect(other.assets.read(a.id)).rejects.toMatchObject({ code: 'INVALID_ASSET' });
    expect(a.uri).toMatch(/^lanhu:\/\/assets\//);
  });
  it('evicts expired records and orphan blobs without deleting unrelated files', async () => {
    const cfg = fixtureConfig(await temp(), { LANHU_ASSET_TTL_MS: '1000' }), services = createServices(cfg, fixtureFetcher().fetcher);
    const a = await services.assets.download(url, { nodeId: 'icon', type: 'slice' });
    await writeFile(join(cfg.assetDir, 'notes.txt'), 'keep');
    vi.spyOn(Date, 'now').mockReturnValue(a.expiresAt + 1);
    expect(await services.assets.prune()).toMatchObject({ records: 0, bytes: 0 });
    expect(await readFile(join(cfg.assetDir, 'notes.txt'), 'utf8')).toBe('keep');
    await expect(services.assets.read(a.id)).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  });
  it('enforces disk quota and preserves concurrently downloaded assets', async () => {
    const cfg = fixtureConfig(await temp(), { LANHU_ASSET_MAX_BYTES: '20' });
    await expect(createServices(cfg, fixtureFetcher().fetcher).assets.download(url, { nodeId: 'icon', type: 'slice' })).rejects.toMatchObject({ code: 'ASSET_QUOTA' });
    const normal = fixtureConfig(await temp()), services = createServices(normal, fixtureFetcher().fetcher);
    const assets = await Promise.all(Array.from({ length: 4 }, () => services.assets.download(url, { nodeId: 'icon', type: 'slice' })));
    expect(new Set(assets.map(a => a.id)).size).toBe(1); expect(await services.assets.prune()).toMatchObject({ records: 1, blobs: 1 });
  });
  it('enforces LRU byte quotas and can read saved resources in binary mode', async () => {
    const cfg = fixtureConfig(await temp(), { LANHU_ASSET_MAX_BYTES: '10' }), repo = new AssetRepository(cfg);
    const a = await repo.save(Buffer.from('first'), 'application/octet-stream', '.bin', { key: 'first', name: 'first', nodeId: 'n', type: 'file' });
    const b = await repo.save(Buffer.from('second'), 'application/octet-stream', '.bin', { key: 'second', name: 'second', nodeId: 'n', type: 'file' });
    expect(await repo.prune()).toMatchObject({ records: 1, bytes: 6 });
    await expect(repo.read(a.id)).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    expect((await repo.read(b.id)).blob).toBe(Buffer.from('second').toString('base64'));
  });
  it('saves canonical snapshots, ignores renewed signatures, and reloads the same revision', async () => {
    const cfg = fixtureConfig(await temp()), services = createServices(cfg, fixtureFetcher().fetcher);
    const data = await services.client.getDesign(url), saved = await services.snapshots.save(data, 'Baseline');
    const restart = new SnapshotStore(cfg), loaded = await restart.load(url, saved.id);
    expect(loaded.document.revision).toBe(data.revision); expect(loaded.document.style(loaded.document.select('title')).css.fontSize).toBe('16px');
    expect((await restart.save(data)).reused).toBe(true);
    const payload = await readFile(join(cfg.snapshotDir, `${saved.id}.gz`));
    const { gunzipSync } = await import('node:zlib'); const text = gunzipSync(payload).toString();
    expect(text).not.toContain('Signature='); expect(text).not.toContain('fixture-session-value');
    await expect(restart.load(url.replace('PROJECT', 'OTHER'), saved.id)).rejects.toMatchObject({ code: 'SNAPSHOT_NOT_FOUND' });
  });
  it('evicts old snapshots by count and detects tampering', async () => {
    const cfg = fixtureConfig(await temp(), { LANHU_SNAPSHOT_MAX_ENTRIES: '1' }); let raw = source();
    const services = createServices(cfg, fixtureFetcher(() => raw).fetcher);
    const a = await services.snapshots.save(await services.client.getDesign(url));
    raw = source(); raw.artboard.name = 'Changed';
    const b = await services.snapshots.save(await services.client.getDesign(url, { forceRefresh: true }));
    expect((await services.snapshots.list(url)).map(s => s.id)).toEqual([b.id]);
    await expect(services.snapshots.load(url, a.id)).rejects.toMatchObject({ code: 'SNAPSHOT_NOT_FOUND' });
    await writeFile(join(cfg.snapshotDir, `${b.id}.gz`), 'corrupt');
    await expect(services.snapshots.load(url, b.id)).rejects.toMatchObject({ code: 'INVALID_SNAPSHOT' });
  });
  it('keeps mappings bound to the design across different version URLs and sessions', async () => {
    const dir = await temp(), cfg = fixtureConfig(dir), services = createServices(cfg, fixtureFetcher().fetcher);
    await services.components.set(url, [{ nodeId: 'title', componentName: 'Title', importPath: '@/Title' }]);
    expect(await services.components.get(`${url}&versionId=v1`)).toHaveLength(1);
    expect(await services.components.get(url.replace('DESIGN', 'OTHER'))).toEqual([]);
    expect(await createServices(fixtureConfig(dir, { LANHU_COOKIE: 'session=other' })).components.get(url)).toEqual([]);
    await services.components.set(url, [], true); expect(await services.components.get(url)).toEqual([]);
  });
});
describe('expiring asset URLs', () => {
  it('reads exact-version screenshots and existing exports through a CDN with Referer checks', async () => {
    const mock = fixtureFetcher();
    const fetcher = (async (u: any, init?: RequestInit) => {
      if (!new URL(String(u)).pathname.startsWith('/api/')) {
        const headers = new Headers(init?.headers);
        expect(headers.has('cookie')).toBe(false);
        expect(headers.has('authorization')).toBe(false);
        if (headers.get('referer') !== 'https://lanhuapp.com/web/') return new Response('', { status: 403 });
      }
      return mock.fetcher(u, init);
    }) as typeof fetch;
    const services = createServices(fixtureConfig(await temp()), fetcher);
    const screenshot = await services.assets.screenshot(`${url}&versionId=v1`);
    expect(screenshot.metadata).toMatchObject({ available: true, version: { id: 'v1' } });
    expect(screenshot.image).toMatchObject({ type: 'image', data: png.toString('base64') });
    expect((await services.assets.download(`${url}&versionId=v1`, { nodeId: 'icon', type: 'slice' })).versionId).toBe('v1');
    expect(mock.calls.filter(call => call.url.pathname === '/api/project/image')).toHaveLength(1);
  });
  it('refreshes source once on expired signatures, retaining the selected version', async () => {
    const cfg = fixtureConfig(await temp()), mock = fixtureFetcher(); let fail = true;
    const fetcher = (async (u: any, init: any) => {
      if (String(u).includes('icon.png') && fail) { fail = false; return new Response('', { status: 403 }); }
      return mock.fetcher(u, init);
    }) as typeof fetch;
    const services = createServices(cfg, fetcher), asset = await services.assets.download(`${url}&versionId=v1`, { nodeId: 'icon', type: 'slice' });
    expect(asset.versionId).toBe('v1'); expect(mock.calls.filter(c => c.url.pathname === '/api/project/image')).toHaveLength(2);
  });
  it('does not return a different latest version after signature expiry', async () => {
    const cfg = fixtureConfig(await temp()), mock = fixtureFetcher(); let images = 0;
    const fetcher = (async (u: any, init: any) => {
      if (String(u).includes('icon.png')) return new Response('', { status: 403 });
      const r = await mock.fetcher(u, init);
      if (String(u).includes('/api/project/image?') && ++images > 1) { const data = await r.json(); data.result.latest_version = 'v1'; return new Response(JSON.stringify(data)); }
      return r;
    }) as typeof fetch;
    await expect(createServices(cfg, fetcher).assets.download(url, { nodeId: 'icon', type: 'slice' })).rejects.toMatchObject({ code: 'STALE_VERSION' });
  });
  it('reports missing historical previews instead of using the latest image', async () => {
    const cfg = fixtureConfig(await temp()), mock = fixtureFetcher();
    const fetcher = (async (u: any, init: any) => { const r = await mock.fetcher(u, init); if (String(u).includes('/api/project/image?')) { const data = await r.json(); delete data.result.versions[1].url; return new Response(JSON.stringify(data)); } return r; }) as typeof fetch;
    const result = await createServices(cfg, fetcher).assets.screenshot(`${url}&versionId=v1`);
    expect(result.metadata.available).toBe(false); expect(result.image).toBeUndefined();
  });
});
