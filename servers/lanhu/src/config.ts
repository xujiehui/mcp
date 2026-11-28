import { resolve, dirname, basename, join } from 'node:path';
import { createHash } from 'node:crypto';

export interface Config {
  cookie: string; ddsCookie: string; ddsEnabled: boolean; assetDir: string; componentMapPath: string; snapshotDir: string;
  port: number; timeoutMs: number; cacheTtlMs: number; cacheMaxEntries: number; cacheMaxBytes: number;
  maxSourceBytes: number; maxAssetBytes: number; maxImageBytes: number; maxRetries: number; retryBaseMs: number;
  assetTtlMs: number; assetMaxBytes: number; resourceMode: 'text' | 'blob';
  snapshotTtlMs: number; snapshotMaxBytes: number; snapshotMaxEntries: number;
}
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const positive = (key: string, fallback: number) => {
    if (!env[key]) return fallback;
    const value = Number(env[key]);
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${key} must be a positive integer.`);
    return value;
  };
  const cookie = (env.LANHU_COOKIE ?? '').trim(), ddsCookie = (env.LANHU_DDS_COOKIE ?? '').trim();
  if (/[\r\n]/.test(cookie + ddsCookie)) throw new Error('Cookie must be a single HTTP header value.');
  const ddsSetting = env.LANHU_DDS_ENABLED?.trim() || 'true';
  if (!['true', 'false'].includes(ddsSetting)) throw new Error('LANHU_DDS_ENABLED must be true or false.');
  const ddsEnabled = ddsSetting === 'true';
  // A changed configured session must not reuse a previous account's local data.
  // Keep the configured override (not the effective fallback) in this legacy key:
  // enabling shared-cookie DDS must not move existing assets, maps or snapshots.
  const namespace = createHash('sha256').update(JSON.stringify([cookie, ddsCookie])).digest('hex').slice(0, 24);
  const scoped = (path: string) => join(resolve(path), namespace);
  const componentPath = resolve(env.LANHU_COMPONENT_MAP || '.lanhu/components.json');
  const port = positive('LANHU_PORT', 3336);
  if (port > 65535) throw new Error('LANHU_PORT must be <= 65535.');
  const maxRetries = env.LANHU_MAX_RETRIES === undefined ? 2 : Number(env.LANHU_MAX_RETRIES);
  if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 5) throw new Error('LANHU_MAX_RETRIES must be 0–5.');
  const resourceMode = env.LANHU_RESOURCE_MODE || 'text';
  if (resourceMode !== 'text' && resourceMode !== 'blob') throw new Error('LANHU_RESOURCE_MODE must be text or blob.');
  return {
    cookie, ddsCookie, ddsEnabled, port, resourceMode, maxRetries,
    assetDir: scoped(env.LANHU_ASSET_DIR || '.lanhu/assets'), snapshotDir: scoped(env.LANHU_SNAPSHOT_DIR || '.lanhu/snapshots'),
    componentMapPath: join(dirname(componentPath), namespace, basename(componentPath)),
    timeoutMs: positive('LANHU_TIMEOUT_MS', 30_000), cacheTtlMs: positive('LANHU_CACHE_TTL_MS', 300_000),
    cacheMaxEntries: positive('LANHU_CACHE_MAX_ENTRIES', 20), cacheMaxBytes: positive('LANHU_CACHE_MAX_BYTES', 128 * 1024 * 1024),
    maxSourceBytes: positive('LANHU_MAX_SOURCE_BYTES', 50 * 1024 * 1024), maxAssetBytes: positive('LANHU_MAX_ASSET_BYTES', 20 * 1024 * 1024),
    maxImageBytes: positive('LANHU_MAX_IMAGE_BYTES', 5 * 1024 * 1024), retryBaseMs: positive('LANHU_RETRY_BASE_MS', 200),
    assetTtlMs: positive('LANHU_ASSET_TTL_MS', 7 * 86400_000), assetMaxBytes: positive('LANHU_ASSET_MAX_BYTES', 512 * 1024 * 1024),
    snapshotTtlMs: positive('LANHU_SNAPSHOT_TTL_MS', 30 * 86400_000), snapshotMaxBytes: positive('LANHU_SNAPSHOT_MAX_BYTES', 128 * 1024 * 1024),
    snapshotMaxEntries: positive('LANHU_SNAPSHOT_MAX_ENTRIES', 20),
  };
}

export function ddsAuthSource(config: Config): 'LANHU_COOKIE' | 'LANHU_DDS_COOKIE' | null {
  return !config.ddsEnabled ? null : config.ddsCookie ? 'LANHU_DDS_COOKIE' : config.cookie ? 'LANHU_COOKIE' : null;
}
