import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { extractDocument } from '../src/extractor.js';
import { exportMeloDocument } from '../src/melo.js';
import { openBrowser } from './helpers.js';

// Reproduces the observed Melo API shape, with entirely synthetic document data.
const html = `<h1>画布文档</h1><p>请先登录是本文讨论的提示语。</p><p>重复段落</p><p>重复段落</p>
<p style="mso-list:l1 level1"><span><span style="mso-list:Ignore">● </span></span><span>第一项</span></p>
<p style="mso-list:l1 level2"><span style="mso-list:Ignore">3. </span><span style="font-weight:700">嵌套项</span></p>
<table><tr><td>列名</td><td>内容</td></tr><tr><td>甲</td><td>乙</td></tr></table>
<p><a href="https://example.com/ref">引用</a><img src="https://example.com/picture.png" alt="架构图"></p>
<p style="display:none">隐藏内容</p><nav>导出菜单</nav>`;

describe('Melo canvas editor adapter', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await openBrowser(); });
  afterAll(async () => { await browser?.close(); });
  async function fixture(options: { html?: string; copyable?: boolean; chunked?: boolean; loading?: boolean; fail?: boolean; delay?: number; featureDelay?: number } = {}) {
    const page = await browser.newPage();
    await page.route('https://doc.weixin.qq.com/**', route => route.fulfill({ contentType: 'text/html', body: '<title>页面标题</title><nav>分享工具菜单</nav><canvas class="melo-page-main-view"></canvas>' }));
    await page.goto('https://doc.weixin.qq.com/doc/canvas-fixture');
    await page.evaluate(options => {
      const global = window as any;
      const canvas = document.querySelector('canvas')!;
      if (options.delay) { canvas.id = 'melo-measure-canvas'; canvas.className = ''; }
      const mount = () => {
        canvas.className = 'melo-page-main-view';
        global.clientVars = { title: '编辑器标题', collab_client_vars: { isChunked: Boolean(options.chunked) }, userInfo: { token: 'secret-auth-data' } };
        global.fixtureSelection = { gcpBegin: 7, len: 2 };
        global.pad = { editor: {
          isMeloEditor: true, onlyFirstPage: false, isRenderFinish: true, isEditFeatureLoaded: !options.featureDelay,
          isCopyable: () => options.copyable !== false,
          _state: { _dataEngine: { getIsChunkLoading: () => Boolean(options.loading) }, getTextStream: () => ({ getLength: () => 1000, validRange: () => ({ gcpBegin: 0, len: 1000 }) }) },
          getCopyContent: (range: any) => {
            if (options.fail) throw new Error('secret-auth-data');
            global.fixtureRange = range;
            if (options.featureDelay && !global.fixtureFeatureRequested) {
              global.fixtureFeatureRequested = true;
              setTimeout(() => { global.pad.editor.isEditFeatureLoaded = true; }, options.featureDelay);
            }
            return { html: global.pad.editor.isEditFeatureLoaded ? options.html : '<p>尚未包含表格和图片</p>', plain: '纯文本回退' };
          },
        } };
      };
      if (options.delay) setTimeout(mount, options.delay); else mount();
    }, { ...options, html: options.html ?? html });
    return page;
  }
  async function read(page: Page, format: 'markdown' | 'text' = 'markdown') {
    return extractDocument(page, { format, timeoutMs: 2000, settleMs: 20 });
  }
  it('reads semantic HTML from a canvas editor without changing selection or leaking internal data', async () => {
    const page = await fixture();
    try {
      const result = await read(page);
      expect(result.title).toBe('编辑器标题');
      expect(result.text).toContain('# 画布文档');
      expect(result.text).toContain('请先登录是本文讨论的提示语。');
      expect(result.text.match(/重复段落/g)).toHaveLength(2);
      expect(result.text).toContain('- 第一项');
      expect(result.text).toContain('  3. **嵌套项**');
      expect(result.text).toContain('| 列名 | 内容 |\n| --- | --- |\n| 甲 | 乙 |');
      expect(result.text).toContain('![架构图](https://example.com/picture.png)');
      expect(result.text).not.toMatch(/工具菜单|导出菜单|隐藏内容|secret-auth-data/);
      expect(result.completeness).toBe('unknown');
      expect(await page.evaluate(() => (window as any).fixtureSelection)).toEqual({ gcpBegin: 7, len: 2 });
      expect((await read(page, 'text')).text).toContain('列名\t内容\n甲\t乙');
    } finally { await page.close(); }
  });
  it('keeps exported HTML inert and never fetches its assets or executes embedded code', async () => {
    const page = await fixture({ html: '<h2>安全正文</h2><script>window.exportExecuted=true</script><style>body{display:none}</style><p><img src="https://example.com/private-image" onerror="window.exportExecuted=true"></p><iframe src="https://example.com/frame"></iframe>' });
    const requests: string[] = [];
    page.on('request', request => requests.push(request.url()));
    try {
      expect((await read(page)).text).toContain('## 安全正文');
      expect(await page.evaluate(() => (window as any).exportExecuted)).toBeUndefined();
      expect(requests).toEqual([]);
    } finally { await page.close(); }
  });
  it('waits for the canvas model to mount and marks chunked content partial', async () => {
    const page = await fixture({ delay: 60, chunked: true });
    try {
      const result = await read(page);
      expect(result.completeness).toBe('partial');
      expect(result.warnings.join('')).toContain('分块');
    } finally { await page.close(); }
  });
  it('waits for lazy export codecs even when the first screen and text model are already ready', async () => {
    const page = await fixture({ featureDelay: 80 });
    try {
      const result = await read(page);
      expect(result.text).toContain('| 列名 | 内容 |');
      expect(result.text).toContain('![架构图]');
      expect(result.text).not.toContain('尚未包含表格和图片');
    } finally { await page.close(); }
  });
  it('returns a marked partial snapshot when editing features never report ready in a read-only session', async () => {
    const page = await fixture({ featureDelay: 10000 });
    try {
      const result = await extractDocument(page, { format: 'text', timeoutMs: 250, settleMs: 20 });
      expect(result.completeness).toBe('partial');
      expect(result.warnings.join('')).toContain('未报告就绪');
    } finally { await page.close(); }
  });
  it.each([
    [{ copyable: false }, 'ACCESS_DENIED'],
    [{ fail: true }, 'EXTRACTION_FAILED'],
    [{ loading: true }, 'LOAD_TIMEOUT'],
  ] as const)('fails safely when model data cannot be read: %j', async (options, code) => {
    const page = await fixture(options);
    try {
      const result = extractDocument(page, { format: 'text', timeoutMs: 150, settleMs: 20 });
      await expect(result).rejects.toMatchObject({ code });
      await result.catch(error => expect(error.message).not.toContain('secret-auth-data'));
    } finally { await page.close(); }
  });
  it('bounds the exported range before copying and supports a plain-text fallback', async () => {
    const page = await fixture({ html: '' });
    try {
      const model = await page.evaluate(exportMeloDocument, 50);
      expect(model.state).toBe('ready');
      expect(model.plain).toBe('纯文本回退');
      expect(model.warnings.join('')).toContain('截断');
      expect(await page.evaluate(() => (window as any).fixtureRange)).toEqual({ gcpBegin: 0, len: 50 });
      expect((await read(page)).completeness).toBe('partial');
    } finally { await page.close(); }
  });
  it('rejects changed APIs without treating toolbar text as a document', async () => {
    const page = await fixture();
    try {
      await page.evaluate(() => { (window as any).pad.editor._state.getTextStream = () => ({}); });
      await expect(read(page)).rejects.toMatchObject({ code: 'UNSUPPORTED_DOCUMENT_TYPE' });
    } finally { await page.close(); }
  });
  it('can cancel while the canvas model is loading', async () => {
    const page = await fixture({ loading: true });
    try {
      const controller = new AbortController();
      const reading = extractDocument(page, { format: 'text', timeoutMs: 2000, settleMs: 20, signal: controller.signal });
      setTimeout(() => controller.abort(), 30);
      await expect(reading).rejects.toMatchObject({ code: 'CANCELLED' });
    } finally { await page.close(); }
  });
});
