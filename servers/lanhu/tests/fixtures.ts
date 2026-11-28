import { loadConfig } from '../src/config.js';
import type { Source } from '../src/types.js';
export const url = 'https://lanhuapp.com/web/#/item/project/detailDetach?tid=TEAM&pid=PROJECT&image_id=DESIGN';
export const projectUrl = 'https://lanhuapp.com/web/#/item/project/product?tid=TEAM&pid=PROJECT';
export const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jq1sAAAAASUVORK5CYII=', 'base64');
export const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><path d="M0 0h8v8H0z"/></svg>';
export function source(): Source {
  return { meta: { host: { name: 'figma' }, sliceScale: 2 }, artboard: { id: 'root', name: 'Login', type: 'artboard', frame: { x: 100, y: 200, width: 375, height: 812 }, layers: [
    { id: 'title', name: 'Title', type: 'textLayer', frame: { x: 20, y: 40, width: 200, height: 32 }, text: { value: '欢迎登录', style: { color: { value: '#123456' }, font: { size: 16, name: 'Inter', fontWeight: 600, lineHeight: { value: 150, unit: '%' }, letterSpacing: { value: 10, unit: '%' } } } } },
    { id: 'icon', name: 'Icon', type: 'bitmapLayer', frame: { x: 20, y: 100, width: 24, height: 24 }, hasExportImage: true, image: { imageUrl: 'https://lanhu.oss-cn-beijing.aliyuncs.com/icon.png?Expires=100&Signature=one', svgUrl: 'https://lanhu.oss-cn-beijing.aliyuncs.com/icon.svg?Expires=100&Signature=one' }, style: { fills: [{ type: 'color', color: { value: '#abcdef' } }], borders: [{ size: 1, color: { value: '#000000' }, position: 'inside' }], shadows: [{ x: 0, y: 2, blur: 4, color: { value: '#00000080' } }] }, cornerRadius: 4 },
    { id: 'hidden', name: 'Hidden', type: 'group', visible: false, layers: [{ id: 'secret', name: 'Secret', type: 'textLayer', text: 'not visible' }] },
  ] } };
}
export function fixtureConfig(dir: string, extra: NodeJS.ProcessEnv = {}) {
  return loadConfig({ LANHU_COOKIE: 'session=fixture-session-value', LANHU_ASSET_DIR: `${dir}/assets`, LANHU_COMPONENT_MAP: `${dir}/components.json`, LANHU_SNAPSHOT_DIR: `${dir}/snapshots`, LANHU_RETRY_BASE_MS: '1', ...extra });
}
export function fixtureFetcher(getSource = source) {
  const calls: Array<{ url: URL; init: RequestInit | undefined }> = [];
  const fetcher = (async (value: any, init?: RequestInit) => {
    const u = new URL(String(value)); calls.push({ url: u, init });
    const json = (value: any) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
    if (u.pathname === '/api/project/image') return json({ code: '00000', result: { id: 'DESIGN', name: 'Login', latest_version: 'v2', url: 'https://lanhuapp.com/incorrect-latest.png', versions: [{ id: 'v2', json_url: 'https://lanhu.oss-cn-beijing.aliyuncs.com/v2.json', url: 'https://lanhu.oss-cn-beijing.aliyuncs.com/v2.png' }, { id: 'v1', json_url: 'https://lanhu.oss-cn-beijing.aliyuncs.com/v1.json', url: 'https://lanhu.oss-cn-beijing.aliyuncs.com/v1.png' }] } });
    if (u.pathname === '/api/project/images') return json({ code: '00000', data: { images: [{ id: 'DESIGN', name: 'Login', width: 375, height: 812 }] } });
    if (u.pathname === '/api/project/project_sectors') return json({ code: '00000', data: { sectors: [{ id: 'group', name: 'Auth', images: ['DESIGN'] }] } });
    if (u.pathname === '/api/dds/image/store_schema_revise') return json({ code: '00000', data: { data_resource_url: 'https://lanhu-dds-backend.oss-cn-beijing.aliyuncs.com/dds.json' } });
    if (u.pathname === '/dds.json') return json({ id: 'title', props: { style: { display: 'flex', color: 'red' } } });
    if (u.pathname.endsWith('.json')) return json(getSource());
    if (u.pathname.endsWith('.svg')) return new Response(svg, { headers: { 'content-type': 'image/svg+xml' } });
    return new Response(png, { headers: { 'content-type': 'image/png' } });
  }) as typeof fetch;
  return { fetcher, calls };
}
