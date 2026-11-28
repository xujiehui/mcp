import type { Source } from './types.js';
import type { Entry } from './document.js';
import { color } from './style.js';
import { hash } from './normalize.js';
export function variableDefs(source: Source, selected: Entry[], options: { exportFormat?: string; modes?: Record<string, string>; includeUnbound?: boolean }) {
  const native = source.variables ?? null;
  const scope = new Set(selected.map(e => e.node.sourceId));
  const bindings = selected.flatMap(e => e.node.raw.boundVariables || e.node.raw.varBind ? [{ nodeId: e.node.id, source: e.node.raw.boundVariables ?? e.node.raw.varBind }] : []);
  // Raw native formats are deliberately not treated as a verified alias/mode resolver.
  const result: Source = { available: native !== null, source: 'original-json', resolution: 'raw-source-only', definitions: native,
    collections: source.variableCollections ?? source.collections ?? null, themes: source.themes ?? null,
    requestedModes: options.modes ?? null, bindings, coverage: { scope: 'native-definitions-from-source; bindings-from-returned-nodes', nodeCount: scope.size },
    warnings: ['Extracted style tokens are distinct from native variables. Native mode/alias formats are preserved without inventing resolution.'] };
  if (options.exportFormat === 'json') result.export = { format: 'json', text: JSON.stringify({ variables: native, collections: result.collections, themes: result.themes, bindings }, null, 2) };
  if (options.exportFormat === 'css') {
    const literals = new Map<string, string>();
    const list = Array.isArray(native) ? native : native && typeof native === 'object' ? Object.values(native) : [];
    for (const v of list as Source[]) {
      if (!v || typeof v !== 'object' || !v.id) continue;
      const literal = color(v.value) ?? (typeof v.value === 'number' && Number.isFinite(v.value) ? String(v.value) : null);
      if (literal !== null) literals.set(`--lanhu-${hash(String(v.id)).slice(0, 16)}`, literal);
    }
    result.export = { format: 'css', text: `:root {\n${[...literals].map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}`, coverage: 'explicit literal values only; aliases and modes are preserved in structured output' };
  }
  return result;
}
