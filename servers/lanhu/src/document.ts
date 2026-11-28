import type { DdsStatus, DesignNode, Source, SelectionOptions } from './types.js';
import { hash, normalize, semanticSource } from './normalize.js';
import { extractStyle } from './style.js';
import { LanhuError } from './errors.js';
import { makeCursor, readCursor } from './pagination.js';
export interface Entry { node: DesignNode; parent: Entry | null; frame: Entry; hidden: boolean; index: number; end: number; depth: number }
export class DesignDocument {
  readonly roots: Entry[]; readonly entries: Entry[] = []; readonly revision: string; readonly sourceBytes: number;
  readonly sourceType: string; readonly warnings: string[];
  private byId = new Map<string, Entry>(); private childMap = new Map<Entry, Entry[]>();
  private styles = new WeakMap<Entry, Map<string, Source>>(); private dds = new Map<string, Source>();
  ddsStatus: DdsStatus = { available: false, reason: 'DDS is optional.' };
  constructor(readonly source: Source, readonly identity: Source | null = null) {
    this.sourceBytes = Buffer.byteLength(JSON.stringify(source));
    this.revision = hash({ source, identity });
    const normalized = normalize(source); this.sourceType = normalized.sourceType; this.warnings = normalized.warnings;
    for (const node of normalized.nodes) this.byId.set(node.id, { node, parent: null, frame: null as unknown as Entry, hidden: false, index: 0, end: 0, depth: 0 });
    for (const entry of this.byId.values()) {
      entry.parent = entry.node.parentId ? this.byId.get(entry.node.parentId) ?? null : null;
      if (entry.parent) { const list = this.childMap.get(entry.parent) ?? []; list.push(entry); this.childMap.set(entry.parent, list); }
    }
    this.roots = [...this.byId.values()].filter(e => !e.parent);
    const stack = this.roots.toReversed().map(entry => ({ entry, exit: false }));
    while (stack.length) {
      const { entry, exit } = stack.pop()!;
      if (exit) { entry.end = this.entries.length; continue; }
      entry.index = this.entries.length; entry.depth = entry.parent ? entry.parent.depth + 1 : 0;
      entry.frame = entry.parent?.frame ?? entry; entry.hidden = (entry.parent?.hidden ?? false) || !entry.node.visible;
      this.entries.push(entry); stack.push({ entry, exit: true });
      for (const child of this.children(entry).toReversed()) stack.push({ entry: child, exit: false });
    }
  }
  capabilities() {
    return { originalSource: true, sourceType: this.sourceType, nativeVariables: !!this.source.variables, nativeComponents: this.entries.some(e => !!(e.node.raw.componentId ?? e.node.raw.mainComponentId)),
      nativeAutoLayout: this.entries.some(e => ['HORIZONTAL', 'VERTICAL', 'horizontal', 'vertical'].includes(e.node.raw.layoutMode ?? e.node.raw.autoLayout?.direction)),
      dds: this.ddsStatus, missing: ['Native themes, aliases and overrides are returned only when explicitly present; unknown formats remain raw.', 'Arbitrary node rendering and image format conversion are unavailable.'] };
  }
  setDds(schema: Source) {
    const stack = [schema]; let count = 0;
    const candidates = new Map<string, Source[]>();
    while (stack.length) {
      const n = stack.pop()!;
      if (++count > 200_000) throw new LanhuError('SIZE_LIMIT', 'DDS contains too many nodes.');
      const id = n.id ?? n.props?.id ?? n.data?.id;
      if (typeof id === 'string') { const found = candidates.get(id) ?? []; found.push(n); candidates.set(id, found); }
      if (Array.isArray(n.children)) stack.push(...n.children);
    }
    for (const [id, values] of candidates) if (values.length === 1 && this.byId.has(id)) this.dds.set(id, { source: 'dds-derived-layout', confidence: 'advisory', style: values[0].props?.style ?? values[0].style ?? null });
  }
  select(id: string) { const entry = this.byId.get(id); if (!entry) throw new LanhuError('NODE_NOT_FOUND', 'Use an exact node ID from metadata or search.'); return entry; }
  children(entry: Entry) { return this.childMap.get(entry) ?? []; }
  frames() { return this.roots.map(e => ({ id: e.node.id, name: e.node.name, type: e.node.type, width: e.node.frame?.width ?? null, height: e.node.frame?.height ?? null, childCount: this.children(e).length, identityStability: e.node.identityStability })); }
  layout(entry: Entry) { return { ...(entry.node.frame ?? {}), coordinateSpace: 'source', identityStability: entry.node.identityStability, sourcePointer: entry.node.sourcePointer }; }
  style(entry: Entry, options: SelectionOptions = {}): Source {
    const key = `${options.cssUnit ?? 'px'}:${options.cssLayout ?? 'absolute'}`;
    const cached = this.styles.get(entry)?.get(key); if (cached) return cached;
    const value = extractStyle(entry, options);
    value.layoutHints = this.dds.get(entry.node.id) ?? { available: false, source: 'none' };
    const map = this.styles.get(entry) ?? new Map(); map.set(key, value); this.styles.set(entry, map); return value;
  }
  projectStyle(entry: Entry, options: SelectionOptions = {}) {
    const style = this.style(entry, options);
    const keys = options.fields ?? (options.format === 'compact' ? ['css', 'units', 'warnings'] : Object.keys(style));
    const projected = Object.fromEntries(keys.filter(k => k in style).map(k => [k, style[k]]));
    let textTruncated = false;
    const visit = (v: any, key = '', depth = 0, path = ''): any => {
      if (depth > 20) { textTruncated = true; return { omitted: true }; }
      if (typeof v === 'string' && (['text', 'characters', 'textContent'].includes(key) || /\/text\/(value|content)$/.test(path) || /\/font\/content$/.test(path)) && v.length > (options.maxTextLength ?? 2048)) { textTruncated = true; return v.slice(0, options.maxTextLength ?? 2048); }
      if (Array.isArray(v)) return v.map(item => visit(item, key, depth + 1, path));
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, item]) => [k, visit(item, k, depth + 1, `${path}/${k}`)]));
      return v;
    };
    const result = visit(projected); if (textTruncated) result.textTruncated = true; return result;
  }
  tree(options: SelectionOptions = {}, withStyle = true) {
    const maxDepth = options.maxDepth ?? 4, maxNodes = options.maxNodes ?? 500;
    const roots = options.nodeId ? [this.select(options.nodeId)] : this.roots;
    const scope = { tool: 'tree', nodeId: options.nodeId ?? null, maxDepth, includeHidden: options.includeHidden ?? false };
    const offset = readCursor(options.cursor, this.revision, scope);
    const candidates = roots.flatMap(root => this.entries.slice(root.index, root.end).filter(entry => (options.includeHidden || !entry.hidden) && entry.depth - root.depth <= maxDepth));
    if (offset > candidates.length) throw new LanhuError('INVALID_CURSOR', 'Cursor offset is outside this result.');
    const selected = candidates.slice(offset, offset + maxNodes);
    const selectedSet = new Set(selected);
    const tree: Array<Record<string, any>> = [], outputs = new Map<Entry, Record<string, any>>();
    const continuation = new Set<string>();
    const omitted = new Set<string>();
    for (const entry of selected) {
      const layout = this.layout(entry);
      const item: Record<string, any> = { id: entry.node.id, name: String(entry.node.name ?? ''), type: String(entry.node.type ?? ''), parentId: entry.parent ? entry.parent.node.id : null, ...layout };
      if (withStyle) item.style = this.projectStyle(entry, options);
      const text = entry.node.text;
      if (typeof text === 'string') { item.text = text.slice(0, options.maxTextLength ?? 2048); if (text.length > item.text.length) item.textTruncated = true; }
      const children = this.children(entry).filter(e => options.includeHidden || !e.hidden).map(e => e.node);
      if (children.length) item.childCount = children.length;
      outputs.set(entry, item);
      const parent = entry.parent && outputs.get(entry.parent);
      if (parent) (parent.children ??= []).push(item); else tree.push(item);
      for (const child of children) if (!selectedSet.has(this.select(child.id))) { omitted.add(child.id); if (continuation.size < 50) continuation.add(child.id); }
    }
    const nextOffset = offset + selected.length;
    if (nextOffset < candidates.length) { omitted.add(candidates[nextOffset].node.id); if (continuation.size < 50) continuation.add(candidates[nextOffset].node.id); }
    return { tree, selected, nodeCount: selected.length, truncated: omitted.size > 0, continuationNodeIds: [...continuation], continuationCount: omitted.size,
      capabilities: this.capabilities(), sourceType: this.sourceType, warnings: this.warnings.slice(0, 50), nextCursor: nextOffset < candidates.length ? makeCursor(this.revision, scope, nextOffset) : null, revision: this.revision, maxDepth, maxNodes };
  }

  search(options: { nodeId?: string; parentId?: string; query?: string; types?: string[]; includeHidden?: boolean; cursor?: string; limit?: number }) {
    const root = options.nodeId ? this.select(options.nodeId) : null;
    const scope = { tool: 'search', nodeId: options.nodeId ?? null, parentId: options.parentId ?? null, query: options.query ?? '', types: options.types ?? [], includeHidden: options.includeHidden ?? false };
    const offset = readCursor(options.cursor, this.revision, scope), query = (options.query ?? '').toLocaleLowerCase();
    const types = new Set(options.types?.map(type => type.toLocaleLowerCase()));
    const matches = (root ? this.entries.slice(root.index, root.end) : this.entries).filter(entry => {
      if ((!options.includeHidden && entry.hidden) || (options.parentId && entry.parent?.node.id !== options.parentId)) return false;
      if (types.size && !types.has(String(entry.node.type ?? '').toLocaleLowerCase())) return false;
      return !query || [entry.node.name, entry.node.text].some(text => typeof text === 'string' && text.toLocaleLowerCase().includes(query));
    });
    if (offset > matches.length) throw new LanhuError('INVALID_CURSOR', 'Cursor offset is outside this result.');
    const page = matches.slice(offset, offset + (options.limit ?? 100)), nextOffset = offset + page.length;
    return { nodes: page.map(entry => ({ id: entry.node.id, name: String(entry.node.name ?? ''), type: String(entry.node.type ?? ''), parentId: entry.parent ? entry.parent.node.id : null,
      ...this.layout(entry), text: String(entry.node.text ?? '').slice(0, 200) })), total: matches.length, revision: this.revision,
      nextCursor: nextOffset < matches.length ? makeCursor(this.revision, scope, nextOffset) : null };
  }

  tokens(entries: Entry[], options: SelectionOptions = {}) {
    const colors = new Set<string>(), gradients = new Set<string>(), fonts = new Set<string>(), fontSizes = new Set<number>(), radii = new Set<number>(), shadows = new Set<string>();
    for (const entry of entries) {
      const s = this.style(entry, options);
      for (const c of [...s.fills, ...s.borders.map((b: Source) => b.color), s.typography?.color]) if (typeof c === 'string') (c.includes('gradient(') ? gradients : colors).add(c);
      if (s.typography?.fontFamily) fonts.add(s.typography.fontFamily);
      if (typeof s.typography?.fontSize === 'number') fontSizes.add(s.typography.fontSize);
      for (const radius of Array.isArray(s.borderRadius) ? s.borderRadius : [s.borderRadius]) if (typeof radius === 'number') radii.add(radius);
      for (const effect of s.effects) if (effect.css) shadows.add(effect.css);
    }
    const referenced = new Set(entries.flatMap(e => [e.node.raw.sharedStyleId, e.node.raw.textStyleId, e.node.raw.fillStyleId]).filter(v => typeof v === 'string'));
    const definitions = Array.isArray(this.source.styles) ? this.source.styles.filter((v: Source) => referenced.has(v.id)) : this.source.styles && typeof this.source.styles === 'object' ? Object.fromEntries(Object.entries(this.source.styles).filter(([id]) => referenced.has(id))) : null;
    return { source: 'extracted-from-returned-nodes', coverage: { nodeCount: entries.length, scope: 'returned-nodes-only' }, colors: [...colors], gradients: [...gradients], fonts: [...fonts], fontSizes: [...fontSizes], radii: [...radii], shadows: [...shadows], sharedStyles: { definitions, scope: 'explicit-style-ids-referenced-by-returned-nodes' } };
  }
  assetRefs(entries: Entry[]) {
    return entries.filter(e => e.node.assets.length).map(e => ({ nodeId: e.node.id, name: e.node.name,
      types: [...new Set(e.node.assets.map(a => a.type))], variants: e.node.assets.map(a => ({ type: a.type, format: a.format, sourceField: a.sourceField, fillIndex: a.fillIndex ?? null, referenceId: `${e.node.id}:${a.sourceField}` })) }));
  }
}
export const getDocument = (source: Source, identity: Source | null = null) => new DesignDocument(source, identity);
