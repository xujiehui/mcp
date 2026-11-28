import { readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { designKey } from './client.js';
import { LanhuError } from './errors.js';
import type { Source, DesignNode } from './types.js';
import { withFileLock } from './file-lock.js';

export const componentMappingSchema = z.object({
  nodeId: z.string().min(1).max(512), componentName: z.string().min(1).max(200),
  importPath: z.string().min(1).max(512).regex(/^[^\u0000\r\n]+$/), framework: z.string().min(1).max(50).optional(),
}).strict();
export type ComponentMapping = z.infer<typeof componentMappingSchema>;
const fileSchema = z.object({ version: z.literal(1), mappings: z.array(componentMappingSchema.extend({ design: z.string().min(1).max(1024) })).max(1000) });
type MappingFile = z.infer<typeof fileSchema>;


export class ComponentMapStore {
  private queue: Promise<unknown> = Promise.resolve();
  private cached?: { mtime: number; size: number; value: MappingFile };
  constructor(private readonly path: string) {}
  private async load(): Promise<MappingFile> {
    try {
      const info = await stat(this.path);
      if (info.size > 1024 * 1024) throw new LanhuError('INVALID_COMPONENT_MAP', 'Component map exceeds 1 MiB.');
      if (this.cached?.mtime === info.mtimeMs && this.cached.size === info.size) return this.cached.value;
      const value = fileSchema.parse(JSON.parse(await readFile(this.path, 'utf8')));
      this.cached = { mtime: info.mtimeMs, size: info.size, value }; return value;
    } catch (error: any) {
      if (error.code === 'ENOENT') return { version: 1, mappings: [] };
      if (error instanceof LanhuError) throw error;
      throw new LanhuError('INVALID_COMPONENT_MAP', 'Component map is invalid; check the configured local JSON file.');
    }
  }
  async get(url: string) {
    const design = designKey(url);
    return (await this.load()).mappings.filter(mapping => mapping.design === design).map(({ design, ...mapping }) => mapping);
  }
  async set(url: string, mappings: ComponentMapping[], replace = false, signal?: AbortSignal) {
    const task = this.queue.then(() => withFileLock(`${this.path}.lock`, async () => {
      this.cached = undefined;
      const design = designKey(url), file = await this.load();
      const incoming = mappings.map(mapping => ({ ...componentMappingSchema.parse(mapping), design }));
      const keys = new Set(incoming.map(mapping => mapping.nodeId));
      const value = fileSchema.parse({ version: 1, mappings: [...file.mappings.filter(mapping => mapping.design !== design || (!replace && !keys.has(mapping.nodeId))), ...incoming] });
      if (new Set(value.mappings.map(mapping => `${mapping.design}/${mapping.nodeId}`)).size !== value.mappings.length) throw new LanhuError('INVALID_COMPONENT_MAP', 'Duplicate node IDs in mappings.');
      const temp = `${this.path}.${randomUUID()}.tmp`;
      const serialized = JSON.stringify(value, null, 2);
      if (Buffer.byteLength(serialized) > 1024 * 1024) throw new LanhuError('INVALID_COMPONENT_MAP', 'Component map exceeds 1 MiB.');
      try { await writeFile(temp, serialized, { flag: 'wx', mode: 0o600 }); await rename(temp, this.path); }
      finally { await unlink(temp).catch(() => {}); }
      this.cached = undefined;
      return { saved: incoming.length, total: value.mappings.filter(mapping => mapping.design === design).length };
    }, signal));
    this.queue = task.catch(() => {}); return task;
  }
}

export function resolveComponent(node: DesignNode, mappings: ComponentMapping[]) {
  const sourceId = node.raw.mainComponentId ?? node.raw.componentId ?? node.raw.componentKey;
  const mapping = mappings.find(m => m.nodeId === node.id) ?? mappings.find(m => m.nodeId === sourceId);
  return mapping ? { ...mapping, matchedBy: mapping.nodeId === node.id ? 'nodeId' : 'sourceComponentId' } : null;
}
export function componentSemantics(source: Source, node: DesignNode, mappings: ComponentMapping[]) {
  const raw = node.raw, sourceId = raw.mainComponentId ?? raw.componentId ?? null;
  const mapping = resolveComponent(node, mappings);
  if (!sourceId && !mapping && !/component|instance/i.test(node.type)) return null;
  return { nodeId: node.id, kind: node.type, masterId: sourceId, master: null, masterStatus: sourceId ? 'unresolved-source-reference' : 'not-referenced',
    variantProperties: raw.variantProperties ?? null, instanceProperties: raw.componentProperties ?? null, overrides: raw.overrides ?? null, mapping,
    note: 'Only explicit source metadata is returned. Missing properties are unavailable.' };
}
