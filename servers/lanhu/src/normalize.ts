import { createHash } from 'node:crypto';
import type { AssetRef, DesignNode, Rect, Source } from './types.js';
import { LanhuError } from './errors.js';
export const hash = (v: unknown) => createHash('sha256').update(stable(v)).digest('hex');
export const object = (v: any): v is Source => !!v && typeof v === 'object' && !Array.isArray(v);
export const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const enabled = (v: any) => v !== false && v !== 0;
const signed = /^(?:signature|sig|expires|expiry|token|auth|authorization|ossaccesskeyid|security-token|x-oss-(?:date|security-token|signature|credential|algorithm|expires|signedheaders)|x-amz-.+)$/i;
const secretKey = /^(?:cookie|authorization|password|token|access_token|refresh_token|secret)$/i;
/** Keep semantic query parameters (e.g. image processing), discard transport signatures. */
export function semanticSource(value: any, field = ''): any {
  if (Array.isArray(value)) return value.map(v => semanticSource(v, field));
  if (object(value)) return Object.fromEntries(Object.keys(value).sort().filter(k => !secretKey.test(k)).map(k => [k, semanticSource(value[k], k)]));
  if (typeof value === 'string' && !['text', 'characters', 'content', 'textContent', 'name', 'value'].includes(field) && /^https?:\/\//.test(value)) {
    try { const u = new URL(value); u.username = ''; u.password = ''; u.hash = ''; for (const key of [...u.searchParams.keys()]) if (signed.test(key)) u.searchParams.delete(key); u.searchParams.sort(); return u.toString(); } catch { return value; }
  }
  return value;
}
export function stable(v: unknown) { return JSON.stringify(semanticSource(v)); }
export function rect(v: any): Rect | null {
  if (!object(v)) return null;
  const x = v.x ?? v.left, y = v.y ?? v.top;
  const width = v.width ?? (number(v.right) && number(x) ? v.right - x : null), height = v.height ?? (number(v.bottom) && number(y) ? v.bottom - y : null);
  return [x, y, width, height].every(number) && width >= 0 && height >= 0 ? { x, y, width, height } : null;
}
function sourceId(n: Source): string | null { const id = n.id ?? n.objectID ?? n.do_objectID; return ['string', 'number'].includes(typeof id) && String(id) ? String(id) : null; }
function textOf(n: Source): string | null {
  for (const v of [n.text, n.text?.value, n.text?.characters, n.text?.content, n.textInfo?.text, n.font?.content, n.characters, n.textContent]) if (typeof v === 'string') return v;
  return null;
}
function variants(value: any, field: string, type: AssetRef['type'], fillIndex?: number): AssetRef[] {
  const pairs = typeof value === 'string' ? [[field, value]] : object(value) ? Object.entries(value) : [];
  return pairs.flatMap(([key, url]) => {
    if (typeof url !== 'string' || !/^https:\/\//.test(url)) return [];
    let format = /svg/i.test(key) ? 'svg' : /png/i.test(key) ? key.toLowerCase() : /\.(svg|png|webp|jpe?g|gif)(?:\?|$)/i.exec(url)?.[1]?.toLowerCase() ?? 'base';
    if (key === 'imageUrl') format = 'base';
    return [{ type, format, url, fillIndex, sourceField: `${field}.${key}` }];
  });
}
export function normalize(raw: Source) {
  const sourceType = /^(ps|photoshop)$/i.test(String(raw.type)) ? 'photoshop' : object(raw.artboard) ? 'figma' : Array.isArray(raw.info) ? 'sketch' : object(raw.board) ? 'photoshop' : 'unknown';
  if (sourceType === 'unknown') throw new LanhuError('UNSUPPORTED_SOURCE', 'Expected artboard, info[] or board design data.');
  const records: Array<{ raw: Source; pointer: string; nestedParent: string | null }> = [];
  const initial: Array<{ raw: Source; pointer: string; nestedParent: string | null }> = object(raw.artboard) ? [{ raw: raw.artboard, pointer: '/artboard', nestedParent: null }] : object(raw.board) && sourceType === 'photoshop' ? [{ raw: raw.board, pointer: '/board', nestedParent: null }] : raw.info.map((n: Source, i: number) => ({ raw: n, pointer: `/info/${i}`, nestedParent: null }));
  const stack = initial.toReversed();
  while (stack.length) {
    const r = stack.pop()!;
    if (!object(r.raw)) throw new LanhuError('INVALID_RESPONSE', 'Invalid design layer.');
    records.push(r);
    if (records.length > 200_000) throw new LanhuError('SIZE_LIMIT', 'Too many design nodes.');
    const children = ['layers', 'children'].flatMap(key => Array.isArray(r.raw[key]) ? r.raw[key].map((n: Source, i: number) => ({ raw: n, pointer: `${r.pointer}/${key}/${i}`, nestedParent: r.pointer })) : []);
    stack.push(...children.toReversed());
  }
  const counts = new Map<string, number>();
  for (const r of records) { const id = sourceId(r.raw); if (id) counts.set(id, (counts.get(id) ?? 0) + 1); }
  const pointers = new Map<string, string>(), unique = new Map<string, string>(), used = new Set(counts.keys());
  const warnings: string[] = [];
  const nodes: DesignNode[] = records.map(r => {
    const n = r.raw, sid = sourceId(n), stableId = sid !== null && counts.get(sid) === 1;
    let id = stableId ? sid! : `generated:${hash(r.pointer).slice(0, 24)}`;
    if (!stableId) { while (used.has(id)) id += ':generated'; used.add(id); }
    pointers.set(r.pointer, id); if (stableId) unique.set(sid!, id);
    const bounds = sourceType === 'figma' ? [n.frame, n.realFrame, n.absoluteBoundingBox, n.bounds, n] : [n, n.frame, n.bounds, n.layerOriginFrame, n.realFrame, n.absoluteBoundingBox];
    const assets: AssetRef[] = [];
    const indexed = Array.isArray(raw.assets) ? raw.assets.filter((a: Source) => sourceId(a) === sid) : [];
    const flag = (v: unknown) => v === true || v === 1;
    const exported = sourceType === 'figma' ? flag(n.hasExportImage) : sourceType === 'photoshop' ? [n, ...indexed].some(a => flag(a.isAsset) || flag(a.isSlice)) : flag(n.exportable);
    assets.push(...variants(n.image, 'image', exported ? 'slice' : 'image'));
    assets.push(...variants(n.ddsImage, 'ddsImage', 'image'));
    assets.push(...variants(n.images, 'images', exported ? 'slice' : 'image'));
    if (n.snapshot || n.snapshotPreview) assets.push(...variants(n.snapshot ?? n.snapshotPreview, 'snapshot', 'snapshot'));
    for (const [field, fills] of [['fills', n.fills], ['style.fills', n.style?.fills]] as const) {
      if (Array.isArray(fills)) fills.forEach((fill: Source, index: number) => {
        if (!object(fill) || !enabled(fill.visible) || !enabled(fill.isEnabled)) return;
        for (const key of ['image', 'imageUrl', 'imageURL']) assets.push(...variants(fill[key], `${field}.${index}.${key}`, 'image', index));
      });
    }
    const styleRaw = Object.fromEntries(Object.entries(n).filter(([k]) => !['layers', 'children'].includes(k)));
    return { id, sourceId: sid, identityStability: stableId ? 'source-id' : 'revision-only', sourcePointer: r.pointer,
      name: String(n.name ?? ''), type: String(n.type ?? n.ddsType ?? n.layerType ?? 'unknown'), text: textOf(n),
      visible: enabled(n.visible) && enabled(n.isVisible) && n.hidden !== true, raw: styleRaw,
      frame: bounds.map(rect).find(Boolean) ?? null, parentId: null, assets };
  });
  records.forEach((r, index) => {
    const n = r.raw, pid = n.parentID ?? n.parentId ?? n.parent_id;
    nodes[index].parentId = pid != null ? unique.get(String(pid)) ?? null : pointers.get(r.nestedParent ?? '') ?? null;
    if (pid != null && !unique.has(String(pid))) warnings.push(`Unresolved parent for ${nodes[index].id}; hierarchy is not inferred.`);
  });
  const byId = new Map(nodes.map(n => [n.id, n])), visited = new Set<string>();
  for (const n of nodes) {
    const chain = new Set<string>(); let current: DesignNode | undefined = n;
    while (current && !visited.has(current.id)) {
      if (chain.has(current.id)) { current.parentId = null; warnings.push('Source parent cycle was detached.'); break; }
      chain.add(current.id); current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    for (const id of chain) visited.add(id);
  }
  if (nodes.some(n => n.identityStability !== 'source-id')) warnings.push('Generated node IDs identify positions within a revision; cross-version matches are not assumed.');
  return { nodes, sourceType, warnings };
}
