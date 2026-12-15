/** Serialized into the page by Playwright: all runtime helpers must stay inside. */
export interface PageSample {
  state: 'ready' | 'loading' | 'login' | 'denied' | 'unsupported';
  reason?: string; title: string; blocks: { key: string; text: string }[];
  atBottom: boolean; scrollTop: number; scrollHeight: number; warnings: string[];
  renderer?: 'canvas';
}
export function samplePage(args: { format: 'markdown' | 'text'; action: 'read' | 'reset' | 'scroll'; html?: string; title?: string }): PageSample {
  type State = { ids: WeakMap<Element, number>; counter: number };
  const global = globalThis as typeof globalThis & { __wecomDocReader?: State };
  const exported = args.html !== undefined;
  const state = exported ? { ids: new WeakMap<Element, number>(), counter: 0 } : global.__wecomDocReader ??= { ids: new WeakMap(), counter: 0 };
  const warnings = new Set<string>();
  const markdown = args.format === 'markdown';
  const excluded = 'script,style,noscript,template,nav,aside,header,footer,[role="toolbar"],[role="navigation"],[role="menu"],[data-wecom-reader-ignore]';
  const visible = (el: Element): boolean => {
    for (let current: Element | null = el; current; current = current.parentElement) {
      const style = getComputedStyle(current);
      const inline = (current as HTMLElement).style;
      if (current.matches(excluded) || current.hasAttribute('hidden') || current.getAttribute('aria-hidden') === 'true' || style.display === 'none' || style.visibility === 'hidden' || inline?.display === 'none' || inline?.visibility === 'hidden') return false;
    }
    return true;
  };
  const visibleText = (el: Element) => {
    // innerText can be empty when browser fonts are unavailable. Inspect visible
    // text nodes instead, without letting script or hidden text determine state.
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let text = '', count = 0;
    for (let node = walker.nextNode(); node && ++count <= 10000 && text.length < 20000; node = walker.nextNode()) {
      if (node.parentElement && visible(node.parentElement)) text += (node.textContent || '').slice(0, 20000 - text.length);
    }
    return text;
  };
  const title = (args.title || document.querySelector('meta[property="og:title"]')?.getAttribute('content') || document.title || '').slice(0, 2000);
  const empty = (status: PageSample['state'], reason?: string): PageSample => ({ state: status, reason, title, blocks: [], atBottom: false, scrollTop: 0, scrollHeight: 0, warnings: [] });
  if (!exported && (/\/(?:sheet|smartsheet|slide|form|mind|board)(?:\/|$)/i.test(location.pathname) || document.querySelector('[data-document-type="sheet"],.spreadsheet-container')))
    return empty('unsupported', '首版不支持在线表格或其他非普通文档。');

  const selectors = ['.ProseMirror', '[data-slate-editor="true"]', '.ql-editor', '.public-DraftEditor-content', '.tiptap', '[role="document"]', '.doc-content', '.document-content', '[contenteditable="true"]', 'article'];
  let root: HTMLElement | undefined;
  if (exported) {
    // Template contents stay inert: scripts, event handlers, image loads and CSS
    // from a document export never enter the live editor or a network page.
    const container = document.createElement('template');
    container.innerHTML = '<article></article>';
    root = container.content.firstElementChild as HTMLElement;
    const content = document.createElement('template');
    content.innerHTML = args.html!;
    root.append(content.content);
  }
  for (const selector of exported ? [] : selectors) {
    const candidates = Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(el => visible(el) && !el.matches('[role="textbox"],input,textarea') && el.querySelector('p,h1,h2,h3,h4,h5,h6,li,table,pre,blockquote,img,[data-block-id],[data-block="true"]'));
    // Prefer the outermost matching root so page wrappers are included only once.
    root = candidates.find(el => !candidates.some(other => other !== el && other.contains(el)));
    if (root) break;
  }
  if (!root) {
    const text = document.body ? visibleText(document.body) : '';
    if (/无权访问|暂无权限|没有权限|申请权限|文档已删除|文档不存在|permission denied|access denied/i.test(text)) return empty('denied', '文档无权访问、已删除或不存在。');
    if (/扫码登录|扫描二维码.*登录|请先登录|登录后查看|登录后访问|sign in to|log in to/i.test(text) || /(?:^|\/)(?:login|signin|qrconnect)(?:\/|$)/i.test(location.pathname)) return empty('login', '请运行 login 命令或在托管台打开登录窗口，扫码并确认文档可访问。');
    if (Array.from(document.querySelectorAll('canvas')).some(visible)) return { ...empty('unsupported', '检测到未适配的画布编辑器，无法读取正文。'), renderer: 'canvas' };
    if (document.querySelector('iframe')) return empty('unsupported', '正文可能位于 iframe，首版尚未适配。');
    return empty('loading', '没有识别到支持的文档正文区域。');
  }
  const rootText = visibleText(root).trim();
  const placeholder = rootText.length < 500 && root.querySelectorAll('p').length <= 2 && !root.querySelector('h1,h2,h3,h4,h5,h6,table,ul,ol,pre,img');
  if (!exported && placeholder && /^(?:你|您|当前账号)?(?:无权访问|暂无权限|没有权限|申请权限|文档已删除|文档不存在|access denied|permission denied)/i.test(rootText))
    return empty('denied', '文档无权访问、已删除或不存在。');
  if (!exported && placeholder && /^(?:请先登录|扫码登录|登录后查看|登录后访问|扫描二维码.*登录|sign in to|log in to)/i.test(rootText))
    return empty('login', '请运行 login 命令或在托管台打开登录窗口，扫码并确认文档可访问。');
  if (!rootText && !root.querySelector('img')) {
    if (root.querySelector('canvas')) return { ...empty('unsupported', '检测到未适配的画布编辑器，无法读取正文。'), renderer: 'canvas' };
    return empty('loading', '正文尚未加载，或当前编辑器不受支持。');
  }
  if (root.querySelector('canvas,iframe')) warnings.add('正文包含画布或 iframe，其中的内容未读取。');
  if (root.querySelector('[rowspan],[colspan]')) warnings.add('表格含合并单元格，输出不保留合并布局。');

  let scroller: HTMLElement = document.scrollingElement as HTMLElement || document.documentElement;
  for (let el: HTMLElement | null = root; el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 2 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) { scroller = el; break; }
  }
  if (!exported && args.action === 'reset') scroller.scrollTop = 0;
  if (!exported && args.action === 'scroll') scroller.scrollTop += Math.max(200, scroller.clientHeight * 0.75);
  const absoluteUrl = (value: string | null): string => {
    if (!value) return '';
    try { const url = new URL(value, location.href); return /^https?:$/.test(url.protocol) ? url.href : ''; } catch { return ''; }
  };
  const escape = (text: string) => markdown ? text.replace(/([\\`*_[\]<>])/g, '\\$1') : text;
  const href = (value: string) => value.replace(/[()\s]/g, char => char === '(' ? '%28' : char === ')' ? '%29' : encodeURIComponent(char));
  let visited = 0, budget = 2_000_000;
  const render = (node: Node, depth = 0, literal = false): string => {
    if (++visited > 100000 || budget <= 0 || depth > 100) { warnings.add('正文扫描达到保护上限，结果不完整。'); return ''; }
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent || '').slice(0, budget);
      budget -= text.length;
      return literal ? text : escape(text.replace(/\s+/g, ' '));
    }
    if (!(node instanceof Element) || !visible(node)) return '';
    const tag = node.tagName;
    if (exported && /mso-list\s*:\s*ignore/i.test(node.getAttribute('style') || '')) return '';
    if (/^(INPUT|TEXTAREA|SELECT|CANVAS|IFRAME|SVG)$/.test(tag)) return '';
    if (tag === 'BR') return '\n';
    if (tag === 'IMG') {
      const alt = (node.getAttribute('alt') || '图片').slice(0, 2000);
      const url = absoluteUrl(node.getAttribute('src') || node.getAttribute('data-src'));
      if (!url) warnings.add('部分图片没有可用的 HTTP 引用。');
      return markdown && url ? `![${escape(alt)}](${href(url)})` : `[图片：${alt}${url ? ` ${url}` : ''}]`;
    }
    if (tag === 'TABLE') {
      const rows = Array.from(node.querySelectorAll('tr')).filter(row => row.closest('table') === node && visible(row)).map(row => Array.from(row.children).filter(cell => /^(TD|TH)$/.test(cell.tagName) && visible(cell)).map(cell => render(cell, depth + 1).trim().replace(/\n/g, markdown ? '<br>' : ' ')));
      if (!rows.length) return '';
      if (!markdown) return rows.map(row => row.join('\t')).join('\n');
      const columns = Math.max(...rows.map(row => row.length));
      const line = (row: string[]) => '| ' + Array.from({ length: columns }, (_, i) => (row[i] || '').replace(/\|/g, '\\|')).join(' | ') + ' |';
      return [line(rows[0]), line(Array(columns).fill('---')), ...rows.slice(1).map(line)].join('\n');
    }
    if (tag === 'PRE') {
      const code = Array.from(node.childNodes).map(child => render(child, depth + 1, true)).join('').trimEnd();
      const fence = '`'.repeat(Math.max(3, ...Array.from(code.matchAll(/`+/g), match => match[0].length + 1)));
      return markdown ? `${fence}\n${code}\n${fence}` : code;
    }
    let text = Array.from(node.childNodes).map(child => render(child, depth + 1, literal)).join('');
    if (exported && tag === 'P') {
      const list = (node.getAttribute('style') || '').match(/mso-list\s*:[^;]*\blevel(\d+)/i);
      if (list) {
        const marker = Array.from(node.querySelectorAll('[style]')).find(el => /mso-list\s*:\s*ignore/i.test(el.getAttribute('style') || ''))?.textContent?.trim() || '';
        const number = marker.match(/^(\d+)[.)]/)?.[1];
        const level = Math.max(0, Math.min(10, Number(list[1]) - 1));
        return (markdown ? '  '.repeat(level) + (number ? `${number}. ` : '- ') : '') + text.trim();
      }
    }
    if (tag === 'A') {
      const url = absoluteUrl(node.getAttribute('href'));
      if (markdown && url) return `[${text.trim()}](${href(url)})`;
    }
    if (markdown && /^(STRONG|B)$/.test(tag)) return `**${text}**`;
    if (markdown && /^(EM|I)$/.test(tag)) return `*${text}*`;
    if (exported && markdown && tag === 'SPAN') {
      const style = (node as HTMLElement).style;
      if (/^(bold|[6-9]00)$/.test(style.fontWeight) && text.trim()) text = `**${text}**`;
      if (style.fontStyle === 'italic' && text.trim()) text = `*${text}*`;
    }
    if (markdown && tag === 'CODE' && !literal) return '`' + text.replace(/`/g, '\\`') + '`';
    if (/^H[1-6]$/.test(tag) && markdown) return '#'.repeat(Number(tag[1])) + ' ' + text.trim();
    if (tag === 'LI') {
      const parent = node.parentElement;
      const index = Array.from(parent?.children || []).indexOf(node) + Number(parent?.getAttribute('start') || 1);
      const bullet = parent?.tagName === 'OL' ? `${index}. ` : '- ';
      return '\n' + (markdown ? bullet : '') + text.trim().replace(/\n/g, markdown ? '\n  ' : '\n');
    }
    if (tag === 'BLOCKQUOTE' && markdown) return text.trim().split('\n').map(line => '> ' + line).join('\n');
    if (/^(P|DIV|SECTION|UL|OL)$/.test(tag)) text += '\n';
    return text;
  };
  const blocks: PageSample['blocks'] = [];
  let scanned = 0;
  const walk = (element: Element, depth = 0) => {
    if (++scanned > 100000 || depth > 100 || budget <= 0) { warnings.add('正文扫描达到保护上限，结果不完整。'); return; }
    if (!visible(element)) return;
    const atomic = element.matches('p,h1,h2,h3,h4,h5,h6,ul,ol,table,pre,blockquote,img');
    const leaf = !element.querySelector('p,h1,h2,h3,h4,h5,h6,ul,ol,table,pre,blockquote,div,section');
    if (atomic || leaf) {
      let text = render(element).trimEnd();
      // Leading spaces encode nesting in the editor's Word-style list export.
      if (!exported || !/mso-list\s*:[^;]*\blevel\d+/i.test(element.getAttribute('style') || '')) text = text.trimStart();
      if (!text.trim()) return;
      let native = element.closest('[data-block-id],[data-node-id],[id]');
      if (native && !root!.contains(native)) native = null;
      let key: string;
      if (native && native !== root) {
        const path: number[] = [];
        for (let current = element; current !== native && current.parentElement; current = current.parentElement) path.unshift(Array.from(current.parentElement.children).indexOf(current));
        key = `native:${native.getAttribute('data-block-id') || native.getAttribute('data-node-id') || native.id}:${path.join('.')}`;
      } else {
        if (!state.ids.has(element)) state.ids.set(element, ++state.counter);
        key = `dom:${state.ids.get(element)}`;
      }
      blocks.push({ key, text });
    } else {
      for (const child of element.childNodes) {
        if (child instanceof Element) walk(child, depth + 1);
        else if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) warnings.add('正文容器含未适配的游离文字，结果可能不完整。');
      }
    }
  };
  walk(root);
  return {
    state: blocks.length ? 'ready' : 'loading', title, blocks,
    atBottom: exported || scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 3,
    scrollTop: scroller.scrollTop, scrollHeight: scroller.scrollHeight, warnings: [...warnings],
  };
}
