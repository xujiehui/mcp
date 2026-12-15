import { mkdtemp, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { BrowserReader } from '../src/browser.js';
import { RemoteLogin, LOGIN_TTL_MS } from '../src/login.js';
import { startControlSocket, sendControl } from '../src/control.js';
import { testConfig, openBrowser } from './helpers.js';
import { launchProfile } from '../src/browser.js';

const url = 'https://doc.weixin.qq.com/doc/login-fixture';
describe('private remote browser login', () => {
  let directory: string, reader: BrowserReader | undefined, socket: Server | undefined;
  afterEach(async () => {
    socket?.closeAllConnections();
    if (socket) await new Promise<void>(resolve => socket!.close(() => resolve()));
    await reader?.close(); reader = undefined; socket = undefined;
    if (directory) await rm(directory, { recursive: true, force: true });
  });
  it('interacts with the real login page, saves cookies, and reuses them after browser restart', async () => {
    directory = await mkdtemp(join(tmpdir(), 'wecom-login-test-'));
    const config = { ...testConfig(join(directory, 'profile')), controlSocket: join(directory, 'control.sock') };
    reader = new BrowserReader(config, async cfg => {
      const context = await launchProfile(cfg);
      await context.route('https://doc.weixin.qq.com/**', async route => {
        const cookies = await context.cookies(url);
        const loggedIn = cookies.some(cookie => cookie.name === 'fixture-session' && cookie.value === 'private-cookie');
        await route.fulfill({ contentType: 'text/html; charset=utf-8', body: loggedIn
          ? '<title>已登录文档</title><article><p>已经通过服务器登录读取正文</p></article>'
          : `<title>扫码登录</title><style>body{margin:0}button{position:absolute;left:10px;top:10px;width:200px;height:60px}input{position:absolute;left:10px;top:100px;width:200px;height:40px}</style><button onclick="document.cookie='fixture-session=private-cookie; Max-Age=3600; Path=/; Secure';document.body.innerHTML='<p>扫码完成</p>'">扫码确认</button><input type="password">` });
      });
      return context;
    });
    socket = await startControlSocket(config.controlSocket, reader);
    expect((await stat(config.controlSocket)).mode & 0o777).toBe(0o600);
    await expect(startControlSocket(config.controlSocket, reader)).rejects.toMatchObject({ code: 'CONFIG_ERROR' });
    const frame = await sendControl(config.controlSocket, { operation: 'start', url });
    expect(frame).toMatchObject({ ok: true, width: 1280, height: 900, loginVerified: false, location: url });
    expect(Buffer.from(frame.data as string, 'base64').subarray(0, 2)).toEqual(Buffer.from([255, 216]));
    expect((await sendControl(config.controlSocket, { operation: 'start', url })).sessionId).toBe(frame.sessionId);
    await expect(reader.read(url, 'text')).rejects.toMatchObject({ code: 'LOGIN_IN_PROGRESS' });
    expect((await sendControl(config.controlSocket, { operation: 'action', sessionId: frame.sessionId, action: { type: 'click', x: 50, y: 120 } })).ok).toBe(true);
    expect((await sendControl(config.controlSocket, { operation: 'action', sessionId: frame.sessionId, action: { type: 'text', text: 'private-input' } })).ok).toBe(true);
    await sendControl(config.controlSocket, { operation: 'action', sessionId: frame.sessionId, action: { type: 'key', key: 'Tab' } });
    await sendControl(config.controlSocket, { operation: 'action', sessionId: frame.sessionId, action: { type: 'scroll', deltaY: 400 } });
    const rejected = await sendControl(config.controlSocket, { operation: 'action', sessionId: frame.sessionId, action: { type: 'navigate', url: 'https://example.com/' } });
    expect(rejected).toMatchObject({ ok: false, code: 'UNSUPPORTED_URL' });
    await sendControl(config.controlSocket, { operation: 'action', sessionId: frame.sessionId, action: { type: 'click', x: 50, y: 30 } });
    const refreshed = await sendControl(config.controlSocket, { operation: 'frame', sessionId: frame.sessionId });
    expect(refreshed.ok).toBe(true);
    expect(JSON.stringify(refreshed)).not.toMatch(/private-input|private-cookie/);
    expect((await sendControl(config.controlSocket, { operation: 'finish', sessionId: frame.sessionId })).ok).toBe(true);
    expect(await reader.status()).toMatchObject({ browserRunning: false, loginInProgress: false });
    expect((await reader.read(url, 'text')).text).toContain('已经通过服务器登录读取正文');
    expect((await sendControl(config.controlSocket, { operation: 'frame', sessionId: frame.sessionId })).code).toBe('LOGIN_SESSION_EXPIRED');
  }, 20000);
  it('expires login windows and can reopen them without locking the profile', async () => {
    const browser = await openBrowser();
    const context = await browser.newContext();
    await context.route('https://doc.weixin.qq.com/**', route => route.fulfill({ contentType: 'text/html', body: '<p>login</p>' }));
    let now = 1000;
    const login = new RemoteLogin(() => now);
    try {
      const first = await login.start(context, url);
      now += LOGIN_TTL_MS;
      await expect(login.frame(first.sessionId as string)).rejects.toMatchObject({ code: 'LOGIN_SESSION_EXPIRED' });
      const second = await login.start(context, url);
      expect(second.sessionId).not.toBe(first.sessionId);
      expect(context.pages()).toHaveLength(1);
      await login.finish(second.sessionId as string);
      expect(login.active).toBe(false);
    } finally { await login.close(); await browser.close(); }
  });
  it('follows login popups, returns to the parent when they close, and closes all login tabs', async () => {
    const browser = await openBrowser();
    const context = await browser.newContext();
    await context.route('https://doc.weixin.qq.com/**', route => route.fulfill({ contentType: 'text/html', body: '<button onclick="window.open(\'https://doc.weixin.qq.com/doc/popup\')">popup</button>' }));
    const login = new RemoteLogin();
    try {
      const start = await login.start(context, url);
      const parent = context.pages()[0];
      const popupEvent = parent.waitForEvent('popup');
      await parent.locator('button').click();
      const popup = await popupEvent; await popup.waitForLoadState('domcontentloaded');
      expect((await login.frame(start.sessionId as string)).location).toBe('https://doc.weixin.qq.com/doc/popup');
      await popup.close();
      expect((await login.frame(start.sessionId as string)).location).toBe(url);
      await login.finish(start.sessionId as string);
      expect(context.pages()).toHaveLength(0);
    } finally { await login.close(); await browser.close(); }
  });
});
