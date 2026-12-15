import { setTimeout as delay } from 'node:timers/promises';
import type { Page } from 'playwright';
import { WecomError, checkCancelled } from './errors.js';
import { samplePage, type PageSample } from './extract-page.js';
import { MAX_DOCUMENT_CHARS, type DocumentData, type Format } from './snapshots.js';
import { exportMeloDocument, type MeloExport } from './melo.js';

export interface ExtractOptions { format: Format; signal?: AbortSignal; timeoutMs: number; settleMs?: number; maxScrolls?: number; }
export async function extractDocument(page: Page, options: ExtractOptions): Promise<DocumentData> {
  const { format, signal, timeoutMs, settleMs = 250, maxScrolls = 200 } = options;
  const deadline = Date.now() + timeoutMs;
  const check = () => { checkCancelled(signal); if (Date.now() >= deadline) throw new WecomError('LOAD_TIMEOUT', '等待文档加载或提取超时。'); };
  const pause = async () => { check(); try { await delay(Math.min(settleMs, Math.max(1, deadline - Date.now())), undefined, { signal }); } catch { checkCancelled(signal); } check(); };
  const sample = async (action: 'read' | 'reset' | 'scroll'): Promise<PageSample> => {
    check();
    const value = await page.evaluate(samplePage, { format, action });
    check();
    if (value.state === 'login') throw new WecomError('LOGIN_REQUIRED', value.reason!);
    if (value.state === 'denied') throw new WecomError('ACCESS_DENIED', value.reason!);
    return value;
  };
  let current = await sample('reset');
  // No body fallback: a loaded shell is not a document. Allow asynchronous editors to mount.
  let readyDeadline = Math.min(deadline, Date.now() + 10000);
  let previousModel: MeloExport | undefined;
  let modelWaitUntil: number | undefined;
  while (current.state !== 'ready') {
    if (current.state === 'unsupported') {
      if (current.renderer !== 'canvas') throw new WecomError('UNSUPPORTED_DOCUMENT_TYPE', current.reason!);
      // Recognized canvas editors download their export codecs after first paint.
      // Give them the remaining request budget, not the generic shell's 10 s.
      readyDeadline = deadline;
      const model = await page.evaluate(exportMeloDocument, MAX_DOCUMENT_CHARS);
      check();
      if (model.state === 'ready') modelWaitUntil ??= deadline - Math.min(2000, Math.max(2 * settleMs, timeoutMs * 0.1));
      if (model.state === 'denied') throw new WecomError('ACCESS_DENIED', '文档当前不允许复制，无法读取编辑器正文。');
      if (model.state === 'failed') throw new WecomError('EXTRACTION_FAILED', '编辑器正文导出失败，未读取页面菜单。');
      if (model.state === 'missing') throw new WecomError('UNSUPPORTED_DOCUMENT_TYPE', current.reason!);
      const stable = model.state === 'ready' && previousModel?.state === 'ready' && model.html === previousModel.html && model.plain === previousModel.plain && model.title === previousModel.title && model.warnings.join('\n') === previousModel.warnings.join('\n');
      previousModel = model;
      if (stable && (model.featuresReady || Date.now() >= modelWaitUntil!)) {
        const rendered = model.html === undefined ? undefined : await page.evaluate(samplePage, { format, action: 'read' as const, html: model.html, title: model.title });
        check();
        const text = (rendered ? rendered.blocks.map(block => block.text).join('\n\n') : format === 'markdown'
          ? (model.plain || '').replace(/([\\`*_[\]<>#])/g, '\\$1') : model.plain || '').slice(0, MAX_DOCUMENT_CHARS);
        if (!text.trim()) throw new WecomError('EXTRACTION_FAILED', '编辑器未返回可提取的正文。');
        const warnings = [...model.warnings, ...(rendered?.warnings || [])];
        if (rendered && rendered.blocks.reduce((size, block) => size + block.text.length + 2, 0) > MAX_DOCUMENT_CHARS) warnings.push('达到 200 万字符上限，正文已截断。');
        const partial = warnings.length > 0;
        warnings.push('基于已登录画布编辑器的 HTML 正文提取；编辑器版本、分块加载及复杂布局可能影响完整性。');
        return { title: model.title || current.title, url: page.url(), format, text, completeness: partial ? 'partial' : 'unknown', warnings: [...new Set(warnings)] };
      }
    }
    const unavailable = () => current.renderer === 'canvas'
      ? new WecomError('LOAD_TIMEOUT', '等待画布编辑器正文加载超时。')
      : new WecomError('EXTRACTION_FAILED', current.reason || '未识别到可提取正文的编辑器。');
    if (Date.now() + settleMs >= readyDeadline) throw unavailable();
    try { await pause(); current = await sample('reset'); }
    catch (error) {
      if (error instanceof WecomError && error.code === 'LOAD_TIMEOUT') throw unavailable();
      throw error;
    }
  }
  const title = current.title;
  const blocks = new Map<string, string>();
  const warnings = new Set<string>();
  let chars = 0, stableBottom = 0, finished = false, partial = false;
  for (let iteration = 0; iteration <= maxScrolls; iteration++) {
    check();
    if (current.state !== 'ready') throw new WecomError('EXTRACTION_FAILED', '读取期间正文区域消失，请确认登录及文档状态。');
    for (const warning of current.warnings) { warnings.add(warning); partial = true; }
    let added = false;
    for (const block of current.blocks) {
      const previous = blocks.get(block.key);
      if (previous === block.text) continue;
      if (previous !== undefined) {
        // A recycled DOM node cannot safely identify a logical paragraph.
        partial = true;
        warnings.add('读取期间段落发生变化或 DOM 被复用，请检查正文完整性。');
        // Retain both versions rather than silently overwriting unseen virtualized text.
        const versionKey = `${block.key}:version:${block.text}`;
        if (blocks.has(versionKey)) continue;
        blocks.set(versionKey, block.text);
      } else blocks.set(block.key, block.text);
      chars += block.text.length + 2; added = true;
      if (chars >= MAX_DOCUMENT_CHARS) break;
    }
    if (chars >= MAX_DOCUMENT_CHARS) { partial = true; warnings.add('达到 200 万字符上限，正文已截断。'); break; }
    stableBottom = current.atBottom && !added ? stableBottom + 1 : 0;
    if (stableBottom >= 3) { finished = true; break; }
    if (iteration === maxScrolls) break;
    await sample('scroll');
    await pause();
    current = await sample('read');
  }
  if (!finished) { partial = true; warnings.add('触及滚动或提取上限，可能仍有未加载正文。'); }
  warnings.add('基于页面 DOM 提取，尚未通过真实企业微信样例验证，无法保证全文完整。');
  const text = [...blocks.values()].join('\n\n').slice(0, MAX_DOCUMENT_CHARS);
  if (!text.trim()) throw new WecomError('EXTRACTION_FAILED', '未提取到文档正文。');
  return { title, url: page.url(), format, text, completeness: partial ? 'partial' : 'unknown', warnings: [...warnings] };
}
