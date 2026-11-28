import { setTimeout as delay } from 'node:timers/promises';
import type { Config } from './config.js';
import type { DdsStatus, RequestOptions, Source } from './types.js';
import { DesignDocument } from './document.js';
import { LanhuError } from './errors.js';
import { Diagnostics, errorAdvice, type Stage } from './diagnostics.js';
import { hash } from './normalize.js';
import { makeCursor, readCursor } from './pagination.js';
import { authorizationFromCookie } from './auth.js';

export interface LanhuReference { teamId: string | null; projectId: string; imageId: string | null; versionId: string | null; cleanUrl: string }
export function parseLanhuUrl(value: string): LanhuReference {
  let url: URL;
  try { url = new URL(value); } catch { throw new LanhuError('INVALID_URL', 'Expected a complete Lanhu HTTPS URL.'); }
  if (url.protocol !== 'https:' || !['lanhuapp.com', 'www.lanhuapp.com'].includes(url.hostname) || url.username || url.password || url.port || !url.pathname.startsWith('/web/'))
    throw new LanhuError('INVALID_URL', 'Expected https://lanhuapp.com/web/ with a project or design route.');
  const route = url.hash.slice(1).split('?')[0];
  if (!/^\/item\/project(?:\/[\w-]+)*$/.test(route)) throw new LanhuError('INVALID_URL', 'Share links and non-design routes are unsupported.');
  const fragment = new URLSearchParams(url.hash.includes('?') ? url.hash.slice(url.hash.indexOf('?') + 1) : '');
  const get = (...keys: string[]) => {
    const values = keys.flatMap(key => [...url.searchParams.getAll(key), ...fragment.getAll(key)]).filter(Boolean);
    if (new Set(values).size > 1) throw new LanhuError('INVALID_URL', 'Conflicting URL identifiers.');
    const id = values[0] ?? null;
    if (id && !/^[\w:;-]{1,512}$/.test(id)) throw new LanhuError('INVALID_URL', 'Invalid identifier.');
    return id;
  };
  const projectId = get('pid', 'project_id');
  if (!projectId) throw new LanhuError('INVALID_URL', 'URL requires pid or project_id.');
  const ids = { teamId: get('tid', 'team_id'), projectId, imageId: get('image_id', 'docId'), versionId: get('versionId') };
  return { ...ids, cleanUrl: designUrl(ids) };
}
export function designUrl(ids: Omit<LanhuReference, 'cleanUrl'>): string {
  const query = new URLSearchParams({ pid: ids.projectId });
  if (ids.teamId) query.set('tid', ids.teamId);
  if (ids.imageId) query.set('image_id', ids.imageId);
  if (ids.versionId) query.set('versionId', ids.versionId);
  return `https://lanhuapp.com/web/#/item/project/${ids.imageId ? 'detailDetach' : 'product'}?${query}`;
}
export function designKey(value: string) { const r = parseLanhuUrl(value); return JSON.stringify([r.teamId, r.projectId, r.imageId]); }
export interface DesignData {
  ids: LanhuReference; node: Source; source: Source; document: DesignDocument; revision: string;
  version: { id: string; updatedAt: unknown; contentHash: string }; dds: DdsStatus;
}
export class LanhuClient {
  private cache = new Map<string, { expires: number; data: DesignData; bytes: number }>();
  private pending = new Map<string, { task: Promise<DesignData>; controller: AbortController; waiters: number }>();
  private generation = 0;
  constructor(public readonly config: Config, private readonly fetcher: typeof fetch = fetch, public readonly diagnostics = new Diagnostics()) {}
  clearCache() { this.generation++; this.cache.clear(); this.pending.clear(); }
  cacheStats() { return { entries: this.cache.size, estimatedBytes: [...this.cache.values()].reduce((n, v) => n + v.bytes, 0) }; }

  private async request(url: string, init: RequestInit, limit: number, options: RequestOptions = {}) {
    const timeout = AbortSignal.timeout(this.config.timeoutMs);
    const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
    for (let attempt = 0; ; attempt++) {
      try {
        signal.throwIfAborted();
        const response = await this.fetcher(url, { ...init, signal, redirect: 'error' });
        if (!response.ok) {
          await response.body?.cancel();
          const code = response.status === 401 ? 'AUTH_EXPIRED' : response.status === 403 ? 'FORBIDDEN' : response.status === 404 ? 'NOT_FOUND' : response.status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_ERROR';
          const error = new LanhuError(code, `Lanhu returned HTTP ${response.status}.`, { httpStatus: response.status });
          if ((response.status === 429 || response.status >= 500) && attempt < this.config.maxRetries) {
            const raw = response.headers.get('retry-after');
            const retryAfter = raw == null ? null : /^\d+(\.\d+)?$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - Date.now();
            const wait = retryAfter != null && Number.isFinite(retryAfter) ? Math.max(0, retryAfter) : this.config.retryBaseMs * 2 ** attempt;
            if (wait > this.config.timeoutMs) throw error;
            await delay(wait, undefined, { signal }); continue;
          }
          throw error;
        }
        return { buffer: await readLimited(response, limit, signal), contentType: (response.headers.get('content-type') || '').split(';')[0], httpStatus: response.status };
      } catch (error) {
        if (options.signal?.aborted) throw new LanhuError('CANCELLED', 'Lanhu request was cancelled.');
        if (signal.aborted) throw new LanhuError('TIMEOUT', 'Lanhu request deadline exceeded.');
        if (error instanceof LanhuError) throw error;
        if (attempt < this.config.maxRetries) { await delay(this.config.retryBaseMs * 2 ** attempt, undefined, { signal }).catch(() => {}); continue; }
        throw new LanhuError('NETWORK_ERROR', 'Lanhu request failed.');
      }
    }
  }


