import { randomUUID } from 'node:crypto';
import { WecomError } from './errors.js';

export type Format = 'markdown' | 'text';
export interface DocumentData {
  title: string; url: string; format: Format; text: string;
  completeness: 'unknown' | 'partial'; warnings: string[];
}
interface Snapshot extends DocumentData { id: string; createdAt: number; }
export const SNAPSHOT_TTL_MS = 10 * 60 * 1000;
export const MAX_DOCUMENT_CHARS = 2_000_000;
export class SnapshotStore {
  private readonly items = new Map<string, Snapshot>();
  constructor(private readonly now: () => number = Date.now) {}
  private prune() {
    for (const [id, value] of this.items) if (this.now() - value.createdAt >= SNAPSHOT_TTL_MS) this.items.delete(id);
  }
  create(data: DocumentData, limit = 20000) {
    this.prune();
    // Bound retained document contents as well as individual document size.
    if (this.items.size >= 10) this.items.delete(this.items.keys().next().value!);
    const item: Snapshot = { ...data, warnings: [...data.warnings], id: randomUUID(), createdAt: this.now() };
    this.items.set(item.id, item);
    return this.chunk(item.id, 0, limit);
  }
  chunk(id: string, offset = 0, limit = 20000) {
    this.prune();
    const item = this.items.get(id);
    if (!item) throw new WecomError('SNAPSHOT_EXPIRED', '快照已过期或被回收，请重新读取文档。');
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > item.text.length || !Number.isSafeInteger(limit) || limit < 1 || limit > 100000)
      throw new WecomError('INVALID_ARGUMENT', '分页偏移或长度无效。');
    // Offsets are UTF-16 indices. Never split a surrogate pair at a page boundary.
    let end = Math.min(offset + limit, item.text.length);
    if (end < item.text.length && end > offset && /[\uD800-\uDBFF]/.test(item.text[end - 1]) && /[\uDC00-\uDFFF]/.test(item.text[end])) end--;
    if (end === offset && offset < item.text.length) end = Math.min(offset + 2, item.text.length);
    return {
      ok: true, snapshotId: item.id, title: item.title, url: item.url, format: item.format,
      text: item.text.slice(offset, end), offset, nextOffset: end < item.text.length ? end : null,
      totalCharacters: item.text.length, completeness: item.completeness, warnings: item.warnings,
      createdAt: new Date(item.createdAt).toISOString(), expiresAt: new Date(item.createdAt + SNAPSHOT_TTL_MS).toISOString(),
    };
  }
  clear() { this.items.clear(); }
}
