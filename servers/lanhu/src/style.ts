import type { Source, SelectionOptions } from './types.js';
import type { Entry } from './document.js';
import { enabled, number, object } from './normalize.js';
import { LanhuError } from './errors.js';
const round = (n: number) => Math.round(n * 10000) / 10000;
export function color(value: any): string | null {
  if (typeof value === 'string' && /^(#[\da-f]{3,8}|rgba?\([^;{}]+\)|hsla?\([^;{}]+\)|transparent)$/i.test(value)) return value;
  if (!object(value)) return null;
  if (typeof value.value === 'string') return color(value.value);
  const channels = [value.r ?? value.red, value.g ?? value.green, value.b ?? value.blue];
  if (!channels.every(number) || channels.some(v => v < 0 || v > 255)) return null;
  const scale = channels.every(v => v <= 1) ? 255 : 1, alpha = value.a ?? value.alpha ?? 1;
  if (!number(alpha) || alpha < 0 || alpha > 1) return null;
  return `rgba(${channels.map(v => round(v * scale)).join(', ')}, ${round(alpha)})`;
}
function measure(value: any, kind: 'lineHeight' | 'letterSpacing', length: (n: number) => string): string | undefined {
  const v = object(value) ? value.value : value, unit = String(object(value) ? value.unit ?? value.units ?? 'px' : 'px').toLowerCase();
  if (unit === 'auto' || v === 'auto') return kind === 'lineHeight' ? 'normal' : 'normal';
  if (!number(v)) return undefined;
  if (unit === 'px' || unit === 'pixels') return length(v);
  if (unit === '%' || unit === 'percent') return kind === 'letterSpacing' ? `${v / 100}em` : `${v}%`;
  if (['em', 'rem'].includes(unit)) return `${v}${unit}`;
  if (unit === 'number' && kind === 'lineHeight') return String(v);
  return undefined;
}
function typography(raw: Source, text: string | null, length: (n: number) => string) {
  const src = raw.textInfo ?? raw.text?.style ?? raw.font ?? raw.style?.textStyle ?? {};
  const font = object(src.font) ? src.font : src;
  const fontSize = font.size ?? font.fontSize ?? src.fontSize;
  const fontFamily = font.name ?? font.postScriptName ?? font.fontPostScriptName ?? font.fontName ?? font.fontFamily;
  const fontWeight = font.fontWeight ?? src.fontWeight ?? (src.bold === true ? 'bold' : undefined);
  const textColor = color(src.color ?? font.color);
  const css: Source = {};
  if (number(fontSize)) css.fontSize = length(fontSize);
  if (typeof fontFamily === 'string') css.fontFamily = JSON.stringify(fontFamily);
  if (number(fontWeight) || ['normal', 'bold', 'bolder', 'lighter'].includes(fontWeight)) css.fontWeight = fontWeight;
  if (src.italic === true || font.italic === true) css.fontStyle = 'italic';
  if (textColor) css.color = textColor;
  const align = font.align ?? src.textAlign ?? src.justification;
  if (['left', 'right', 'center', 'justify', 'start', 'end'].includes(align)) css.textAlign = align;
  const lineHeight = font.lineHeight ?? src.lineHeight ?? src.leading;
  const letterSpacing = font.letterSpacing ?? src.letterSpacing;
  for (const [key, val] of [['lineHeight', lineHeight], ['letterSpacing', letterSpacing]] as const) { const result = measure(val, key, length); if (result !== undefined) css[key] = result; }
  // Photoshop tracking is 1/1000 em, not a pixel length.
  if (letterSpacing === undefined && number(src.tracking)) css.letterSpacing = `${src.tracking / 1000}em`;
  return { data: { text, fontSize: number(fontSize) ? fontSize : null, fontFamily: fontFamily ?? null, fontWeight: fontWeight ?? null, color: textColor,
    lineHeight: lineHeight ?? null, letterSpacing: letterSpacing ?? null, source: src }, css };
}
export function extractStyle(entry: Entry, options: SelectionOptions = {}): Source {
  const n = entry.node, raw = n.raw, scale = options.cssUnit === 'rpx' ? 750 / (entry.frame.node.frame?.width ?? 0) : 1;
  if (!Number.isFinite(scale) || scale <= 0) throw new LanhuError('INVALID_UNITS', 'rpx requires a positive source artboard width.');
  const unit = options.cssUnit ?? 'px', length = (v: number) => `${round(v * scale)}${unit}`;
  const css: Source = {}, warnings: string[] = [], b = n.frame;
  if (b) Object.assign(css, { position: 'absolute', left: length(b.x), top: length(b.y), width: length(b.width), height: length(b.height) });
  else warnings.push('Source has no complete rectangle; CSS geometry is omitted.');
  if (entry.parent && b) warnings.push('Coordinates retain the source rectangle. Nested coordinate composition is not inferred; check geometry before using absolute CSS.');
  const opacity = raw.opacity ?? (raw.blendOptions?.opacity != null ? (object(raw.blendOptions.opacity) ? raw.blendOptions.opacity.value : raw.blendOptions.opacity) / 100 : undefined);
  if (number(opacity) && opacity >= 0 && opacity <= 1) css.opacity = opacity;
  if (raw.clipsContent === true || raw.clipContent === true) css.overflow = 'hidden';
  const sr = raw.style ?? raw.layerEffects ?? {}, fills = raw.fills ?? sr.fills ?? (raw.fill ? [raw.fill] : []);
  const fillDetails: Source[] = [], backgrounds: string[] = [];
  for (const fill of Array.isArray(fills) ? fills : []) {
    if (!object(fill) || !enabled(fill.visible) || !enabled(fill.isEnabled) || !enabled(fill.enabled)) continue;
    let value: string | null = null;
    const kind = String(fill.type ?? fill.fillType ?? (fill.color ? 'color' : 'unknown')).toLowerCase();
    if (['color', 'solid', '0'].includes(kind)) value = color(fill.color);
    else if (['linear', 'linear-gradient', 'gradient_linear', 'gradient'].includes(kind)) {
      const gradient = fill.gradient ?? fill, angle = gradient.angle, stops = gradient.stops ?? gradient.colorStops;
      if ((!gradient.type || ['linear', 'linear-gradient', 'gradient_linear'].includes(String(gradient.type).toLowerCase())) && number(angle) && Array.isArray(stops) && stops.length >= 2) {
        const values = stops.map((s: Source) => { const c = color(s.color); const p = s.position ?? s.offset; return c && number(p) && p >= 0 && p <= 1 ? `${c} ${round(p * 100)}%` : null; });
        if (values.every(Boolean)) value = `linear-gradient(${angle}deg, ${values.join(', ')})`;
      }
    }
    if (number(fill.opacity) && fill.opacity !== 1) { warnings.push('Per-fill opacity is retained; its CSS is omitted to avoid changing layer opacity.'); value = null; }
    fillDetails.push({ source: fill, css: value });
    if (value) backgrounds.push(value); else warnings.push('Unsupported fill or gradient parameters are retained; CSS fill is omitted.');
  }
  if (backgrounds.length === 1) css.background = backgrounds[0];
  else if (backgrounds.length > 1) css.background = backgrounds.map(c => c.includes('gradient(') ? c : `linear-gradient(${c}, ${c})`).join(', ');
  let radius: any = raw.cornerRadius ?? raw.borderRadius ?? raw.radius ?? sr.cornerRadius;
  if (Array.isArray(raw.rectangleCornerRadii)) radius = raw.rectangleCornerRadii;
  if (number(radius) && radius >= 0) css.borderRadius = length(radius);
  else if (Array.isArray(radius) && radius.length === 4 && radius.every(v => number(v) && v >= 0)) css.borderRadius = radius.map(length).join(' ');
  else if (radius !== undefined) warnings.push('Unsupported radius representation is preserved.');
  const borders: Source[] = [];
  const sourceBorders = raw.borders ?? raw.strokes ?? sr.borders ?? (sr.frameFX ? [sr.frameFX] : []);
  for (const border of Array.isArray(sourceBorders) ? sourceBorders : []) {
    if (!object(border) || !enabled(border.isEnabled) || !enabled(border.enabled) || !enabled(border.visible)) continue;
    const width = border.size ?? border.thickness ?? border.width ?? raw.strokeWeight, c = color(border.color), position = border.position ?? raw.strokeAlign;
    const supported = c && number(width) && !border.gradient && !border.image && (!border.type || ['color', 'solid', 'SOLID'].includes(border.type));
    const text = supported ? `${length(width)} solid ${c}` : null;
    borders.push({ width, color: c, position, source: border, css: text });
    if (!text) warnings.push('Unsupported border is retained without CSS.');
  }
  if (!Array.isArray(sourceBorders)) warnings.push('Unsupported border container is retained without CSS.');
  if (borders[0]?.css) { css.border = borders[0].css; css.boxSizing = 'border-box'; }
  if (borders.length > 1 || borders.some(b => b.position && !['inside', 'INSIDE', '0'].includes(String(b.position)))) warnings.push('Multiple or non-inside borders require source-specific rendering; CSS summarizes the first border.');
  const shadows: Array<Source> = [...(Array.isArray(sr.shadows) ? sr.shadows : []), ...(Array.isArray(raw.effects) ? raw.effects : [])];
  for (const key of ['dropShadow', 'dropShadowMulti', 'innerShadow', 'innerShadowMulti']) if (sr[key]) for (const s of Array.isArray(sr[key]) ? sr[key] : [sr[key]]) shadows.push({ ...s, inset: key.startsWith('inner'), type: 'shadow' });
  const effects: Source[] = shadows.filter(s => object(s) && enabled(s.isEnabled) && enabled(s.enabled) && enabled(s.visible)).map(s => {
    let text: string | null = null; const c = color(s.color);
    const shadow = !s.type || /shadow/i.test(s.type);
    let x = s.x ?? s.offsetX ?? s.offset?.x, y = s.y ?? s.offsetY ?? s.offset?.y;
    const angle = object(s.localLightingAngle) ? s.localLightingAngle.value : s.localLightingAngle;
    if (!number(x) && number(s.distance) && number(angle)) { x = s.distance * Math.cos(angle * Math.PI / 180); y = s.distance * Math.sin(angle * Math.PI / 180); }
    const blur = s.blur ?? s.radius, spread = s.spread ?? s.chokeMatte ?? 0;
    if (shadow && c && [x, y, blur, spread].every(number) && !s.opacity) text = `${s.inset || /inner/i.test(s.type) ? 'inset ' : ''}${length(x)} ${length(y)} ${length(blur)} ${length(spread)} ${c}`;
    if (!text) warnings.push('Unsupported effect parameters are retained without CSS.');
    return { source: s, type: s.type ?? 'shadow', css: text };
  });
  const shadowCss = effects.flatMap(e => e.css ? [e.css] : []); if (shadowCss.length) css.boxShadow = shadowCss.join(', ');
  if (raw.effects && !Array.isArray(raw.effects)) warnings.push('Unsupported effect container is retained without CSS.');
  if (raw.layerEffects && Object.keys(raw.layerEffects).some(k => !/shadow|borders|fills|frameFX/i.test(k))) warnings.push('Additional layer effects are retained in raw source without CSS.');
  const text = typography(raw, n.text, length); if (n.text !== null) { Object.assign(css, text.css); if (text.data.fontSize === null) warnings.push('No explicit font size was available; no typography dimensions were inferred.'); }
  const segments = raw.text?.runs ?? raw.text?.segments ?? raw.richTextSegments ?? raw.attributedString?.attributes ?? [];
  const textRuns = Array.isArray(segments) ? segments.map((run: Source) => {
    const t = typography({ text: { style: run.style ?? run.attributes ?? run } }, typeof run.text === 'string' ? run.text : null, length);
    return { text: t.data.text, rangeKnown: Number.isSafeInteger(run.location) && Number.isSafeInteger(run.length) && run.location >= 0 && run.length >= 0 && run.location + run.length <= (n.text?.length ?? 0), range: { start: run.location ?? null, length: run.length ?? null }, typography: t.data, css: t.css, source: run };
  }) : [];
  const matrix = raw.relativeTransform ?? raw.transform;
  if (matrix !== undefined || raw.rotation !== undefined) warnings.push('Source transforms/rotation are retained; not composed with source bounds to avoid applying them twice.');
  const layoutMode = raw.layoutMode ?? raw.autoLayout?.direction;
  const native = ['HORIZONTAL', 'VERTICAL', 'horizontal', 'vertical'].includes(layoutMode);
  const responsive: Source = {};
  if (native) {
    Object.assign(responsive, css, { display: 'flex', flexDirection: /horizontal/i.test(layoutMode) ? 'row' : 'column' });
    if (number(raw.itemSpacing)) responsive.gap = length(raw.itemSpacing);
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) if (number(raw[`padding${side}`])) responsive[`padding${side}`] = length(raw[`padding${side}`]);
    const align: Source = { MIN: 'flex-start', MAX: 'flex-end', CENTER: 'center', SPACE_BETWEEN: 'space-between', BASELINE: 'baseline' };
    if (align[raw.primaryAxisAlignItems]) responsive.justifyContent = align[raw.primaryAxisAlignItems];
    if (align[raw.counterAxisAlignItems]) responsive.alignItems = align[raw.counterAxisAlignItems];
  }
  const geometryCss = { ...css };
  if (options.cssLayout === 'auto') {
    if (native) Object.assign(css, responsive); else warnings.push('No supported native automatic layout for this node; geometry CSS is retained. DDS layout is advisory.');
    if (entry.parent && ['HORIZONTAL', 'VERTICAL', 'horizontal', 'vertical'].includes(entry.parent.node.raw.layoutMode ?? entry.parent.node.raw.autoLayout?.direction) && raw.layoutPositioning !== 'ABSOLUTE') {
      delete css.position; delete css.left; delete css.top;
      if (number(raw.layoutGrow) && raw.layoutGrow > 0) { css.flexGrow = raw.layoutGrow; css.flexBasis = '0'; }
    }
  }
  if (n.assets.length) warnings.push('Image exports/fills are references to existing assets; download them before assigning CSS URLs.');
  return { source: 'lanhu-original-json', units: { cssUnit: unit, sourceUnit: 'px', scale, artboardWidth: entry.frame.node.frame?.width ?? null, exportScale: 'not-used-for-coordinate-scaling' },
    layout: b ? { ...b, coordinateSpace: 'source' } : null, geometry: { sourceFrame: b, sourceTransform: matrix ?? null, sourceRotation: raw.rotation ?? null, coordinateSpace: 'source' },
    css, ...(options.cssLayout === 'auto' ? { geometryCss } : {}), fills: backgrounds, fillDetails, background: css.background ?? null,
    opacity: opacity ?? null, borderRadius: radius ?? null, borders, effects, typography: n.text !== null ? text.data : null,
    textRuns, richTextSegments: segments, visible: n.visible, clipContent: raw.clipContent ?? raw.clipsContent ?? null,
    sourceConstraints: { constraints: raw.constraints ?? null, autoLayout: raw.autoLayout ?? null, layoutMode: raw.layoutMode ?? null },
    nativeLayout: { available: native, source: 'original-json', value: native ? { layoutMode } : null }, responsiveCss: native ? responsive : null,
    compositing: { mask: raw.isMask ?? null, blendMode: raw.blendMode ?? null },
    warnings: [...new Set(warnings)], rawStyle: raw };
}
