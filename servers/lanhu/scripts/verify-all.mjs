#!/usr/bin/env node
import { config as dotenv } from 'dotenv';
import { parseArgs } from 'node:util';
import { mkdtemp, rm, mkdir, writeFile, readFile, readdir, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { createServer as createNetServer } from 'node:net';
import { request as httpRequest } from 'node:http';
import { spawn } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { loadConfig, ddsAuthSource } from '../dist/config.js';
import { LanhuClient, parseLanhuUrl, designUrl } from '../dist/client.js';
import { SERVER_VERSION } from '../dist/version.js';

const toolNames = ['parse_url', 'diagnose', 'list_pages', 'clear_cache', 'get_metadata', 'search_nodes', 'get_design_context', 'get_node_style', 'get_node_styles', 'get_variable_defs', 'get_screenshot', 'download_assets', 'read_asset', 'cleanup_assets', 'get_component_map', 'set_component_map', 'save_snapshot', 'list_snapshots', 'diff'].map(name => `lanhu_${name}`).sort();
const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const ensure = (condition, code) => { if (!condition) throw Object.assign(new Error('Verification assertion failed.'), { code }); };
const same = (a, b, code) => ensure(JSON.stringify(canonical(a)) === JSON.stringify(canonical(b)), code);
const absent = path => access(path).then(() => false, () => true);
const flatten = nodes => nodes.flatMap(node => [node, ...flatten(node.children ?? [])]);
const pin = (url, versionId) => designUrl({ ...parseLanhuUrl(url), versionId });
const { values, positionals } = parseArgs({ options: { output: { type: 'string' }, help: { type: 'boolean', short: 'h' } }, allowPositionals: true });
if (values.help) {
  console.log('npm run verify:all -- [Lanhu URL] [--output report.json]\nLoads local .env; tests all 19 tools over stdio and HTTP using isolated temporary storage. No online writes. Reports omit credentials and design text.');
  process.exit(0);
}
dotenv({ quiet: true, path: process.env.DOTENV_CONFIG_PATH || '.env' });
const inputUrl = positionals[0] || process.env.LANHU_VERIFY_URL;
if (!inputUrl || !process.env.LANHU_COOKIE) { console.error('Configure LANHU_COOKIE and LANHU_VERIFY_URL locally.'); process.exit(1); }
const credentials = [process.env.LANHU_COOKIE, process.env.LANHU_DDS_COOKIE].filter(Boolean).flatMap(value => [value, ...value.split(';').flatMap(pair => { const i = pair.indexOf('='); const token = i < 0 ? '' : pair.slice(i + 1).trim(); return token.length >= 8 ? [token] : []; })]);
const noLeaks = value => { const text = JSON.stringify(value); ensure(credentials.every(secret => !text.includes(secret) && !text.includes(JSON.stringify(secret).slice(1, -1))), 'CREDENTIAL_LEAK'); };
const temporary = await mkdtemp(join(tmpdir(), 'lanhu-full-verification-'));
const authentication = loadConfig();
const report = { startedAt: new Date().toISOString(), configuration: { cookieConfigured: true, ddsEnabled: authentication.ddsEnabled, ddsConfigured: Boolean(ddsAuthSource(authentication)), ddsAuthSource: ddsAuthSource(authentication), storage: 'isolated-temporary-directories' }, transports: [], limitations: ['Real project checks cover only designs in the configured authorized project.', 'Mock tests, not live edits, cover added/deleted/modified source nodes, credential expiry, signature expiry, cancellation and quota extremes.', 'No pressure test or independent comparison against the Lanhu inspection panel.'] };
const output = resolve(values.output || `reports/live-all-${report.startedAt.replace(/[:.]/g, '-')}.json`);

async function session(kind, env) {
  const client = new Client({ name: 'lanhu-full-live-verifier', version: '1' });
  if (kind === 'stdio') {
    const transport = new StdioClientTransport({ command: process.execPath, args: [cli], env, stderr: 'pipe' });
    transport.stderr?.resume();
    try { await client.connect(transport); } catch (error) { await client.close().catch(() => {}); throw error; }
    return { client, close: () => client.close() };
  }
  const port = await new Promise((res, rej) => { const server = createNetServer(); server.on('error', rej); server.listen(0, '127.0.0.1', () => { const number = server.address().port; server.close(error => error ? rej(error) : res(number)); }); });
  const child = spawn(process.execPath, [cli, '--transport', 'http'], { env: { ...env, LANHU_PORT: String(port) }, stdio: ['ignore', 'ignore', 'pipe'] });
  const exited = new Promise(resolveExit => child.once('exit', resolveExit));
  const stop = async () => { if (child.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); const timer = setTimeout(() => child.kill('SIGKILL'), 5000); try { await exited; } finally { clearTimeout(timer); } } };
  try {
    await new Promise((res, rej) => { const timer = setTimeout(() => rej(Object.assign(new Error(), { code: 'HTTP_START_TIMEOUT' })), 10000); let log = ''; child.stderr.on('data', data => { log = (log + data.toString()).slice(-4096); if (log.includes(`Lanhu MCP: http://127.0.0.1:${port}/mcp`)) { clearTimeout(timer); res(); } }); child.once('error', error => { clearTimeout(timer); rej(error); }); child.once('exit', () => { clearTimeout(timer); rej(Object.assign(new Error(), { code: 'HTTP_EXITED' })); }); });
    const endpoint = `http://127.0.0.1:${port}/mcp`;
    await client.connect(new StreamableHTTPClientTransport(new URL(endpoint)));
    return { client, endpoint, close: async () => { await client.close().catch(() => {}); await stop(); } };
  } catch (error) { await client.close().catch(() => {}); await stop(); throw error; }
}

