import { describe, it, expect } from 'vitest';
import { loadConfig } from '../src/config.js';
import { documentUrl } from '../src/url.js';
import { SnapshotStore, SNAPSHOT_TTL_MS } from '../src/snapshots.js';

const data = { title: '标题', url: 'https://doc.weixin.qq.com/doc/fixture', format: 'text' as const, text: 'ab😀cd重复重复', completeness: 'unknown' as const, warnings: ['完整性未知'] };
describe('snapshots and public input boundaries', () => {
  it('reassembles frozen UTF-16 chunks without breaking emoji', () => {
    const store = new SnapshotStore();
    const first = store.create(data, 3);
    let page = first, text = first.text;
    data.text = 'changed source';
    while (page.nextOffset !== null) { page = store.chunk(first.snapshotId, page.nextOffset, 3); text += page.text; }
    expect(text).toBe('ab😀cd重复重复');
    expect(first.text).toBe('ab');
    expect(store.chunk(first.snapshotId, first.totalCharacters).text).toBe('');
    expect(() => store.chunk(first.snapshotId, 999)).toThrow();
    expect(() => store.chunk(first.snapshotId, 0, 100001)).toThrow();
  });
  it('expires snapshots exactly at ten minutes and clears contents on shutdown', () => {
    let now = 1000;
    const store = new SnapshotStore(() => now);
    const first = store.create(data);
    now += SNAPSHOT_TTL_MS - 1;
    expect(store.chunk(first.snapshotId).ok).toBe(true);
    now++;
    expect(() => store.chunk(first.snapshotId)).toThrow(expect.objectContaining({ code: 'SNAPSHOT_EXPIRED' }));
    const second = store.create(data);
    store.clear();
    expect(() => store.chunk(second.snapshotId)).toThrow();
  });
  it('bounds retained snapshots', () => {
    const store = new SnapshotStore();
    const first = store.create(data);
    for (let i = 0; i < 10; i++) store.create(data);
    expect(() => store.chunk(first.snapshotId)).toThrow();
  });
  it('accepts only ordinary document URLs', () => {
    expect(documentUrl('https://doc.weixin.qq.com/doc/fixture?scode=example')).toContain('/doc/fixture');
    for (const url of ['http://doc.weixin.qq.com/doc/x', 'https://doc.weixin.qq.com.attacker.test/doc/x', 'https://user:pass@doc.weixin.qq.com/doc/x', 'https://doc.weixin.qq.com:444/doc/x', 'https://doc.weixin.qq.com/', 'file:///doc/x']) expect(() => documentUrl(url)).toThrow();
    expect(() => documentUrl('https://doc.weixin.qq.com/sheet/fixture')).toThrow(expect.objectContaining({ code: 'UNSUPPORTED_DOCUMENT_TYPE' }));
  });
  it('uses independent profile defaults and rejects malformed configuration', () => {
    expect(loadConfig({})).toMatchObject({ port: 3337, headless: true, noSandbox: false, timeoutMs: 60000 });
    expect(loadConfig({}).profileDir).toContain('.wecom-doc-mcp');
    expect(loadConfig({ WECOM_DOC_PORT: '4337' }).port).toBe(4337);
    for (const env of [{ WECOM_DOC_PORT: '0' }, { WECOM_DOC_PORT: '0x10' }, { WECOM_DOC_HEADLESS: 'yes' }, { WECOM_DOC_TIMEOUT_MS: 'NaN' }, { WECOM_DOC_PROFILE_DIR: './daily-chrome' }]) expect(() => loadConfig(env)).toThrow();
  });
});
