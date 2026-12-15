import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';
import type { BrowserContext } from 'playwright';
import { BrowserReader, launchProfile } from '../src/browser.js';
import { testConfig } from './helpers.js';
import { fixtureLaunch, fixtureUrl } from './fixture-browser.mjs';

describe('isolated browser lifecycle', () => {
  const readers: BrowserReader[] = [], profiles: string[] = [];
  afterEach(async () => {
    await Promise.all(readers.splice(0).map(reader => reader.close()));
    await Promise.all(profiles.splice(0).map(profile => rm(profile, { recursive: true, force: true })));
  });
  async function setup(timeoutMs = 5000) {
    const profile = await mkdtemp(join(tmpdir(), 'wecom-browser-test-'));
    profiles.push(profile);
    const config = { ...testConfig(profile), timeoutMs };
    return { profile, config };
  }
  it('starts lazily, serializes reads and preserves the profile across restarts', async () => {
    const { profile, config } = await setup();
    let launches = 0, context: BrowserContext;
    const reader = new BrowserReader(config, async config => {
      launches++; context = await fixtureLaunch(config);
      await context.addCookies([{ name: 'fixture-login', value: 'private-cookie', domain: 'doc.weixin.qq.com', path: '/', expires: Math.floor(Date.now() / 1000) + 3600, secure: true }]);
      return context;
    });
    readers.push(reader);
    expect(await reader.status()).toMatchObject({ browserRunning: false, loginState: 'unknown' });
    await expect(reader.read('https://example.com/doc/x', 'text')).rejects.toMatchObject({ code: 'UNSUPPORTED_URL' });
    expect(launches).toBe(0);
    const results = await Promise.all([reader.read(fixtureUrl, 'text'), reader.read(fixtureUrl, 'markdown')]);
    expect(results[0].text).toBe(results[1].text);
    expect(launches).toBe(1);
    expect(context!.pages()).toHaveLength(0);
    expect(await reader.status()).toMatchObject({ browserRunning: true, loginState: 'accessible_document' });
    expect(JSON.stringify(await reader.status())).not.toContain('private-cookie');
    await reader.close();
    const restarted = await launchProfile({ ...config, profileDir: profile });
    try { expect((await restarted.cookies('https://doc.weixin.qq.com')).find(cookie => cookie.name === 'fixture-login')?.value).toBe('private-cookie'); }
    finally { await restarted.close(); }
  }, 20000);
  it('reports login expiry, permission failures, unsupported content and network errors', async () => {
    const { config } = await setup();
    const reader = new BrowserReader(config, fixtureLaunch); readers.push(reader);
    for (const [path, code] of [['login', 'LOGIN_REQUIRED'], ['denied', 'ACCESS_DENIED'], ['canvas', 'UNSUPPORTED_DOCUMENT_TYPE'], ['network-error', 'LOAD_FAILED']] as const) {
      await expect(reader.read(`https://doc.weixin.qq.com/doc/${path}`, 'text')).rejects.toMatchObject({ code });
      if (path === 'login') expect(await reader.status()).toMatchObject({ loginState: 'login_required' });
      if (path === 'denied') expect(await reader.status()).toMatchObject({ loginState: 'access_denied' });
    }
  });
  it('cancels queued and active reads without launching another browser or poisoning the queue', async () => {
    const { config } = await setup();
    const reader = new BrowserReader(config, fixtureLaunch); readers.push(reader);
    await reader.read(fixtureUrl, 'text');
    const active = new AbortController(), queued = new AbortController();
    const running = reader.read('https://doc.weixin.qq.com/doc/slow', 'text', active.signal);
    const waiting = reader.read(fixtureUrl, 'text', queued.signal);
    const waitingCheck = expect(waiting).rejects.toMatchObject({ code: 'CANCELLED' });
    const runningCheck = expect(running).rejects.toMatchObject({ code: 'CANCELLED' });
    queued.abort(); await waitingCheck;
    await delay(40); active.abort(); await runningCheck;
    expect((await reader.read(fixtureUrl, 'text')).text).toContain('第0段');
  }, 15000);
  it('normalizes navigation timeouts and closes pages on failure', async () => {
    const { config } = await setup();
    let context: BrowserContext;
    const reader = new BrowserReader(config, async config => { context = await fixtureLaunch(config); return context; });
    readers.push(reader);
    await reader.read(fixtureUrl, 'text');
    config.timeoutMs = 150;
    await expect(reader.read('https://doc.weixin.qq.com/doc/slow', 'text')).rejects.toMatchObject({ code: 'LOAD_TIMEOUT' });
    expect(context!.pages()).toHaveLength(0);
  });
});
