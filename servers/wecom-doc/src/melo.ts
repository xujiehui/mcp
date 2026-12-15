/** Runs inside the authenticated page. Only reads the editor's copy representation;
 * never changes selection, invokes clipboard APIs, or returns internal/auth data. */
export interface MeloExport {
  state: 'missing' | 'loading' | 'ready' | 'denied' | 'failed';
  title?: string; html?: string; plain?: string; featuresReady?: boolean; warnings: string[];
}
export function exportMeloDocument(maxChars: number): MeloExport {
  const missing: MeloExport = { state: 'missing', warnings: [] };
  if (location.hostname !== 'doc.weixin.qq.com') return missing;
  // These are private provider APIs. Feature-detect every required operation and
  // fail closed when their representation changes instead of reading page chrome.
  type Range = { gcpBegin: number; len: number };
  type Editor = {
    isMeloEditor?: boolean; onlyFirstPage?: boolean;
    isRenderFinish?: boolean; isEditFeatureLoaded?: boolean;
    isCopyable?: () => boolean;
    getCopyContent?: (range: Range) => { html?: unknown; plain?: unknown };
    _state?: {
      _dataEngine?: { getIsChunkLoading?: () => boolean };
      getTextStream?: () => { getLength?: () => number; validRange?: () => Range };
    };
  };
  const global = window as unknown as {
    pad?: { editor?: Editor };
    clientVars?: { title?: string; collab_client_vars?: { isChunked?: boolean } };
  };
  const editor = global.pad?.editor;
  if (!document.querySelector('.melo-page-main-view')) return document.querySelector('#melo-measure-canvas') || editor?.isMeloEditor ? { state: 'loading', warnings: [] } : missing;
  if (!editor?.isMeloEditor) return { state: 'loading', warnings: [] };
  if (typeof editor.isCopyable !== 'function' || typeof editor.getCopyContent !== 'function') return missing;
  try {
    if (!editor.isCopyable()) return { state: 'denied', warnings: [] };
    // First-screen render completion is insufficient for lazy export codecs.
    if (typeof editor.isRenderFinish !== 'boolean' || typeof editor.isEditFeatureLoaded !== 'boolean') return missing;
    if (!editor.isRenderFinish) return { state: 'loading', warnings: [] };
    const engine = editor._state?._dataEngine;
    const stream = editor._state?.getTextStream?.();
    if (!stream || typeof stream.getLength !== 'function' || typeof stream.validRange !== 'function') return missing;
    if (typeof engine?.getIsChunkLoading !== 'function') return missing;
    if (engine.getIsChunkLoading()) return { state: 'loading', warnings: [] };
    const length = stream.getLength();
    if (!Number.isSafeInteger(length) || length < 0) return missing;
    if (!length) return { state: 'loading', warnings: [] };
    const range = stream.validRange();
    if (!range || range.gcpBegin !== 0 || range.len !== length) return missing;
    const warnings: string[] = [];
    // validRange() creates a new range; changing its length does not modify the
    // document or the user's selection. Bound work before invoking HTML export.
    if (range.len > maxChars) { range.len = maxChars; warnings.push('达到 200 万字符上限，正文已截断。'); }
    if (global.clientVars?.collab_client_vars?.isChunked || editor.onlyFirstPage) warnings.push('编辑器启用了分块或首页加载，快照可能只包含已加载正文。');
    const result = editor.getCopyContent(range);
    // Some read-only sessions never report editing features ready. Allow bounded
    // stabilization of their copy representation, with an explicit warning.
    const featuresReady = editor.isEditFeatureLoaded;
    if (!featuresReady) warnings.push('编辑器延迟模块未报告就绪，稳定快照仍可能缺少部分格式、表格或图片。');
    if (!result || typeof result.html !== 'string' || typeof result.plain !== 'string') return featuresReady ? missing : { state: 'loading', warnings: [] };
    const title = typeof global.clientVars?.title === 'string' ? global.clientVars.title.slice(0, 2000) : document.title.slice(0, 2000);
    if (!result.html.trim() && !result.plain.trim()) return { state: 'loading', warnings: [] };
    if (result.html.length > 16_000_000 || !result.html.trim()) {
      warnings.push('编辑器 HTML 不可用或超过大小限制，使用纯文本导出，格式及图片引用可能缺失。');
      return { state: 'ready', title, plain: result.plain.slice(0, maxChars), featuresReady, warnings };
    }
    return { state: 'ready', title, html: result.html, featuresReady, warnings };
  } catch {
    // Never forward exceptions from provider code: they may contain private data.
    return { state: 'failed', warnings: [] };
  }
}
