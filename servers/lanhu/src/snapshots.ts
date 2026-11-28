import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { designKey as referenceKey, type DesignData } from './client.js';
import { getDocument, type DesignDocument, type Entry } from './document.js';
import { LanhuError, redact } from './errors.js';
import { withFileLock } from './file-lock.js';
import type { Config } from './config.js';
import type { Source } from './types.js';
import { semanticSource } from './normalize.js';

interface Snapshot { id: string; design: string; revision: string; createdAt: number; label: string; bytes: number; nodes: number }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
function designKey(url: string) { return digest(referenceKey(url)); }
const stable = (v: any): string => JSON.stringify(v, (_key, value) => value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);

export class SnapshotStore {
  constructor(private readonly config: Config) {}
  private path(id: string, extension: string) {
    if (!uuid.test(id)) throw new LanhuError('SNAPSHOT_NOT_FOUND', 'Invalid snapshot ID.');
    return join(this.config.snapshotDir, `${id}.${extension}`);
  }
  private lock<T>(operation: () => Promise<T>, signal?: AbortSignal) { return withFileLock(join(this.config.snapshotDir, '.lock'), operation, signal); }
  private async bytes(path: string, limit: number) {
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try { const stat = await handle.stat(); if (!stat.isFile() || stat.size > limit) throw new LanhuError('SIZE_LIMIT', 'Snapshot exceeds storage limit.'); return await handle.readFile(); }
    finally { await handle.close(); }
  }
  private async records() {
    const records: Snapshot[] = [];
    for (const file of await readdir(this.config.snapshotDir)) {
      if (!/^[0-9a-f-]{36}\.json$/.test(file)) continue;
      const id = file.slice(0, -5);
      if (!uuid.test(id)) continue;
      try {
        const data = JSON.parse((await this.bytes(this.path(id, 'json'), 8192)).toString());
        if (data.id !== id || !/^[0-9a-f]{64}$/.test(data.design) || !/^[0-9a-f]{64}$/.test(data.revision) || !Number.isSafeInteger(data.createdAt) || !Number.isSafeInteger(data.bytes) || data.bytes < 0 || typeof data.label !== 'string') continue;
        if (data.createdAt + this.config.snapshotTtlMs <= Date.now()) { await this.remove(data); continue; }
        records.push(data);
      } catch (e: any) { if (e.code !== 'ENOENT' && !(e instanceof SyntaxError) && !(e instanceof LanhuError)) throw e; }
    }
    const retained = new Set(records.map(record => record.id));
    for (const file of await readdir(this.config.snapshotDir)) if (/^[0-9a-f-]{36}\.gz$/.test(file) && !retained.has(file.slice(0, -3))) await unlink(join(this.config.snapshotDir, file)).catch(() => {});
    return records.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  }
  private async remove(record: Snapshot) { await unlink(this.path(record.id, 'json')).catch(() => {}); await unlink(this.path(record.id, 'gz')).catch(() => {}); }
  async list(url: string, signal?: AbortSignal) { return this.lock(async () => (await this.records()).filter(record => record.design === designKey(url)).map(({ design, ...record }) => record), signal); }
  async save(data: DesignData, label = '', signal?: AbortSignal) {
    const source = semanticSource(redact(data.source, [this.config.cookie, this.config.ddsCookie], false));
    const serialized = JSON.stringify({ source, identity: data.document.identity });
    if (Buffer.byteLength(serialized) > this.config.maxSourceBytes) throw new LanhuError('SIZE_LIMIT', 'Snapshot source exceeds Source limit.');
    const buffer = gzipSync(serialized);
    if (buffer.length > this.config.snapshotMaxBytes) throw new LanhuError('SNAPSHOT_QUOTA', 'Snapshot exceeds storage quota.');
    return this.lock(async () => {
      const records = await this.records(), design = designKey(data.ids.cleanUrl);
      const existing = records.find(record => record.design === design && record.revision === data.revision);
      if (existing) { const { design, ...result } = existing; return { ...result, reused: true }; }
      let total = records.reduce((sum, record) => sum + record.bytes, 0);
      while (records.length >= this.config.snapshotMaxEntries || total + buffer.length > this.config.snapshotMaxBytes) {
        const oldest = records.pop(); if (!oldest) throw new LanhuError('SNAPSHOT_QUOTA', 'Snapshot quota exhausted.');
        await this.remove(oldest); total -= oldest.bytes;
      }
      const id = randomUUID(), record: Snapshot = { id, design, revision: data.revision, createdAt: Date.now(), label: label.slice(0, 200), bytes: buffer.length, nodes: data.document.entries.length };
      const temporary = this.path(id, 'tmp');
      try {
        await writeFile(temporary, buffer, { mode: 0o600, flag: 'wx' }); await rename(temporary, this.path(id, 'gz'));
        await writeFile(temporary, JSON.stringify(record), { mode: 0o600, flag: 'wx' }); await rename(temporary, this.path(id, 'json'));
      } finally { await unlink(temporary).catch(() => {}); }
      const { design: _design, ...result } = record; return { ...result, reused: false };
    }, signal);
  }
  async load(url: string, id: string, signal?: AbortSignal) {
    return this.lock(async () => {
      const record = (await this.records()).find(record => record.id === id && record.design === designKey(url));
      if (!record) throw new LanhuError('SNAPSHOT_NOT_FOUND', 'Snapshot is unavailable for this design (missing, expired or evicted).');
      try {
        const buffer = await this.bytes(this.path(id, 'gz'), this.config.snapshotMaxBytes);
        if (buffer.length !== record.bytes) throw new Error('Snapshot size mismatch');
        const source: Source = JSON.parse(gunzipSync(buffer, { maxOutputLength: this.config.maxSourceBytes }).toString());
        const document = getDocument(source.source, source.identity);
        if (document.revision !== record.revision) throw new Error('Snapshot revision mismatch');
        return { record, document };
      } catch { throw new LanhuError('INVALID_SNAPSHOT', 'Saved snapshot is corrupt or exceeds limits.'); }
    }, signal);
  }
}

