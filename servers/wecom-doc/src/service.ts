import type { DocumentReader } from './browser.js';
import { SnapshotStore, type Format } from './snapshots.js';
import { checkCancelled } from './errors.js';

export class WecomService {
  constructor(readonly reader: DocumentReader, readonly snapshots = new SnapshotStore()) {}
  status() { return this.reader.status(); }
  async read(url: string, format: Format, limit: number, signal?: AbortSignal) {
    const data = await this.reader.read(url, format, signal);
    checkCancelled(signal);
    return this.snapshots.create(data, limit);
  }
  chunk(id: string, offset: number, limit: number) { return this.snapshots.chunk(id, offset, limit); }
  async close() { this.snapshots.clear(); await this.reader.close(); }
}
