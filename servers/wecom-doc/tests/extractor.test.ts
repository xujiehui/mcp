import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { extractDocument } from '../src/extractor.js';
import { samplePage } from '../src/extract-page.js';
import { fixture, openBrowser } from './helpers.js';

describe('real browser DOM extraction', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await openBrowser(); });
  afterAll(async () => { await browser?.close(); });
  async function read(html: string, format: 'text' | 'markdown' = 'markdown') {
    const page = await browser.newPage();
    try {
      await page.route('https://example.com/**', route => route.abort());
      await page.setContent(html);
      return await extractDocument(page, { format, timeoutMs: 3000, settleMs: 20 });
    } finally { await page.close(); }
  }
  it('preserves semantic content and legitimate duplicate paragraphs while excluding UI', async () => {
    const result = await read(fixture);
    expect(result.title).toBe('测试文档');
    expect(result.text).toContain('# 项目说明');
    expect(result.text).toContain('**企业微信**');
    expect(result.text).toContain('## 功能列表');
    expect(result.text).toContain('- 第一项');
    expect(result.text).toContain('3. 第三项');
    expect(result.text).toContain('| 字段 | 说明 |\n| --- | --- |\n| 名称 | 文档 |');
    expect(result.text).toContain('> 引用内容');
    expect(result.text).toContain('```\nconst a = 1;\n\nconsole.log(a);\n```');
    expect(result.text).toContain('![流程图](https://example.com/image.png)');
    expect(result.text).toContain('[参考资料](https://example.com/a%28b%29)');
    expect(result.text.match(/相同段落/g)).toHaveLength(2);
    expect(result.text).not.toMatch(/工具菜单|目录导航|隐藏正文|编辑器按钮/);
    expect(result.completeness).toBe('unknown');
  });
  it('returns plain text without Markdown wrappers', async () => {
    const result = await read(fixture, 'text');
    expect(result.text).toContain('你好，企业微信。');
    expect(result.text).toContain('字段\t说明\n名称\t文档');
    expect(result.text).not.toContain('**');
    expect(result.text).not.toContain('# 项目说明');
    expect(result.text).toContain('[图片：流程图 https://example.com/image.png]');
  });
  it('scrolls a lazy-loaded inner editor, preserving order without overlap duplicates', async () => {
    const result = await read(`<style>.scroll{height:180px;overflow-y:auto}p{height:60px}</style>
      <div class="scroll"><article role="document"><p id="b0">段落0</p><p id="b1">段落1</p><p id="b2">段落2</p><p id="b3">段落3</p></article></div>
      <script>let next=4;document.querySelector('.scroll').addEventListener('scroll',()=>{const s=document.querySelector('.scroll');if(next<10&&s.scrollTop+s.clientHeight>=s.scrollHeight-10){for(let i=0;i<2;i++){const p=document.createElement('p');p.id='b'+next;p.textContent='段落'+next++;document.querySelector('article').append(p)}}})</script>`);
    expect(result.text).toBe(Array.from({ length: 10 }, (_, i) => `段落${i}`).join('\n\n'));
  });
  it('keeps stable IDs through virtualized paragraph reconstruction', async () => {
    const result = await read(`<style>.scroll{height:180px;overflow:auto}article{height:1200px}p{height:60px}</style>
      <div class="scroll"><article role="document"><p data-block-id="p0">第一页</p><p data-block-id="p1">第二页</p></article></div>
      <script>document.querySelector('.scroll').addEventListener('scroll',()=>{const a=document.querySelector('article');if(document.querySelector('.scroll').scrollTop>100)a.innerHTML='<p data-block-id="p1">第二页</p><p data-block-id="p2">第三页</p>';})</script>`);
    expect(result.text).toBe('第一页\n\n第二页\n\n第三页');
  });
  it.each([
    ['<p>请先登录，扫码登录</p>', 'LOGIN_REQUIRED'],
    ['<main><p>请先登录，扫码登录</p></main>', 'LOGIN_REQUIRED'],
    ['<article role="document"><p>你没有权限，请申请权限</p></article>', 'ACCESS_DENIED'],
    ['<p>你没有权限，请申请权限</p>', 'ACCESS_DENIED'],
    ['<canvas width="500" height="500"></canvas><nav>分享菜单</nav>', 'UNSUPPORTED_DOCUMENT_TYPE'],
    ['<iframe src="about:blank"></iframe>', 'UNSUPPORTED_DOCUMENT_TYPE'],
    ['<div data-document-type="sheet"></div>', 'UNSUPPORTED_DOCUMENT_TYPE'],
    ['<nav>分享 编辑 删除</nav><main><button>分享</button></main>', 'EXTRACTION_FAILED'],
  ])('rejects unsupported pages instead of reading their shell: %s', async (html, code) => {
    const page = await browser.newPage();
    try {
      await page.setContent(html);
      await expect(extractDocument(page, { format: 'markdown', timeoutMs: 150, settleMs: 20 })).rejects.toMatchObject({ code });
    } finally { await page.close(); }
  });
  it('marks omitted canvas and bounded scrolling as partial', async () => {
    const result = await read('<article role="document"><p>可读内容</p><canvas></canvas></article>');
    expect(result.completeness).toBe('partial');
    expect(result.warnings.join('')).toContain('画布');
    const page = await browser.newPage();
    try {
      await page.setContent('<article><p>正文</p></article>');
      expect((await extractDocument(page, { format: 'text', timeoutMs: 1000, settleMs: 10, maxScrolls: 0 })).completeness).toBe('partial');
    } finally { await page.close(); }
  });
  it('waits for an asynchronous editor and honors cancellation and timeouts', async () => {
    const page = await browser.newPage();
    try {
      await page.setContent('<script>setTimeout(()=>document.body.innerHTML=\'<article><p>异步正文</p></article>\',50)</script>');
      expect((await extractDocument(page, { format: 'text', timeoutMs: 2000, settleMs: 20 })).text).toBe('异步正文');
      const cancel = new AbortController();
      cancel.abort();
      await expect(extractDocument(page, { format: 'text', timeoutMs: 1000, signal: cancel.signal })).rejects.toMatchObject({ code: 'CANCELLED' });
      await page.setContent('<article style="height:100000px"><p>正文</p></article>');
      await expect(extractDocument(page, { format: 'text', timeoutMs: 60, settleMs: 20 })).rejects.toMatchObject({ code: 'LOAD_TIMEOUT' });
    } finally { await page.close(); }
  });
  it('does not lose identical siblings when sampling repeatedly', async () => {
    const page: Page = await browser.newPage();
    try {
      await page.setContent('<article><p>重复</p><p>重复</p></article>');
      const first = await page.evaluate(samplePage, { format: 'text', action: 'read' });
      const next = await page.evaluate(samplePage, { format: 'text', action: 'read' });
      expect(first.blocks).toEqual(next.blocks);
      expect(first.blocks[0].key).not.toBe(first.blocks[1].key);
    } finally { await page.close(); }
  });
});