function nodeRecords(doc: DesignDocument) {
  const records = new Map<string, { entry: Entry; name: string; parentId: string | null; order: number; geometry: string; style: string; assets: string; text: string; component: string }>();
  const orders = new Map<Entry | null, number>();
  for (const entry of doc.entries) {
    const n = entry.node, id = String(n.id ?? n.nodeId ?? '');
    if (!id || records.has(id)) throw new LanhuError('AMBIGUOUS_NODE', 'Version diff requires unique non-empty node IDs.');
    const { layout, geometry, sourceConstraints, nativeLayout, layoutHints, responsiveCss, geometryCss, css, rawStyle, ...style } = doc.style(entry);
    const { textRuns, richTextSegments, ...plainStyle } = style;
    const cleanTextStyle = (t: any) => t ? { ...t, text: undefined, source: undefined } : t;
    const styleHashValue = { ...plainStyle, typography: cleanTextStyle(style.typography), textRuns: textRuns?.map((run: any) => ({ css: run.css, typography: cleanTextStyle(run.typography), range: run.range })) };
    const order = orders.get(entry.parent) ?? 0; orders.set(entry.parent, order + 1);
    records.set(id, { entry, name: n.name, parentId: entry.parent ? String(entry.parent.node.id ?? entry.parent.node.nodeId) : null,
      order,
      geometry: stable({ frame: n.frame, transform: n.raw.transform, relativeTransform: n.raw.relativeTransform, rotation: n.raw.rotation, constraints: n.raw.constraints, autoLayout: n.raw.autoLayout }),
      style: digest(stable(semanticSource(styleHashValue))), assets: digest(stable(semanticSource(n.assets))),
      text: stable(n.text),
      component: stable({ componentId: n.raw.componentId, overrides: n.raw.overrides, componentProperties: n.raw.componentProperties }) });
  }
  return records;
}
export function designDiff(before: DesignDocument, after: DesignDocument, nodeId?: string, includeHidden = false) {
  const old = nodeRecords(before), current = nodeRecords(after);
  let scopeFound = false;
  const scope = (doc: DesignDocument, records: ReturnType<typeof nodeRecords>) => {
    let root: Entry | undefined;
    if (nodeId) { try { root = doc.select(nodeId); scopeFound = true; } catch (error) { if (!(error instanceof LanhuError) || error.code !== 'NODE_NOT_FOUND') throw error; } }
    return new Set([...records].filter(([, r]) => (includeHidden || !r.entry.hidden) && (!nodeId || root && r.entry.index >= root.index && r.entry.index < root.end)).map(([id]) => id));
  };
  const oldScope = scope(before, old), currentScope = scope(after, current), changes: Array<Record<string, any>> = [];
  if (nodeId && !scopeFound) throw new LanhuError('NODE_NOT_FOUND', 'Selected node is absent from both design versions.');
  for (const id of new Set([...oldScope, ...currentScope])) {
    const a = old.get(id), b = current.get(id), was = oldScope.has(id), is = currentScope.has(id);
    if (!was && !is) continue;
    if (a && b && before.revision !== after.revision && (a.entry.node.identityStability !== 'source-id' || b.entry.node.identityStability !== 'source-id')) {
      changes.push({ nodeId: id, kind: 'deleted', parentId: a.parentId, identityStability: 'revision-only' }, { nodeId: id, kind: 'added', parentId: b.parentId, identityStability: 'revision-only' }); continue;
    }
    if (!a || !b) { changes.push({ nodeId: id, kind: a ? 'deleted' : 'added', parentId: (b ?? a)!.parentId }); continue; }
    const changed = {
      nameChanged: a.name !== b.name, moved: a.parentId !== b.parentId || a.order !== b.order || a.geometry !== b.geometry,
      styleChanged: a.style !== b.style, assetsChanged: a.assets !== b.assets, textChanged: a.text !== b.text,
      componentChanged: a.component !== b.component, visibilityChanged: a.entry.hidden !== b.entry.hidden, scopeChanged: was !== is,
    };
    if (Object.values(changed).some(Boolean)) changes.push({ nodeId: id, kind: 'modified', ...changed, parentId: b.parentId, previousParentId: a.parentId });
  }
  return { changes, variablesChanged: stable(before.source.variables ?? {}) !== stable(after.source.variables ?? {}), current };
}
