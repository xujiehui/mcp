#!/usr/bin/env node
import { config as dotenv } from 'dotenv';
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig } from './config.js';
import { ZentaoClient } from './client.js';
import { createServer } from './server.js';
import { createHttpApp } from './http.js';
import { VERSION } from './version.js';

dotenv({ quiet: true, path: process.env.DOTENV_CONFIG_PATH || '.env' });

async function main() {
  const { values } = parseArgs({ options: { transport: { type: 'string', default: 'stdio' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } });
  if (values.help) { console.log('zentao-mcp [--transport stdio|http]\nHTTP: http://127.0.0.1:3335/mcp (ZENTAO_PORT overrides port)\nConfig: ZENTAO_BASE_URL; ZENTAO_COOKIE, ZENTAO_TOKEN or ZENTAO_ACCOUNT + ZENTAO_PASSWORD.'); return; }
  if (values.version) { console.log(VERSION); return; }
  if (!['stdio', 'http'].includes(values.transport!)) throw new Error('Invalid transport.');
  const config = loadConfig();
  const client = new ZentaoClient(config);
  if (values.transport === 'stdio') {
    const server = createServer(client);
    await server.connect(new StdioServerTransport());
    const stop = () => { void server.close().finally(() => process.exit(0)); };
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
  } else {
    const listener = createHttpApp(client).listen(config.port, '127.0.0.1', () => console.error(`ZenTao MCP: http://127.0.0.1:${config.port}/mcp`));
    listener.on('error', () => { console.error('无法启动本机 HTTP 服务，请检查 ZENTAO_PORT。'); process.exitCode = 1; });
    const stop = () => { listener.close(() => process.exit(0)); listener.closeAllConnections(); };
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
  }
}
main().catch(() => { console.error('禅道 MCP 启动失败。请检查命令参数、ZENTAO_BASE_URL 和本地环境配置。'); process.exitCode = 1; });
