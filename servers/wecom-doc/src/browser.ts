import { mkdir, stat } from 'node:fs/promises';
import { chromium, errors as playwrightErrors, type BrowserContext, type Page } from 'playwright';
import type { Config } from './config.js';
import { WecomError, checkCancelled } from './errors.js';
import { extractDocument } from './extractor.js';
import type { DocumentData, Format } from './snapshots.js';
import { documentUrl } from './url.js';
import { controlSchema, RemoteLogin, type ControlRequest } from './login.js';

export interface DocumentReader {
  status(): Promise<Record<string, unknown>>;
  read(url: string, format: Format, signal?: AbortSignal): Promise<DocumentData>;
  close(): Promise<void>;
}
export async function launchProfile(config: Config, headless = config.headless): Promise<BrowserContext> {
  await mkdir(config.profileDir, { recursive: true, mode: 0o700 });
  try {
    const context = await chromium.launchPersistentContext(config.profileDir, {
      headless, executablePath: config.executablePath, timeout: config.timeoutMs,
      chromiumSandbox: !config.noSandbox, acceptDownloads: false,
      viewport: { width: 1280, height: 900 },
    });
    // Only navigation is constrained. Content assets are fetched by the page as usual.
    await context.route('**/*', async route => {
      const request = route.request();
      if (request.isNavigationRequest()) {
        let allowed = false;
        try {
          const url = new URL(request.url());
          allowed = url.protocol === 'https:' && !url.port && !url.username && !url.password &&
            ['doc.weixin.qq.com', 'open.weixin.qq.com', 'open.work.weixin.qq.com', 'login.work.weixin.qq.com', 'work.weixin.qq.com'].includes(url.hostname);
        } catch { /* Reject unrecognized navigation. */ }
        if (!allowed) { await route.abort('blockedbyclient'); return; }
      }
      await route.continue();
    });
    return context;
  } catch {
    throw new WecomError('BROWSER_UNAVAILABLE', '无法启动专用浏览器。请安装 Playwright Chromium，检查显示环境、配置目录及是否有其他进程占用该目录。');
  }
}
export class BrowserReader implements DocumentReader {
  private context?: BrowserContext;
  private tail: Promise<unknown> = Promise.resolve();
  private closed = false;
  private active?: AbortController;
  private pendingReads = 0;
  private readonly login = new RemoteLogin();
  private loginState: 'unknown' | 'accessible_document' | 'login_required' | 'access_denied' = 'unknown';
  private checkedAt?: string;
  constructor(private readonly config: Config, private readonly launch: typeof launchProfile = launchProfile) {}
  async status(): Promise<Record<string, unknown>> {
    const profileExists = await stat(this.config.profileDir).then(value => value.isDirectory(), () => false);
    return {
      ok: true, browserRunning: Boolean(this.context), profileExists,
      remoteLoginAvailable: Boolean(this.config.controlSocket), loginInProgress: this.login.active,
      loginState: this.loginState, checkedAt: this.checkedAt ?? null,
      loginDetection: '仅反映最近一次文档读取；配置目录存在不代表登录仍有效。',
      capabilities: ['ordinary-document', 'melo-canvas-document', 'markdown', 'text', 'snapshot-pagination'],
      supportedHost: 'doc.weixin.qq.com', extraction: ['editor-html', 'DOM'],
      compatibility: 'melo-validated-with-one-real-document; other-editors-unverified',
    };
  }
  private async contextFor() {
    if (!this.context) {
      const context = await this.launch(this.config);
      this.context = context;
      context.once('close', () => { if (this.context === context) { this.context = undefined; this.loginState = 'unknown'; } });
      for (const startup of context.pages()) await startup.close();
    }
    return this.context;
  }
  async control(input: ControlRequest): Promise<Record<string, unknown>> {
    const command = controlSchema.parse(input);
    if (this.pendingReads) throw new WecomError('LOGIN_BUSY', '文档读取尚未结束，请稍后再打开登录窗口。');
    const run = async () => {
      if (this.closed) throw new WecomError('BROWSER_UNAVAILABLE', '服务已关闭。');
      switch (command.operation) {
        case 'start': return this.login.start(await this.contextFor(), command.url);
        case 'frame': return this.login.frame(command.sessionId);
        case 'action': return this.login.action(command.sessionId, command.action);
        case 'finish': {
          const result = await this.login.finish(command.sessionId);
          // Close Chromium to flush its persistent profile before acknowledging save.
          await this.context?.close();
          return result;
        }
      }
    };
    const result = this.tail.catch(() => {}).then(run);
    this.tail = result.catch(() => {});
    return result;
  }
  async read(url: string, format: Format, signal?: AbortSignal): Promise<DocumentData> {
    // Validate before starting or enqueueing a browser operation.
    const validated = documentUrl(url);
    const run = async () => {
      checkCancelled(signal);
      if (this.closed) throw new WecomError('BROWSER_UNAVAILABLE', '服务已关闭。');
      if (this.login.active) throw new WecomError('LOGIN_IN_PROGRESS', '请先在托管台保存并结束登录窗口，再读取文档。');
      const controller = new AbortController();
      this.active = controller;
      const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
      let timedOut = false;
      const started = Date.now();
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, this.config.timeoutMs);
      let page: Page | undefined;
      const cancel = () => { void page?.close().catch(() => {}); };
      combined.addEventListener('abort', cancel, { once: true });
      try {
        await this.contextFor();
        checkCancelled(combined);
        page = await this.context!.newPage();
        checkCancelled(combined);
        await page.goto(validated, { waitUntil: 'domcontentloaded', timeout: Math.max(1, this.config.timeoutMs - (Date.now() - started)) });
        const currentHost = new URL(page.url()).hostname;
        if (currentHost !== 'doc.weixin.qq.com') throw new WecomError('LOGIN_REQUIRED', '文档跳转到登录页，请运行 login 命令或在托管台打开登录窗口。');
        const data = await extractDocument(page, { format, signal: combined, timeoutMs: Math.max(1, this.config.timeoutMs - (Date.now() - started)) });
        checkCancelled(combined);
        this.loginState = 'accessible_document'; this.checkedAt = new Date().toISOString();
        return { ...data, url: validated };
      } catch (error) {
        if (timedOut || error instanceof playwrightErrors.TimeoutError) throw new WecomError('LOAD_TIMEOUT', '等待浏览器或文档加载超时。');
        checkCancelled(combined);
        if (error instanceof WecomError) {
          if (error.code === 'LOGIN_REQUIRED' || error.code === 'ACCESS_DENIED') {
            this.loginState = error.code === 'LOGIN_REQUIRED' ? 'login_required' : 'access_denied'; this.checkedAt = new Date().toISOString();
          }
          throw error;
        }
        throw new WecomError('LOAD_FAILED', '文档加载或浏览器操作失败，请检查网络及浏览器状态。');
      } finally {
        clearTimeout(timer); combined.removeEventListener('abort', cancel);
        await page?.close().catch(() => {});
        this.active = undefined;
      }
    };
    this.pendingReads++;
    const result = this.tail.catch(() => {}).then(run).finally(() => { this.pendingReads--; });
    this.tail = result.catch(() => {});
    // A queued cancellation returns promptly, while the queue still preserves ordering.
    if (!signal) return result;
    return new Promise((resolve, reject) => {
      const abort = () => reject(new WecomError('CANCELLED', '读取已取消。'));
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      result.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    });
  }
  async close() {
    this.closed = true; this.active?.abort();
    await this.tail;
    await this.login.close();
    await this.context?.close().catch(() => {});
    this.context = undefined;
  }
}
