#!/usr/bin/env node
import { config as dotenv } from 'dotenv';
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

/** Read authorized source data. Optional downloads and snapshots only write local storage. */
export async function verify(client, inputUrl, download = false) {
  const steps = [];
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name: `lanhu_${name}`, arguments: args });
    if (result.isError) { const error = new Error('Verification tool failed.'); error.code = result.structuredContent?.code ?? 'TOOL_FAILED'; throw error; }
    return { data: result.structuredContent, result };
  };
  let stage = 'parse_url';
  try {
    const { data: ref } = await call('parse_url', { url: inputUrl });
    steps.push({ step: stage, status: 'passed' });
    stage = 'list_pages';
    const { data: pages } = await call('list_pages', { url: inputUrl, limit: 100 });
    steps.push({ step: stage, status: 'passed', returned: pages.nodes.length, truncated: pages.truncated });
    const url = ref.imageId ? ref.cleanUrl : pages.nodes[0]?.url;
    if (!url) throw Object.assign(new Error('No accessible design.'), { code: 'DESIGN_REQUIRED' });
    stage = 'get_metadata';
    const { data: meta } = await call('get_metadata', { url, forceRefresh: true });
    const nodeId = meta.frames[0]?.id;
    if (!nodeId) throw Object.assign(new Error('No frames.'), { code: 'NO_FRAMES' });
    steps.push({ step: stage, status: 'passed', frames: meta.frames.length, sourceType: meta.sourceType });
    stage = 'get_design_context';
    const { data: context } = await call('get_design_context', { url, nodeId, format: 'compact' });
    steps.push({ step: stage, status: 'passed', nodes: context.nodeCount, truncated: context.truncated });
    stage = 'get_node_styles';
    const { data: found } = await call('search_nodes', { url, nodeId, parentId: nodeId, limit: 1 });
    const target = found.nodes[0]?.id ?? nodeId;
    const { data: styles } = await call('get_node_styles', { url, nodeIds: [target], fields: ['css', 'units'] });
    if (!styles.results[0]?.success) throw Object.assign(new Error('Style unavailable.'), { code: 'STYLE_UNAVAILABLE' });
    steps.push({ step: stage, status: 'passed', returned: styles.results.length });
    stage = 'get_variable_defs';
    const { data: variables } = await call('get_variable_defs', { url, nodeId });
    steps.push({ step: stage, status: 'passed', nativeAvailable: variables.variables.available });
    stage = 'get_screenshot';
    const { data: shot, result: imageResult } = await call('get_screenshot', { url });
    if (shot.available && !imageResult.content.some(item => item.type === 'image')) throw Object.assign(new Error('No MCP image.'), { code: 'INVALID_IMAGE_RESULT' });
    steps.push({ step: stage, status: shot.available ? 'passed' : 'unavailable', bytes: shot.bytes ?? 0 });
    stage = 'download_assets';
    if (download) {
      const asset = context.assets?.find(a => a.variants?.length);
      const variant = asset?.variants[0];
      if (!asset) steps.push({ step: stage, status: 'unavailable' });
      else {
        const { data: downloads } = await call('download_assets', { url, assets: [{ nodeId: asset.nodeId, type: variant.type, format: variant.format, ...(variant.fillIndex != null ? { fillIndex: variant.fillIndex } : {}) }] });
        const saved = downloads.results[0];
        if (!saved.success) throw Object.assign(new Error('Download failed.'), { code: saved.error?.code ?? 'ASSET_FAILED' });
        const { data: read } = await call('read_asset', { assetId: saved.id, format: 'base64', length: 65536 });
        if (Buffer.from(read.data, 'base64').length !== Math.min(65536, read.bytes)) throw Object.assign(new Error('Invalid byte segment.'), { code: 'INVALID_ASSET_READ' });
        steps.push({ step: stage, status: 'passed', bytes: saved.bytes });
      }
    } else steps.push({ step: stage, status: 'not-requested', hint: 'Use --download to verify existing asset download and byte reading.' });
    stage = 'snapshot_diff';
    const { data: snapshot } = await call('save_snapshot', { url, label: 'Live verification' });
    const { data: diff } = await call('diff', { url, snapshotId: snapshot.id, forceRefresh: true });
    steps.push({ step: stage, status: 'passed', changes: diff.totalChanges });
    return { ok: true, realSourceVerified: true, steps, note: 'Only this authorized design and its available source fields were verified. This does not validate every upstream format.' };
  } catch (error) { return { ok: false, realSourceVerified: false, steps: [...steps, { step: stage, status: 'failed', code: error.code ?? 'CLIENT_ERROR' }] }; }
}
async function main() {
  dotenv({ quiet: true, path: process.env.DOTENV_CONFIG_PATH || '.env' });
  const { values, positionals } = parseArgs({ options: { download: { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h' } }, allowPositionals: true });
  if (values.help) { console.log('npm run verify:live -- [Lanhu URL] [--download]\nURL can also be configured as LANHU_VERIFY_URL. Cookie is loaded locally. Saves a local snapshot; --download also writes local assets.'); return; }
  const url = positionals[0] || process.env.LANHU_VERIFY_URL;
  if (!url) { console.error('Configure LANHU_VERIFY_URL locally or supply a complete design URL.'); process.exitCode = 1; return; }
  const client = new Client({ name: 'lanhu-live-verifier', version: '0.1.0' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../dist/cli.js', import.meta.url))], env: process.env, stderr: 'pipe' }));
    const report = await verify(client, url, values.download); console.log(JSON.stringify(report, null, 2)); if (!report.ok) process.exitCode = 1;
  } catch { console.error('Unable to run verifier. Build first and check the local configuration.'); process.exitCode = 1; }
  finally { await client.close(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch(() => { console.error('Invalid verification arguments.'); process.exitCode = 1; });