  async api(path: string, params: Record<string, string | number>, options: RequestOptions = {}, dds = false): Promise<any> {
    return this.diagnostics.phase(dds ? 'dds-api' : 'lanhu-api', async () => {
      if (dds && !this.config.ddsEnabled) throw new LanhuError('DDS_DISABLED', 'DDS is disabled by LANHU_DDS_ENABLED.');
      const cookie = dds ? this.config.ddsCookie || this.config.cookie : this.config.cookie;
      if (!cookie) throw new LanhuError('AUTH_REQUIRED', dds ? 'Configure LANHU_COOKIE locally (or LANHU_DDS_COOKIE to override DDS authentication).' : 'Configure LANHU_COOKIE locally.');
      const origin = dds ? 'https://dds.lanhuapp.com' : 'https://lanhuapp.com';
      const allowed = dds ? ['/api/dds/image/store_schema_revise'] : ['/api/project/images', '/api/project/project_sectors', '/api/project/image'];
      if (!allowed.includes(path)) throw new LanhuError('INVALID_URL', 'Unsupported API route.');
      const url = new URL(path, origin);
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
      const authorization = authorizationFromCookie(cookie);
      const { buffer, httpStatus } = await this.request(url.toString(), { headers: { Cookie: cookie, Accept: 'application/json', Referer: dds ? `${origin}/` : `${origin}/web/`, 'request-from': 'web', 'real-path': path === '/api/project/image' ? '/item/project/detailDetach' : '/item/project/product', ...(authorization ? { Authorization: authorization } : {}) } }, this.config.maxSourceBytes, options);
      const result = parseJson(buffer);
      if (String(result.code) !== '00000') {
        const code = String(result.code);
        const details = { upstreamCode: /^[\w-]{1,32}$/.test(code) ? code : 'unknown', httpStatus };
        if (dds && code === '10011') throw new LanhuError('DDS_VERSION_UNAVAILABLE', 'Lanhu DDS has no data for the requested design version.', details);
        throw new LanhuError(['401', '10001', '10002'].includes(code) ? 'AUTH_EXPIRED' : code === '403' ? 'FORBIDDEN' : code === '10009' ? 'NOT_FOUND' : 'UPSTREAM_ERROR', 'Lanhu reported a business error.', details);
      }
      const payload = result.result ?? result.data;
      if (!payload || typeof payload !== 'object') throw new LanhuError('INVALID_RESPONSE', 'API response contains no data.');
      return payload;
    });
  }
  async fetchBinary(value: string, limit = this.config.maxAssetBytes, options: RequestOptions = {}, stage: Stage = 'asset-download') {
    return this.diagnostics.phase(stage, async () => {
      let url: URL;
      try { url = new URL(value); } catch { throw new LanhuError('INVALID_ASSET', 'Invalid resource URL.'); }
      const allowed = url.hostname === 'lanhuapp.com' || url.hostname.endsWith('.lanhuapp.com') || ['lanhu.oss-cn-beijing.aliyuncs.com', 'lanhu-dds-backend.oss-cn-beijing.aliyuncs.com'].includes(url.hostname);
      if (url.protocol !== 'https:' || !allowed || url.username || url.password || url.port) throw new LanhuError('INVALID_ASSET', 'Resource must use an approved Lanhu HTTPS origin.');
      // Credentials are never forwarded to JSON storage or CDN endpoints, including redirects.
      // Lanhu's image CDN checks the browser page Referer even for unsigned
      // previews. Use a fixed public page URL, never a private design link.
      return this.request(url.toString(), { headers: { Referer: 'https://lanhuapp.com/web/' } }, limit, options);
    });
  }
  private async load(ids: LanhuReference, options: RequestOptions): Promise<DesignData> {
    const params = { project_id: ids.projectId, image_id: ids.imageId!, dds_status: 1, ...(ids.teamId ? { team_id: ids.teamId } : {}) };
    const node = await this.api('/api/project/image', params, options);
    if (node.id && String(node.id) !== ids.imageId) throw new LanhuError('DESIGN_MISMATCH', 'Response belongs to a different design.');
    if (/axure|document/i.test(String(node.type ?? ''))) throw new LanhuError('DESIGN_REQUIRED', 'Choose a UI design rather than a product document.');
    if (!Array.isArray(node.versions) || !node.versions.length) throw new LanhuError('VERSION_UNAVAILABLE', 'Design has no accessible versions.');
    const latestId = node.latest_version?.id ?? node.latest_version ?? node.latest_version_id;
    const selected = ids.versionId ? node.versions.find((v: Source) => String(v.id) === ids.versionId) : latestId ? node.versions.find((v: Source) => String(v.id) === String(latestId)) : node.versions[0];
    if (!selected?.id) throw new LanhuError('VERSION_UNAVAILABLE', 'Requested version is not available for this design.');
    if (typeof selected.json_url !== 'string') throw new LanhuError('SOURCE_UNAVAILABLE', 'Selected version has no original design JSON.');
    const { buffer } = await this.fetchBinary(selected.json_url, this.config.maxSourceBytes, options, 'source-download');
    const source = parseJson(buffer);
    const document = this.diagnostics.phaseSync('source-index', () => new DesignDocument(source, { teamId: ids.teamId, projectId: ids.projectId, imageId: ids.imageId, versionId: String(selected.id) }));
    let dds: DesignData['dds'] = { available: false, reason: this.config.ddsEnabled ? 'AUTH_REQUIRED' : 'DDS_DISABLED' };
    if (this.config.ddsEnabled && (this.config.ddsCookie || this.config.cookie)) {
      try {
        const info = await this.api('/api/dds/image/store_schema_revise', { version_id: String(selected.id) }, options, true);
        if (typeof info.data_resource_url !== 'string') throw new LanhuError('INVALID_RESPONSE', 'DDS has no schema URL.');
        await this.diagnostics.phase('dds-source', async () => {
          const result = await this.fetchBinary(info.data_resource_url, this.config.maxSourceBytes, options, 'source-download');
          const schema = parseJson(result.buffer);
          document.setDds(schema);
        });
        dds = { available: true };
      } catch (error) {
        if (options.signal?.aborted) throw error;
        const code = error instanceof LanhuError ? error.code : 'DDS_UNAVAILABLE';
        const details = error instanceof LanhuError && error.details && typeof error.details === 'object' ? error.details as Record<string, unknown> : {};
        dds = { available: false, reason: code,
          message: error instanceof LanhuError ? error.message : 'DDS layout data is unavailable.',
          stage: error instanceof LanhuError ? error.stage ?? 'dds-source' : 'dds-source',
          ...(typeof details.upstreamCode === 'string' ? { upstreamCode: details.upstreamCode } : {}),
          ...(typeof details.httpStatus === 'number' ? { httpStatus: details.httpStatus } : {}),
          ...errorAdvice(code),
        };
      }
    }
    // The web entry flag belongs to the design's current version. Never apply
    // it to a historical version, or use it as a substitute for a DDS request.
    if (String(selected.id) === String(latestId) && node.dds_jump_status === 4) {
      dds.webEntry = { status: 4, scope: 'latest-design', message: '打开插件中「设计图转代码」开关后上传，可生成整页代码。' };
      if (dds.reason === 'DDS_VERSION_UNAVAILABLE') dds.suggestedAction = '蓝湖网页提示需打开上传插件中的「设计图转代码」开关并重新上传；上传后使用新版本链接强制刷新验证 DDS。当前版本仍可读取原始设计与预览。';
    }
    document.ddsStatus = { ...dds };
    const version = { id: String(selected.id), updatedAt: selected.update_time ?? selected.created_at ?? null, contentHash: document.revision };
    // File preview is deliberately selected from this version, never node.url (latest).
    return { ids, node: { id: ids.imageId, name: node.name, preview: { normal: typeof selected.url === 'string' ? selected.url : undefined }, version }, source, document, revision: document.revision, version, dds };
  }
  async getDesign(url: string, options: RequestOptions = {}): Promise<DesignData> {
    if (options.signal?.aborted) throw new LanhuError('CANCELLED', 'Call cancelled.');
    const ids = parseLanhuUrl(url);
    if (!ids.imageId) throw new LanhuError('DESIGN_REQUIRED', 'Choose a design using lanhu_list_pages.');
    const key = JSON.stringify([ids.teamId, ids.projectId, ids.imageId, ids.versionId]);
    const cached = this.cache.get(key);
    if (!options.forceRefresh && cached && cached.expires > Date.now()) { this.cache.delete(key); this.cache.set(key, cached); return cached.data; }
    this.cache.delete(key);
    let pending = this.pending.get(key);
    if (!pending) {
      const generation = this.generation, controller = new AbortController();
      const task = this.load(ids, { signal: controller.signal }).then(data => {
        const bytes = data.document.sourceBytes * 4 + data.document.entries.length * 512;
        if (generation === this.generation && !controller.signal.aborted && bytes <= this.config.cacheMaxBytes) {
          for (const [k, v] of this.cache) if (v.expires <= Date.now()) this.cache.delete(k);
          while (this.cache.size >= this.config.cacheMaxEntries || this.cacheStats().estimatedBytes + bytes > this.config.cacheMaxBytes) this.cache.delete(this.cache.keys().next().value!);
          this.cache.set(key, { expires: Date.now() + this.config.cacheTtlMs, data, bytes });
        }
        return data;
      });
      pending = { task, controller, waiters: 0 }; this.pending.set(key, pending);
      const current = pending;
      void task.finally(() => { if (this.pending.get(key) === current) this.pending.delete(key); }).catch(() => {});
    }
    const shared = pending; shared.waiters++;
    return new Promise((resolve, reject) => {
      let finished = false;
      const finish = (error?: unknown, data?: DesignData) => {
        if (finished) return; finished = true;
        options.signal?.removeEventListener('abort', abort); shared.waiters--;
        if (!shared.waiters && error instanceof LanhuError && error.code === 'CANCELLED') { shared.controller.abort(); if (this.pending.get(key) === shared) this.pending.delete(key); }
        if (error) reject(error); else resolve(data!);
      };
      const abort = () => finish(new LanhuError('CANCELLED', 'Call cancelled.'));
      options.signal?.addEventListener('abort', abort, { once: true });
      if (options.signal?.aborted) abort();
      shared.task.then(data => finish(undefined, data), error => finish(error));
    });
  }
  async listPages(url: string, limit = 500, maxApiPages = 50, options: RequestOptions & { cursor?: string } = {}) {
    const ids = parseLanhuUrl(url), params = { project_id: ids.projectId, ...(ids.teamId ? { team_id: ids.teamId } : {}) };
    const data = await this.api('/api/project/images', { ...params, dds_status: 1, position: 1, show_cb_src: 1, comment: 1 }, options);
    if (!Array.isArray(data.images)) throw new LanhuError('INVALID_RESPONSE', 'Design list contains no images array.');
    let sectors: Source[] = [], warning: string | null = null;
    if (maxApiPages > 1) {
      try {
        const groups = await this.api('/api/project/project_sectors', { project_id: ids.projectId }, options);
        if (!Array.isArray(groups.sectors)) throw new LanhuError('INVALID_RESPONSE', 'Invalid design groups.');
        sectors = groups.sectors;
      } catch (error) { if (options.signal?.aborted) throw error; warning = error instanceof LanhuError ? error.code : 'GROUPS_UNAVAILABLE'; }
    } else warning = 'GROUPS_NOT_REQUESTED_API_BUDGET';
    const revision = hash(data.images), scope = { tool: 'design-list', projectId: ids.projectId, teamId: ids.teamId };
    const offset = readCursor(options.cursor, revision, scope);
    if (offset > data.images.length) throw new LanhuError('INVALID_CURSOR', 'Offset exceeds the design list.');
    return { source: ids, revision, nextCursor: offset + limit < data.images.length ? makeCursor(revision, scope, offset + limit) : null, nodes: data.images.slice(offset, offset + limit).map((image: Source) => ({ id: String(image.id), name: String(image.name ?? ''), type: 'design', width: image.width ?? null, height: image.height ?? null, url: designUrl({ ...ids, imageId: String(image.id), versionId: null }) })),
      groups: sectors, warning, total: data.images.length, truncated: offset + limit < data.images.length, pagination: 'local', apiPages: maxApiPages > 1 ? 2 : 1 };
  }
}
function parseJson(buffer: Buffer): Source {
  try { const value = JSON.parse(buffer.toString('utf8').replace(/^\uFEFF/, '')); if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(); return value; }
  catch { throw new LanhuError('INVALID_RESPONSE', 'Expected a JSON object.'); }
}

export async function readLimited(response: Response, limit: number, signal?: AbortSignal): Promise<Buffer> {
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new LanhuError('SIZE_LIMIT', `Response exceeds ${limit} bytes.`);
  }
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const abort = () => { void reader.cancel(signal?.reason).catch(() => {}); };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    signal?.throwIfAborted();
    for (;;) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw new LanhuError('SIZE_LIMIT', `Response exceeds ${limit} bytes.`);
      }
      chunks.push(value);
    }
  } finally { signal?.removeEventListener('abort', abort); reader.releaseLock(); }
  return Buffer.concat(chunks);
}
