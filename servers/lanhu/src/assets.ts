import { AssetRepository, type StoredAsset } from './storage.js';
import { designKey, type LanhuClient } from './client.js';
import { LanhuError } from './errors.js';
import type { RequestOptions } from './types.js';
export type AssetType = 'slice' | 'snapshot' | 'image' | 'file';
export interface AssetRequest { nodeId?: string; type?: AssetType; format?: string; fillIndex?: number }
interface RemoteAsset { url: string; type: AssetType; nodeId: string; name: string; versionId: string; fillIndex?: number; referenceId?: string; variant?: string; expectedFormat?: string }
const fileFormats: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', pdf: 'application/pdf' };
const canonicalFormat = (value?: string) => value && Object.hasOwn(fileFormats, value.toLowerCase()) ? (value.toLowerCase() === 'jpg' ? 'jpeg' : value.toLowerCase()) : undefined;
function urlFormat(value: string) {
  try { return canonicalFormat(/\.(png|jpe?g|webp|gif|svg|pdf)$/i.exec(new URL(value).pathname)?.[1]); }
  catch { return undefined; }
}
export type { StoredAsset } from './storage.js';
export function imageMime(buffer: Buffer): string | undefined {
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) return 'image/jpeg';
  if (/^GIF8[79]a$/.test(buffer.subarray(0, 6).toString('ascii'))) return 'image/gif';
  if (buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return undefined;
}

