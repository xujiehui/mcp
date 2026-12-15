import { randomUUID } from 'node:crypto';
import type { BrowserContext, Page } from 'playwright';
import { z } from 'zod';
import { WecomError } from './errors.js';
import { documentUrl } from './url.js';

export const LOGIN_TTL_MS = 10 * 60 * 1000;
export const loginActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('click'), x: z.number().min(0).max(1279), y: z.number().min(0).max(899) }).strict(),
  z.object({ type: z.literal('text'), text: z.string().min(1).max(2000) }).strict(),
  z.object({ type: z.literal('key'), key: z.enum(['Enter', 'Tab', 'Shift+Tab', 'Escape', 'Backspace', 'Control+A', 'Meta+A', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) }).strict(),
  z.object({ type: z.literal('scroll'), deltaY: z.number().int().min(-2000).max(2000) }).strict(),
  z.object({ type: z.literal('navigate'), url: z.string().max(16384) }).strict(),
]);
export type LoginAction = z.infer<typeof loginActionSchema>;
export const controlSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('start'), url: z.string().max(16384).optional() }).strict(),
  z.object({ operation: z.literal('frame'), sessionId: z.string().uuid() }).strict(),
  z.object({ operation: z.literal('action'), sessionId: z.string().uuid(), action: loginActionSchema }).strict(),
  z.object({ operation: z.literal('finish'), sessionId: z.string().uuid() }).strict(),
]);
export type ControlRequest = z.infer<typeof controlSchema>;
type LoginSession = { id: string; page: Page; pages: Set<Page>; expiresAt: number; timer: ReturnType<typeof setTimeout> };

/** One browser login session, only reachable through the private admin socket. */
export class RemoteLogin {
  private session?: LoginSession;
  constructor(private readonly now: () => number = Date.now) {}
  get active() { return Boolean(this.session); }
  async start(context: BrowserContext, url?: string) {
    if (this.session && this.now() < this.session.expiresAt && !this.session.page.isClosed()) return this.frame(this.session.id);
    await this.close();
    const target = url ? documentUrl(url) : 'https://doc.weixin.qq.com/';
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.setViewportSize({ width: 1280, height: 900 });
    const id = randomUUID();
    const timer = setTimeout(() => { void this.close(); }, LOGIN_TTL_MS);
    timer.unref();
    this.session = { id, page, pages: new Set([page]), expiresAt: this.now() + LOGIN_TTL_MS, timer };
    const watch = (parent: Page) => parent.on('popup', popup => {
      const session = this.session;
      if (!session || session.id !== id || session.pages.size >= 5) { void popup.close().catch(() => {}); return; }
      session.pages.add(popup); session.page = popup;
      popup.setDefaultTimeout(5000);
      void popup.setViewportSize({ width: 1280, height: 900 }).catch(() => {});
      watch(popup);
    });
    watch(page);
    try {
      // The QR/login screen can continue loading after this response.
      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 20000 });
      return await this.frame(id);
    } catch {
      await this.close();
      throw new WecomError('LOGIN_LOAD_FAILED', '登录页加载失败，请检查服务器网络后重试。');
    }
  }
  private get(id: string) {
    const session = this.session;
    if (session?.page.isClosed()) {
      const previous = [...session.pages].reverse().find(page => !page.isClosed());
      if (previous) session.page = previous;
    }
    if (!session || session.id !== id || this.now() >= session.expiresAt || session.page.isClosed())
      throw new WecomError('LOGIN_SESSION_EXPIRED', '登录窗口已关闭或过期，请重新打开。');
    return session;
  }
  async frame(id: string): Promise<Record<string, unknown>> {
    const session = this.get(id);
    const data = await session.page.screenshot({ type: 'jpeg', quality: 75, timeout: 5000 });
    if (data.length > 2 * 1024 * 1024) throw new WecomError('LOGIN_IMAGE_TOO_LARGE', '登录画面过大，请稍后刷新。');
    const parsed = new URL(session.page.url());
    return {
      ok: true, sessionId: session.id, expiresAt: new Date(session.expiresAt).toISOString(),
      width: 1280, height: 900, mimeType: 'image/jpeg', data: data.toString('base64'),
      // Login redirect query strings may contain temporary credentials.
      location: `${parsed.origin}${parsed.pathname}`, loginVerified: false,
    };
  }
  async action(id: string, input: LoginAction) {
    const { page } = this.get(id);
    const action = loginActionSchema.parse(input);
    switch (action.type) {
      case 'click': await page.mouse.click(action.x, action.y); break;
      case 'text': await page.keyboard.insertText(action.text); break;
      case 'key': await page.keyboard.press(action.key); break;
      case 'scroll': await page.mouse.wheel(0, action.deltaY); break;
      case 'navigate': await page.goto(documentUrl(action.url), { waitUntil: 'domcontentloaded', timeout: 20000 }); break;
    }
    return { ok: true };
  }
  async finish(id: string) { this.get(id); await this.close(); return { ok: true, loginVerified: false }; }
  async close() {
    const session = this.session;
    this.session = undefined;
    if (session) { clearTimeout(session.timer); await Promise.all([...session.pages].map(page => page.close().catch(() => {}))); }
  }
}