async function run(kind) {
  const env = Object.fromEntries(Object.entries({ ...process.env, LANHU_ASSET_DIR: join(temporary, kind, 'assets'), LANHU_COMPONENT_MAP: join(temporary, kind, 'components.json'), LANHU_SNAPSHOT_DIR: join(temporary, kind, 'snapshots') }).filter(([, value]) => typeof value === 'string'));
  const cfg = loadConfig(env), result = { transport: kind, tools: {}, checks: [], availableSource: {} };
  report.transports.push(result);
  let connection, c, selectedUrl, meta, textNode, snapshot, savedAsset, imageBytes;
  const check = async (name, fn) => {
    const start = performance.now();
    try { const summary = await fn() ?? {}; noLeaks(summary); const row = { check: name, status: 'passed', ...summary, durationMs: Math.round(performance.now() - start) }; result.checks.push(row); console.log(JSON.stringify({ transport: kind, ...row })); return true; }
    catch (error) { const row = { check: name, status: 'failed', code: /^[A-Z0-9_]+$/.test(error.code ?? '') ? error.code : 'VERIFICATION_FAILED', durationMs: Math.round(performance.now() - start) }; result.checks.push(row); console.log(JSON.stringify({ transport: kind, ...row })); return false; }
  };
  const call = async (name, args = {}, expectedError) => {
    const fullName = `lanhu_${name}`;
    const response = await c.callTool({ name: fullName, arguments: args }, undefined, { timeout: Math.max(65000, cfg.timeoutMs + 15000) });
    noLeaks(response);
    const data = response.structuredContent ?? JSON.parse(response.content.find(block => block.type === 'text').text);
    if (expectedError) { ensure(response.isError === true && data.code === expectedError, `EXPECTED_${expectedError}`); return { data, response }; }
    ensure(!response.isError, data.code ?? 'TOOL_FAILED');
    result.tools[fullName] = { status: 'passed', calls: (result.tools[fullName]?.calls ?? 0) + 1 };
    return { data, response };
  };
  try {
    connection = await session(kind, env); c = connection.client;
    await check('tool-discovery-and-schema', async () => {
      const { tools } = await c.listTools(); noLeaks(tools);
      ensure(c.getServerVersion()?.version === SERVER_VERSION, 'UNEXPECTED_SERVER_VERSION');
      result.serverVersion = c.getServerVersion().version;
      same(tools.map(tool => tool.name).sort(), toolNames, 'TOOL_NAMES_CHANGED');
      ensure(JSON.stringify(tools).includes('textRuns') && tools.find(t => t.name === 'lanhu_get_design_context'), 'SCHEMA_CHANGED');
      ensure(tools.find(tool => tool.name === 'lanhu_get_design_context').inputSchema.properties.fields.items.enum.includes('textRuns'), 'TEXT_RUNS_ENUM_CHANGED');
      result.definitionsHash = digest(JSON.stringify(canonical(tools)));
      return { count: tools.length };
    });
    const parsed = await call('parse_url', { url: inputUrl });
    await check('url-parse-and-rejection', async () => { await call('parse_url', { url: 'https://example.com/' }, 'INVALID_URL'); return { projectParsed: Boolean(parsed.data.projectId) }; });
    let pages;
    const listed = await check('project-list-pagination', async () => {
      ({ data: pages } = await call('list_pages', { url: inputUrl, limit: 5 }));
      ensure(pages.nodes.length > 0, 'NO_DESIGNS');
      let second = [];
      if (pages.nextCursor) { const next = await call('list_pages', { url: inputUrl, limit: 5, cursor: pages.nextCursor }); ensure(next.data.revision === pages.revision, 'LIST_REVISION_CHANGED'); second = next.data.nodes; ensure(new Set([...pages.nodes, ...second].map(n => n.id)).size === pages.nodes.length + second.length, 'DUPLICATE_PAGE_NODES'); }
      return { total: pages.total, returned: pages.nodes.length + second.length, pages: second.length ? 2 : 1 };
    });
    if (!listed) return;
    const loaded = await check('metadata-and-version-selection', async () => {
      selectedUrl = parsed.data.imageId ? parsed.data.cleanUrl : pages.nodes[0].url;
      ({ data: meta } = await call('get_metadata', { url: selectedUrl, forceRefresh: true }));
      ensure(meta.frames.length > 0, 'NO_FRAMES'); selectedUrl = pin(selectedUrl, meta.version.id);
      const raw = await new LanhuClient(cfg).getDesign(selectedUrl);
      const variants = raw.document.entries.flatMap(entry => entry.node.assets.map(asset => ({ nodeId: entry.node.id, type: asset.type, format: asset.format, ...(asset.fillIndex === undefined ? {} : { fillIndex: asset.fillIndex }) })));
      const reference = parseLanhuUrl(selectedUrl);
      const info = await new LanhuClient(cfg).api('/api/project/image', { project_id: reference.projectId, image_id: reference.imageId, ...(reference.teamId ? { team_id: reference.teamId } : {}), dds_status: 1 });
      result.availableSource = { sourceType: raw.document.sourceType, nodes: raw.document.entries.length, frames: meta.frames.length, nativeVariables: raw.document.capabilities().nativeVariables, nativeComponents: raw.document.capabilities().nativeComponents, nativeAutoLayout: raw.document.capabilities().nativeAutoLayout, dds: raw.dds.available, versions: info.versions.length, assetTypes: [...new Set(variants.map(a => a.type))], assetFormats: [...new Set(variants.map(a => a.format).filter(Boolean))] };
      result.candidates = variants;
      result.history = info.versions.find(version => String(version.id) !== meta.version.id)?.id;
      return { frames: meta.frames.length, nodes: raw.document.entries.length, sourceType: raw.document.sourceType, versionPinned: true };
    });
    if (!loaded) return;
    await check('additional-design-source-formats', async () => {
      const formats = new Map([[meta.sourceType, { format: meta.sourceType, sampled: 1 }]]);
      let sampled = 1;
      for (const candidate of pages.nodes.filter(node => node.url !== selectedUrl && (!parsed.data.imageId || node.id !== parsed.data.imageId)).slice(0, 5)) {
        if (new Set(['figma', 'sketch', 'photoshop']).isSubsetOf(new Set(formats.keys()))) break;
        const value = await call('get_metadata', { url: candidate.url }); sampled++;
        if (formats.has(value.data.sourceType)) continue;
        const pinned = pin(candidate.url, value.data.version.id), root = value.data.frames[0]; ensure(root, 'ADDITIONAL_FORMAT_NO_FRAME');
        const context = await call('get_design_context', { url: pinned, nodeId: root.id, maxDepth: 0, maxNodes: 1, format: 'compact' });
        ensure(context.data.sourceType === value.data.sourceType, 'SOURCE_FORMAT_CHANGED');
        const style = await call('get_node_style', { url: pinned, nodeId: root.id, fields: ['css', 'units'] }); ensure(style.data.style.units.sourceUnit === 'px', 'SOURCE_UNITS_CHANGED');
        const preview = await call('get_screenshot', { url: pinned }); if (preview.data.available) ensure(preview.data.version.id === value.data.version.id && preview.response.content.some(block => block.type === 'image'), 'ADDITIONAL_FORMAT_PREVIEW_INVALID');
        formats.set(value.data.sourceType, { format: value.data.sourceType, frames: value.data.frames.length, previewAvailable: preview.data.available, contextReadable: true, styleReadable: true });
      }
      result.availableSource.additionalFormats = [...formats.keys()];
      return { sampledDesigns: sampled, formats: [...formats.values()], scope: 'Configured design plus at most five designs from the first project page.' };
    });
    await check('permission-probes-and-request-diagnostics', async () => {
      const project = await call('diagnose', { url: inputUrl, recentLimit: 0 }); ensure(project.data.probe.status === 'readable', 'PROJECT_NOT_READABLE');
      const design = await call('diagnose', { url: selectedUrl }); ensure(design.data.probe.sourceReadable === true, 'SOURCE_NOT_READABLE');
      await call('get_node_style', { url: selectedUrl, nodeId: '__full_verification_missing_node__' }, 'NODE_NOT_FOUND');
      const recent = await call('diagnose', {}); const trace = recent.data.observations.recent.find(trace => trace.tool === 'lanhu_get_node_style');
      ensure(trace?.requestId, 'REQUEST_TRACE_MISSING'); const scoped = await call('diagnose', { requestId: trace.requestId }); ensure(scoped.data.observations.recent.length > 0 && scoped.data.observations.recent.every(item => item.requestId === trace.requestId), 'TRACE_FILTER_FAILED');
      return { projectReadable: true, sourceReadable: true, ddsConfigured: design.data.credentialStatus.ddsConfigured, ddsAuthSource: design.data.credentialStatus.ddsAuthSource, dds: design.data.probe.dds, diagnosticFilter: true };
    });
    await check('metadata-pagination-and-cursor-rejection', async () => {
      const args = { url: selectedUrl, nodeId: meta.frames[0].id, maxDepth: 2, maxNodes: 3 }; let cursor, count = 0; const ids = new Set(); let firstCursor;
      do { const page = await call('get_metadata', { ...args, ...(cursor ? { cursor } : {}) }); for (const node of flatten(page.data.tree)) { ensure(!ids.has(node.id), 'DUPLICATE_TREE_NODE'); ids.add(node.id); } cursor = page.data.nextCursor; firstCursor ??= cursor; count++; } while (cursor && count < 3);
      if (firstCursor) await call('get_metadata', { ...args, maxDepth: 3, cursor: firstCursor }, 'INVALID_CURSOR');
      return { pages: count, nodes: ids.size, completelyPaged: !cursor, cursorScopeChecked: Boolean(firstCursor) };
    });
    await check('search-types-text-and-parent', async () => {
      const found = await call('search_nodes', { url: selectedUrl, types: ['textLayer', 'TEXT', 'text'], limit: 2 });
      textNode = found.data.nodes[0];
      if (textNode) { ensure(!textNode.type.includes('REDACTED'), 'LAYER_TYPE_REDACTED'); const query = textNode.text?.slice(0, 3) || textNode.name.slice(0, 3); await call('search_nodes', { url: selectedUrl, query, limit: 2 }); if (textNode.parentId) { const children = await call('search_nodes', { url: selectedUrl, parentId: textNode.parentId, limit: 10 }); ensure(children.data.nodes.every(node => node.parentId === textNode.parentId), 'PARENT_FILTER_FAILED'); } }
      return { textNodes: found.data.total, textLayerFound: Boolean(textNode) };
    });
    const target = () => textNode?.id ?? meta.frames[0].id;
    await check('design-context-budget-and-structure', async () => {
      const context = await call('get_design_context', { url: selectedUrl, nodeId: meta.frames[0].id, format: 'compact', maxDepth: 2, maxNodes: 100, maxBytes: 8192 });
      ensure(Buffer.byteLength(JSON.stringify(context.response)) <= 8192, 'RESPONSE_EXCEEDS_BUDGET'); same(JSON.parse(context.response.content[0].text), context.data, 'MIRRORED_JSON_MISMATCH');
      const focused = await call('get_design_context', { url: selectedUrl, nodeId: target(), maxDepth: 0, maxNodes: 1, format: 'compact' });
      ensure(focused.data.tree[0].id === target(), 'CONTEXT_WRONG_NODE'); if (textNode) ensure(focused.data.tree[0].type === textNode.type, 'CONTEXT_TYPE_CHANGED');
      return { nodes: context.data.nodeCount, responseBytes: Buffer.byteLength(JSON.stringify(context.response)), reducedPageSize: context.data.responseBudget.reducedPageSize, focusedNodeVerified: true };
    });
    await check('single-batch-styles-css-and-rpx', async () => {
      const args = { url: selectedUrl, nodeId: target(), fields: ['css', 'units', 'textRuns'] };
      const px = await call('get_node_style', args), rpx = await call('get_node_style', { ...args, cssUnit: 'rpx' });
      ensure(Object.keys(px.data.style.css).every(key => !key.includes('REDACTED')), 'CSS_PROPERTY_REDACTED');
      if (textNode) ensure(Object.hasOwn(px.data.style.css, 'textAlign'), 'TEXT_ALIGN_MISSING');
      ensure(Math.abs(rpx.data.style.units.scale - 750 / meta.frames[0].width) < 1e-8, 'RPX_SCALE_INCORRECT');
      const a = Number.parseFloat(px.data.style.css.fontSize), b = Number.parseFloat(rpx.data.style.css.fontSize);
      if (Number.isFinite(a) && Number.isFinite(b)) ensure(Math.abs(b - a * rpx.data.style.units.scale) < 0.001, 'RPX_FONT_SIZE_INCORRECT');
      const batch = await call('get_node_styles', { url: selectedUrl, nodeIds: [target(), '__full_verification_missing_node__'], fields: ['css', 'units', 'textRuns'], maxBytes: 8192 });
      ensure(batch.data.results[0].success && batch.data.results[1].error.code === 'NODE_NOT_FOUND', 'BATCH_ERROR_ISOLATION_FAILED'); same(batch.data.results[0].style, px.data.style, 'BATCH_STYLE_MISMATCH');
      return { cssKeys: Object.keys(px.data.style.css).length, scale: rpx.data.style.units.scale, perItemErrorIsolated: true };
    });
    await check('variables-and-export-formats', async () => {
      const formats = {};
      for (const exportFormat of ['structured', 'json', 'css']) { const value = await call('get_variable_defs', { url: selectedUrl, nodeId: target(), exportFormat }); formats[exportFormat] = value.data.variables.available; }
      return { formats, note: 'Native-variable availability is reported separately from extracted tokens.' };
    });
    await check('exact-version-screenshot-and-node-unavailability', async () => {
      const shot = await call('get_screenshot', { url: selectedUrl });
      if (!shot.data.available) return { status: 'unavailable', reason: 'Selected version has no preview.' };
      ensure(shot.data.version.id === meta.version.id, 'SCREENSHOT_VERSION_CHANGED'); const image = shot.response.content.find(block => block.type === 'image'); ensure(image, 'MCP_IMAGE_MISSING'); imageBytes = Buffer.from(image.data, 'base64'); ensure(imageBytes.length === shot.data.bytes, 'IMAGE_BYTE_COUNT_MISMATCH');
      let missingNodePreview;
      if (textNode) { const node = await call('get_screenshot', { url: selectedUrl, nodeId: textNode.id }); if (!node.data.available) { ensure(!node.response.content.some(block => block.type === 'image'), 'NODE_SCREENSHOT_SUBSTITUTED'); missingNodePreview = true; } }
      return { bytes: imageBytes.length, mimeType: image.mimeType, exactVersion: true, missingNodePreview };
    });
    await check('assets-batch-existing-variants-and-failure-isolation', async () => {
      const request = imageBytes ? [{ type: 'file' }] : [];
      const raster = result.candidates.find(asset => asset.type === 'slice' && !/svg/i.test(asset.format ?? '')) ?? result.candidates[0];
      const vector = result.candidates.find(asset => /svg/i.test(asset.format ?? ''));
      if (raster) request.push(raster); if (vector && vector !== raster) request.push(vector);
      request.push({ nodeId: '__full_verification_missing_node__', type: 'image' });
      const downloaded = await call('download_assets', { url: selectedUrl, assets: request });
      const items = downloaded.data.results; ensure(items.at(-1).success === false && items.at(-1).error.code === 'NODE_NOT_FOUND', 'ASSET_FAILURE_ISOLATION_FAILED');
      const successes = items.filter(item => item.success); savedAsset = successes[0];
      if (imageBytes) ensure(items[0].success && items[0].versionId === meta.version.id, 'FILE_PREVIEW_DOWNLOAD_FAILED');
      result.downloaded = successes;
      return { status: successes.length ? 'passed' : 'unavailable', successful: successes.length, failedItems: items.filter(item => !item.success).length, sourceVariantRequests: request.length - (imageBytes ? 2 : 1), svgAvailable: Boolean(vector), itemFailureCodes: items.filter(item => !item.success).map(item => item.error.code) };
    });
    await check('explicit-png-matches-existing-default-exports', async () => {
      const originals = (result.downloaded ?? []).filter(asset => asset.mimeType === 'image/png').slice(0, 2);
      if (!originals.length) return { status: 'unavailable', reason: 'No existing PNG in the selected sample.' };
      const explicit = await call('download_assets', { url: selectedUrl, assets: originals.map(asset => ({ ...(asset.type === 'file' ? {} : { nodeId: asset.nodeId }), type: asset.type, format: 'png' })) });
      for (let i = 0; i < originals.length; i++) {
        const item = explicit.data.results[i]; ensure(item.success && item.mimeType === 'image/png', 'EXPLICIT_PNG_DOWNLOAD_FAILED');
        ensure(item.id === originals[i].id && item.bytes === originals[i].bytes, 'EXPLICIT_PNG_CHANGED_EXISTING_ASSET');
      }
      return { existingPngs: originals.length, explicitFormatAccepted: true, sourceAssetIdsAndBytesUnchanged: true };
    });
    await check('asset-images-svg-resources-and-complete-byte-hash', async () => {
      if (!savedAsset) return { status: 'unavailable', reason: 'No downloadable asset in sample.' };
      for (const saved of result.downloaded) {
        const auto = await call('read_asset', { assetId: saved.id });
        const chunks = []; let offset = 0;
        do { const chunk = await call('read_asset', { assetId: saved.id, format: 'base64', offset, length: 65536 }); ensure(chunk.data.offset === offset, 'WRONG_BYTE_OFFSET'); chunks.push(Buffer.from(chunk.data.data, 'base64')); if (chunk.data.nextOffset === null) break; ensure(chunk.data.nextOffset > offset, 'BYTE_CURSOR_NOT_ADVANCING'); offset = chunk.data.nextOffset; } while (true);
        const bytes = Buffer.concat(chunks); ensure(bytes.length === saved.bytes, 'ASSET_BYTE_COUNT_MISMATCH');
        const inline = auto.response.content.find(block => block.type === 'image');
        if (inline) ensure(digest(Buffer.from(inline.data, 'base64')) === digest(bytes), 'INLINE_ASSET_HASH_MISMATCH');
        if (saved.type === 'file' && imageBytes) ensure(digest(bytes) === digest(imageBytes), 'SCREENSHOT_ASSET_HASH_MISMATCH');
        if (saved.mimeType === 'image/svg+xml') ensure(auto.response.content.some(block => block.type === 'text' && block.text.includes('<svg')), 'SVG_TEXT_MISSING');
        const resource = await c.readResource({ uri: saved.uri }); noLeaks(resource);
        if (cfg.resourceMode === 'blob') ensure(digest(Buffer.from(resource.contents[0].blob, 'base64')) === digest(bytes), 'RESOURCE_BLOB_HASH_MISMATCH');
        else if (saved.mimeType !== 'image/svg+xml') ensure(JSON.parse(resource.contents[0].text).readTool.name === 'lanhu_read_asset', 'RESOURCE_METADATA_INVALID');
      }
      ensure((await c.listResourceTemplates()).resourceTemplates.some(template => template.uriTemplate === 'lanhu://assets/{id}'), 'RESOURCE_TEMPLATE_MISSING');
      await call('read_asset', { assetId: randomUUID() }, 'RESOURCE_NOT_FOUND');
      return { assets: result.downloaded.length, completeFileHashesMatched: true, resourceMode: cfg.resourceMode };
    });
    await check('component-map-write-read-and-context', async () => {
      ensure((await call('get_component_map', { url: selectedUrl })).data.mappings.length === 0, 'STORAGE_NOT_ISOLATED');
      await call('set_component_map', { url: selectedUrl, mappings: [{ nodeId: target(), componentName: 'VerificationOnly', importPath: '@/VerificationOnly', framework: 'react' }] });
      ensure((await call('get_component_map', { url: selectedUrl })).data.mappings.some(map => map.nodeId === target()), 'MAPPING_WRITE_FAILED');
      const context = await call('get_design_context', { url: selectedUrl, nodeId: target(), maxDepth: 0, maxNodes: 1, format: 'compact' }); ensure(context.data.componentMappings?.some(map => map.component.componentName === 'VerificationOnly'), 'MAPPING_NOT_IN_CONTEXT');
      return { writtenAndRead: true, contextUsesMapping: true, storageIsolated: true };
    });
    await check('optional-binary-resource-mode', async () => {
      if (!savedAsset) return { status: 'unavailable', reason: 'No saved asset.' };
      const binary = await session(kind, { ...env, LANHU_RESOURCE_MODE: 'blob' });
      try {
        const resource = await binary.client.readResource({ uri: savedAsset.uri }); noLeaks(resource);
        ensure(typeof resource.contents[0].blob === 'string', 'BINARY_RESOURCE_MISSING');
        const bytes = Buffer.from(resource.contents[0].blob, 'base64'); ensure(bytes.length === savedAsset.bytes, 'BINARY_RESOURCE_SIZE_MISMATCH');
        if (imageBytes && savedAsset.type === 'file') ensure(digest(bytes) === digest(imageBytes), 'BINARY_RESOURCE_HASH_MISMATCH');
        return { configuredModeAlsoTested: 'blob', bytes: bytes.length, officialClientDecoded: true };
      } finally { await binary.close(); }
    });
    await check('snapshot-save-list-and-current-diff', async () => {
      ({ data: snapshot } = await call('save_snapshot', { url: selectedUrl, label: 'Isolated full verification' }));
      const listed = await call('list_snapshots', { url: selectedUrl }); ensure(listed.data.snapshots.some(item => item.id === snapshot.id), 'SNAPSHOT_NOT_LISTED');
      const diff = await call('diff', { url: selectedUrl, snapshotId: snapshot.id, forceRefresh: true }); ensure(diff.data.totalChanges === 0 && diff.data.variablesChanged === false, 'SAME_VERSION_DIFF_NOT_EMPTY');
      return { nodes: snapshot.nodes, bytes: snapshot.bytes, currentChanges: diff.data.totalChanges };
    });
    await check('historical-version-and-real-version-diff', async () => {
      if (!result.history) return { status: 'unavailable', reason: 'No second accessible version in selected design metadata.' };
      const oldUrl = pin(selectedUrl, String(result.history));
      const old = await call('get_metadata', { url: oldUrl }); ensure(old.data.version.id === String(result.history), 'HISTORICAL_VERSION_NOT_SELECTED');
      const baseline = await call('save_snapshot', { url: oldUrl, label: 'Historical version verification' });
      const diff = await call('diff', { url: selectedUrl, snapshotId: baseline.data.id, limit: 5, includeContext: false });
      return { exactVersion: true, totalChanges: diff.data.totalChanges, returnedChanges: diff.data.changes.length, observedChangeKinds: [...new Set(diff.data.changes.map(change => change.kind))], observedModifiedFields: [...new Set(diff.data.changes.flatMap(change => Object.keys(change).filter(key => (key.endsWith('Changed') || key === 'moved') && change[key] === true)))], note: 'Historical data comparison; no online design changes.' };
    });
    await check('cache-clear-and-persistent-data', async () => {
      await call('clear_cache'); const fresh = await call('get_metadata', { url: selectedUrl }); ensure(fresh.data.version.id === meta.version.id, 'VERSION_CHANGED_AFTER_CLEAR');
      if (savedAsset) await call('read_asset', { assetId: savedAsset.id, format: 'base64', length: 16 });
      if (snapshot) ensure((await call('list_snapshots', { url: selectedUrl })).data.snapshots.some(item => item.id === snapshot.id), 'CACHE_CLEAR_LOST_SNAPSHOT');
      return { cacheCleared: true, revisionUnchanged: fresh.data.version.contentHash === meta.version.contentHash };
    });
    await check('process-restart-persistence-and-mapping-replacement', async () => {
      await connection.close(); connection = await session(kind, env); c = connection.client;
      if (savedAsset) await call('read_asset', { assetId: savedAsset.id, format: 'base64', length: 16 });
      if (snapshot) ensure((await call('list_snapshots', { url: selectedUrl })).data.snapshots.some(item => item.id === snapshot.id), 'RESTART_LOST_SNAPSHOT');
      ensure((await call('get_component_map', { url: selectedUrl })).data.mappings.some(map => map.nodeId === target()), 'RESTART_LOST_MAPPING');
      await call('set_component_map', { url: selectedUrl, mappings: [], replace: true }); ensure((await call('get_component_map', { url: selectedUrl })).data.mappings.length === 0, 'MAPPING_REPLACE_FAILED');
      return { restarted: true, assetsRetained: Boolean(savedAsset), snapshotsRetained: Boolean(snapshot), mappingsRetainedAndCleared: true };
    });
    await check('cleanup-expired-assets-orphans-and-unrelated-file', async () => {
      await mkdir(cfg.assetDir, { recursive: true }); const keep = join(cfg.assetDir, 'verification-notes.txt'), orphan = join(cfg.assetDir, `${digest('verification orphan')}.bin`);
      await writeFile(keep, 'keep'); await writeFile(orphan, 'verification orphan');
      const index = join(cfg.assetDir, '.index'); await mkdir(index, { recursive: true });
      for (const file of await readdir(index)) if (/^[0-9a-f-]{36}\.json$/.test(file)) { const path = join(index, file), record = JSON.parse(await readFile(path, 'utf8')); record.expiresAt = 1; await writeFile(path, JSON.stringify(record)); }
      const cleaned = await call('cleanup_assets'); ensure(cleaned.data.records === 0 && cleaned.data.bytes === 0, 'EXPIRED_ASSETS_REMAIN'); ensure(await absent(orphan), 'ORPHAN_BLOB_REMAINS'); ensure((await readFile(keep, 'utf8')) === 'keep', 'UNRELATED_FILE_REMOVED');
      if (savedAsset) await call('read_asset', { assetId: savedAsset.id }, 'RESOURCE_NOT_FOUND');
      return { expiredRecordsRemoved: true, orphanRemoved: true, unrelatedFileRetained: true, storageIsolated: true };
    });
    if (kind === 'http') await check('http-host-origin-and-method-guards', async () => {
      for (const method of ['GET', 'DELETE']) ensure((await fetch(connection.endpoint, { method })).status === 405, 'HTTP_METHOD_GUARD_FAILED');
      ensure((await fetch(connection.endpoint, { method: 'POST', headers: { Origin: 'https://example.com' } })).status === 403, 'HTTP_ORIGIN_GUARD_FAILED');
      const status = await new Promise((res, rej) => { const request = httpRequest(connection.endpoint, { method: 'POST', headers: { Host: 'example.com' } }, response => { response.resume(); res(response.statusCode); }); request.on('error', rej); request.end('{}'); }); ensure(status === 403, 'HTTP_HOST_GUARD_FAILED'); return { host: true, origin: true, methods: true };
    });
  } catch (error) { result.checks.push({ check: 'session-or-prerequisite', status: 'failed', code: /^[A-Z0-9_]+$/.test(error.code ?? '') ? error.code : 'CLIENT_ERROR' }); }
  finally {
    await connection?.close().catch(() => {});
    delete result.candidates; delete result.history; delete result.downloaded;
    for (const name of toolNames) result.tools[name] ??= { status: 'not-executed', calls: 0 };
    result.passedTools = Object.values(result.tools).filter(tool => tool.status === 'passed').length;
    result.ok = result.passedTools === toolNames.length && result.checks.every(row => row.status !== 'failed');
  }
}