export class AssetStore {
  private readonly repository: AssetRepository;
  constructor(private readonly client: LanhuClient) { this.repository = new AssetRepository(client.config); }
  prune(signal?: AbortSignal) { return this.repository.prune(signal); }
  read(id: string, signal?: AbortSignal) { return this.repository.read(id, signal); }
  private async resolve(url: string, request: AssetRequest, options: RequestOptions): Promise<RemoteAsset> {
    const data = await this.client.getDesign(url, options), versionId = data.version.id;
    const expectedFormat = canonicalFormat(request.format);
    if (request.fillIndex !== undefined && (!request.nodeId || request.type && request.type !== 'image')) throw new LanhuError('INVALID_ASSET', 'fillIndex requires an image node.');
    if (!request.nodeId) {
      if (request.type && !['file', 'snapshot'].includes(request.type) || request.format && request.format !== 'base' && !expectedFormat || request.fillIndex !== undefined) throw new LanhuError('ASSET_UNAVAILABLE', 'Select a node for image or slice variants.');
      const remote = data.node.preview?.normal;
      if (!remote) throw new LanhuError('ASSET_UNAVAILABLE', 'Selected version has no preview.');
      if (expectedFormat && urlFormat(remote) && urlFormat(remote) !== expectedFormat) throw new LanhuError('ASSET_UNAVAILABLE', 'Selected preview does not have the requested existing file format.');
      return { url: remote, type: request.type ?? 'file', nodeId: data.ids.imageId!, name: String(data.node.name ?? 'design'), versionId, expectedFormat };
    }
    const n = data.document.select(request.nodeId).node;
    if (request.type === 'file') throw new LanhuError('INVALID_ASSET', 'file does not accept nodeId.');
    const type = request.type ?? (request.fillIndex !== undefined ? 'image' : n.assets.some(a => a.type === 'slice') ? 'slice' : n.assets.some(a => a.type === 'snapshot') ? 'snapshot' : 'image');
    let candidates = n.assets.filter(a => a.type === type && (request.fillIndex === undefined || a.fillIndex === request.fillIndex));
    if (expectedFormat) {
      const known = candidates.filter(asset => (canonicalFormat(asset.format) ?? urlFormat(asset.url)) === expectedFormat);
      candidates = known.length ? known : candidates.filter(asset => !canonicalFormat(asset.format) && !urlFormat(asset.url));
    } else if (request.format) candidates = candidates.filter(a => a.format === request.format);
    const asset = candidates[0];
    if (!asset) throw new LanhuError('ASSET_UNAVAILABLE', 'Requested existing asset or variant is unavailable.', { variants: n.assets.map(a => ({ type: a.type, format: a.format, fillIndex: a.fillIndex })) });
    return { url: asset.url, name: n.name, nodeId: n.id, type, versionId, fillIndex: asset.fillIndex, referenceId: `${n.id}:${asset.sourceField}`, variant: asset.format, expectedFormat };
  }
  async download(url: string, request: AssetRequest, options: RequestOptions = {}): Promise<StoredAsset & { versionId: string; fillIndex?: number; referenceId?: string }> {
    let remote = await this.resolve(url, request, options);
    let binary;
    try { binary = await this.client.fetchBinary(remote.url, this.client.config.maxAssetBytes, options); }
    catch (error) {
      if (!(error instanceof LanhuError) || !['FORBIDDEN', 'AUTH_EXPIRED'].includes(error.code)) throw error;
      const expected = remote.versionId;
      remote = await this.resolve(url, request, { ...options, forceRefresh: true });
      if (remote.versionId !== expected) throw new LanhuError('STALE_VERSION', 'Design changed during asset refresh. Retry using the desired versionId.');
      binary = await this.client.fetchBinary(remote.url, this.client.config.maxAssetBytes, options);
    }
    const { buffer, contentType } = binary;
    if (contentType === 'text/html') throw new LanhuError('INVALID_ASSET', 'Asset endpoint returned HTML.');
    const sniffed = imageMime(buffer), text = buffer.subarray(0, 1024).toString('utf8').trim();
    const mimeType = sniffed ?? (/<svg[\s>]/i.test(text) ? 'image/svg+xml' : buffer.subarray(0, 5).toString() === '%PDF-' ? 'application/pdf' : 'application/octet-stream');
    if (remote.expectedFormat && fileFormats[remote.expectedFormat] !== mimeType) throw new LanhuError('ASSET_UNAVAILABLE', 'Downloaded bytes do not match the requested existing file format; conversion is unavailable.', { requestedFormat: remote.expectedFormat, actualMimeType: mimeType });
    const ext: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/svg+xml': '.svg', 'application/pdf': '.pdf' };
    const saved = await this.repository.save(buffer, mimeType, ext[mimeType] ?? '.bin', { name: remote.name, nodeId: remote.nodeId, type: remote.type,
      key: JSON.stringify({ design: designKey(url), versionId: remote.versionId, nodeId: remote.nodeId, type: remote.type, format: remote.variant ?? null, fillIndex: remote.fillIndex ?? null }) }, options.signal);
    return { ...saved, versionId: remote.versionId, fillIndex: remote.fillIndex, referenceId: remote.referenceId };
  }
  async screenshot(url: string, nodeId?: string, options: RequestOptions = {}, refresh = true): Promise<{ metadata: Record<string, unknown>; image?: { type: 'image'; mimeType: string; data: string } }> {
    const data = await this.client.getDesign(url, options), version = data.version;
    if (nodeId) {
      const entry = data.document.select(nodeId);
      if (!entry.node.assets.some(a => a.type === 'snapshot')) {
        let parent = entry.parent;
        while (parent && !parent.node.assets.some(a => a.type === 'snapshot')) parent = parent.parent;
        return { metadata: { available: false, version, requestedNodeId: nodeId, reason: 'No snapshot for this node.', availableAncestor: parent ? { nodeId: parent.node.id, name: parent.node.name } : null, filePreviewAvailable: !!data.node.preview?.normal } };
      }
    } else if (!data.node.preview?.normal) return { metadata: { available: false, version, reason: 'Selected version has no preview.' } };
    const remote = await this.resolve(url, { nodeId, type: 'snapshot' }, { ...options, forceRefresh: false });
    let buffer: Buffer;
    try { ({ buffer } = await this.client.fetchBinary(remote.url, this.client.config.maxImageBytes, options)); }
    catch (error) {
      if (refresh && error instanceof LanhuError && ['FORBIDDEN', 'AUTH_EXPIRED'].includes(error.code)) {
        const latest = await this.client.getDesign(url, { ...options, forceRefresh: true });
        if (latest.version.id !== version.id) throw new LanhuError('STALE_VERSION', 'Version changed while refreshing preview.');
        return this.screenshot(url, nodeId, { ...options, forceRefresh: false }, false);
      }
      throw error;
    }
    const mimeType = imageMime(buffer);
    if (!mimeType) throw new LanhuError('UNSUPPORTED_IMAGE', 'Preview is not a supported raster image.');
    return { metadata: { available: true, version, requestedNodeId: nodeId ?? null, sourceNodeId: remote.nodeId, sourceType: nodeId ? 'node-snapshot' : 'file-preview', bytes: buffer.length }, image: { type: 'image', mimeType, data: buffer.toString('base64') } };
  }
}
