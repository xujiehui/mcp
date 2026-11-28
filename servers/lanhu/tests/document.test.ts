import { describe, it, expect } from 'vitest';
import { DesignDocument } from '../src/document.js';
import { designDiff } from '../src/snapshots.js';
import { variableDefs } from '../src/variables.js';
import { source } from './fixtures.js';
describe('original design adaptation', () => {
  it('keeps source dimensions and typography, scales lengths but not percent line heights', () => {
    const doc = new DesignDocument(source());
    const px = doc.style(doc.select('title'));
    const rpx = doc.style(doc.select('title'), { cssUnit: 'rpx' });
    expect(px.css).toMatchObject({ fontSize: '16px', left: '20px', color: '#123456', lineHeight: '150%', letterSpacing: '0.1em' });
    expect(rpx.css).toMatchObject({ fontSize: '32rpx', width: '400rpx', lineHeight: '150%', letterSpacing: '0.1em' });
    expect(doc.style(doc.select('icon')).css).toMatchObject({ background: '#abcdef', borderRadius: '4px', border: '1px solid #000000', boxShadow: '0px 2px 4px 0px #00000080' });
    expect(px.geometry.sourceFrame.x).toBe(20);
  });
  it('adapts flat Sketch children before parents without inventing hierarchy', () => {
    const d = new DesignDocument({ ArtboardID: 'board', info: [
      { objectID: 'child', parentID: 'board', name: 'Text', type: 'textLayer', left: 10, top: 20, width: 100, height: 20, textInfo: { text: 'hello', size: 14, color: { red: 255, green: 0, blue: 0 }, tracking: 20 } },
      { objectID: 'board', type: 'artboard', left: 0, top: 0, width: 375, height: 812 },
    ] });
    expect(d.select('child').parent?.node.id).toBe('board');
    expect(d.style(d.select('child')).css).toMatchObject({ fontSize: '14px', color: 'rgba(255, 0, 0, 1)', letterSpacing: '0.02em' });
    expect(d.entries.map(e => e.node.id)).toEqual(['board', 'child']);
  });
  it('reads Photoshop board, explicit assets and effects without guessing export density', () => {
    const d = new DesignDocument({ type: 'ps', sliceScale: 3, board: { id: 'b', left: 0, top: 0, width: 900, height: 600, layers: [ { id: 'i', type: 'shapeLayer', left: 10, top: 20, width: 30, height: 40, isSlice: 1, images: { png_xxxhd: 'https://lanhuapp.com/file.png' }, fill: { color: { red: 255, green: 128, blue: 0 } } } ] } });
    expect(d.style(d.select('i')).css).toMatchObject({ width: '30px', background: 'rgba(255, 128, 0, 1)' });
    expect(d.assetRefs(d.entries)[0].types).toContain('slice');
    expect(d.sourceType).toBe('photoshop');
  });
  it('excludes hidden descendants and follows revision-bound pagination', () => {
    const doc = new DesignDocument(source());
    const first = doc.tree({ maxNodes: 1 });
    const second = doc.tree({ maxNodes: 1, cursor: first.nextCursor! });
    expect(second.tree[0]).toMatchObject({ id: 'title', parentId: 'root' });
    expect(doc.search({ query: 'secret' }).nodes).toHaveLength(0);
    expect(doc.search({ query: 'secret', includeHidden: true }).nodes).toHaveLength(1);
    expect(doc.tree({ maxDepth: 0 }).continuationNodeIds).toEqual(['title', 'icon']);
    const updated = source(); updated.artboard.name = 'New';
    expect(() => new DesignDocument(updated).tree({ maxNodes: 1, cursor: first.nextCursor! })).toThrow(/changed/);
    expect(() => doc.search({ cursor: first.nextCursor! })).toThrow(/query/);
  });
  it('rejects ambiguous parent links, detaches cycles and marks generated identities', () => {
    const d = new DesignDocument({ info: [{ id: 'x', parentID: 'y' }, { id: 'y', parentID: 'x' }, { id: 'dup' }, { id: 'dup' }, { name: 'missing' }] });
    expect(d.entries).toHaveLength(5);
    expect(new Set(d.entries.map(e => e.node.id)).size).toBe(5);
    expect(d.entries.filter(e => e.node.identityStability === 'revision-only')).toHaveLength(3);
    expect(d.warnings.join(' ')).toMatch(/cycle/);
  });
  it('ignores signed URL refresh but preserves semantic asset changes', () => {
    const a = source(), b = source(); b.artboard.layers[1].image.imageUrl = b.artboard.layers[1].image.imageUrl.replace('one', 'two').replace('100', '200');
    const before = new DesignDocument(a), after = new DesignDocument(b);
    expect(before.revision).toBe(after.revision); expect(designDiff(before, after).changes).toEqual([]);
    b.artboard.layers[1].image.imageUrl += '&x-oss-process=image/resize,w_20';
    expect(designDiff(before, new DesignDocument(b)).changes).toContainEqual(expect.objectContaining({ nodeId: 'icon', assetsChanged: true }));
  });
  it('reports text, geometry and uncertain identities without inventing cross-version matches', () => {
    const a = source(), b = source(); a.artboard.layers.push({ name: 'No ID' }); b.artboard.layers.push({ name: 'No ID' });
    b.artboard.layers[0].text.value = 'Updated'; b.artboard.layers[1].frame.x = 30;
    const changes = designDiff(new DesignDocument(a), new DesignDocument(b)).changes;
    expect(changes).toContainEqual(expect.objectContaining({ nodeId: 'title', textChanged: true, styleChanged: false }));
    expect(changes).toContainEqual(expect.objectContaining({ nodeId: 'icon', moved: true }));
    expect(changes.filter(c => c.identityStability === 'revision-only').map(c => c.kind)).toEqual(['deleted', 'added']);
  });
  it('keeps DDS suggestions separate and uses only explicit native layout for auto CSS', () => {
    const raw = source(); raw.artboard.layoutMode = 'VERTICAL'; raw.artboard.itemSpacing = 12;
    const d = new DesignDocument(raw); d.setDds({ id: 'title', props: { style: { color: 'red' } } });
    const style = d.style(d.select('title'), { cssLayout: 'auto' });
    expect(style.css.color).toBe('#123456'); expect(style.css.position).toBeUndefined();
    expect(style.geometryCss.position).toBe('absolute'); expect(style.layoutHints.source).toBe('dds-derived-layout');
    expect(d.style(d.select('root'), { cssLayout: 'auto' }).css).toMatchObject({ display: 'flex', flexDirection: 'column', gap: '12px' });
  });
  it('preserves unsupported fills/effects and rich text ranges explicitly', () => {
    const raw = source(); raw.artboard.layers[0].text.runs = [{ location: 0, length: 2, text: '欢迎', style: { font: { size: 20 } } }, { text: '登录' }];
    raw.artboard.layers[1].style.fills.push({ type: 'radial', stops: [] });
    const d = new DesignDocument(raw), style = d.style(d.select('title'));
    expect(style.textRuns.map((r: any) => r.rangeKnown)).toEqual([true, false]);
    expect(d.style(d.select('icon')).warnings.join(' ')).toMatch(/Unsupported fill/);
    expect(d.projectStyle(d.select('title'), { maxTextLength: 1 }).textTruncated).toBe(true);
  });
  it('reports layer renames and preserves valid linear gradients without fabricating radial CSS', () => {
    const a = source(), b = source(); b.artboard.layers[1].name = 'Renamed icon';
    expect(designDiff(new DesignDocument(a), new DesignDocument(b)).changes).toContainEqual(expect.objectContaining({ nodeId: 'icon', nameChanged: true }));
    b.artboard.layers[1].style.fills = [{ type: 'gradient', gradient: { type: 'linear', angle: 90, stops: [{ position: 0, color: '#000000' }, { position: 1, color: '#ffffff' }] } }];
    const linear = new DesignDocument(b);
    expect(linear.style(linear.select('icon')).css.background).toBe('linear-gradient(90deg, #000000 0%, #ffffff 100%)');
    b.artboard.layers[1].style.fills[0].gradient.type = 'radial';
    const d = new DesignDocument(b); expect(d.style(d.select('icon')).css.background).toBeUndefined();
  });
  it('does not discard query parameters from user-visible text when computing revisions', () => {
    const a = source(), b = source(); a.artboard.layers[0].text.value = 'https://example.com/?token=one'; b.artboard.layers[0].text.value = 'https://example.com/?token=two';
    expect(new DesignDocument(a).revision).not.toBe(new DesignDocument(b).revision);
  });
  it('distinguishes extracted tokens from missing or unresolved native variables', () => {
    const d = new DesignDocument(source());
    expect(d.tokens([d.select('title')]).colors).toContain('#123456');
    expect(variableDefs(d.source, d.entries, {}).available).toBe(false);
    const native = { variables: [{ id: 'c', value: '#123456' }, { id: 'alias', value: { type: 'alias', id: 'c' } }] };
    const result = variableDefs(native, [], { exportFormat: 'css' });
    expect(result.resolution).toBe('raw-source-only'); expect(result.export.text).toContain('#123456'); expect(result.export.text).not.toContain('undefined');
  });
});