try {
  for (const kind of ['stdio', 'http']) await run(kind);
  report.definitionsEquivalent = report.transports.length === 2 && report.transports[0].definitionsHash === report.transports[1].definitionsHash;
  report.ok = report.definitionsEquivalent && report.transports.every(result => result.ok);
} catch { report.ok = false; report.error = 'VERIFIER_FAILED'; }
finally { await rm(temporary, { recursive: true, force: true }); }
report.finishedAt = new Date().toISOString(); report.temporaryStorageRemoved = true;
noLeaks(report);
await mkdir(resolve(output, '..'), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2), { mode: 0o600 });
const lines = ['# 蓝湖 MCP 全功能真实项目复测', '', `时间：${report.startedAt}`, '', `结果：${report.ok ? '全部 19 个工具在两种传输下均成功执行；具体可用字段以覆盖记录为准。' : '存在失败或未执行项，不能判定全部通过。'}`, '', `DDS：${report.configuration.ddsEnabled ? `认证来源 ${report.configuration.ddsAuthSource ?? '未配置'}；实际可用状态见各传输记录` : 'LANHU_DDS_ENABLED=false，未请求 DDS'}`, '', '所有状态写入、过期与清理测试使用隔离临时目录，测试结束后已删除。', '', '| 传输 | 工具 | 状态 | 成功调用次数 |', '| --- | --- | --- | --- |'];
for (const transport of report.transports) for (const name of toolNames) lines.push(`| ${transport.transport} | ${name} | ${transport.tools[name].status} | ${transport.tools[name].calls} |`);
for (const transport of report.transports) { lines.push('', `## ${transport.transport} 详细检查`, '', '```json', JSON.stringify({ availableSource: transport.availableSource, checks: transport.checks }, null, 2), '```'); }
lines.push('', '## 限制', '', ...report.limitations.map(note => `- ${note}`), '', '合成格式、异常和资源边界的自动化结果单独记录，不冒充真实项目实测。');
const markdown = output.replace(/\.json$/i, '') + '.md';
await writeFile(markdown, lines.join('\n') + '\n', { mode: 0o600 });
console.log(JSON.stringify({ ok: report.ok, transports: report.transports.map(result => ({ transport: result.transport, passedTools: result.passedTools, failedChecks: result.checks.filter(row => row.status === 'failed').length })), definitionsEquivalent: report.definitionsEquivalent, report: output, markdown }));
if (!report.ok) process.exitCode = 1;
