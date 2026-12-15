#!/usr/bin/env node
import { config as dotenv } from 'dotenv';
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig } from './config.js';
import { BrowserReader, launchProfile } from './browser.js';
import { WecomService } from './service.js';
import { createServer, VERSION } from './server.js';
import { createHttpApp } from './http.js';
import { documentUrl } from './url.js';
import { WecomError } from './errors.js';
import { startControlSocket } from './control.js';

dotenv({ quiet: true, path: process.env.DOTENV_CONFIG_PATH || '.env' });
async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    transport: { type: 'string', default: 'stdio' }, url: { type: 'string' },
    help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
  } });
  if (values.help) {
    console.log('wecom-doc-mcp [--transport stdio|http]\nwecom-doc-mcp login [--url https://doc.weixin.qq.com/doc/...]\nHTTP: http://127.0.0.1:3336/mcp (WECOM_DOC_PORT 可覆盖)\n先运行 npx playwright install chromium，再运行 login 手动扫码登录。\n环境变量说明见 .env.example。'); return;
  }
  if (values.version) { console.log(VERSION); return; }
  if (positionals.length > 1 || (positionals.length && positionals[0] !== 'login') || !['stdio', 'http'].includes(values.transport!))
    throw new WecomError('INVALID_ARGUMENT', '命令无效，请使用 --help 查看用法。');
  const config = loadConfig();
  if (positionals[0] === 'login') {
    if (!process.stdin.isTTY) throw new WecomError('INVALID_ARGUMENT', '请在本机交互式终端运行 login。');
    const url = values.url ? documentUrl(values.url) : 'https://doc.weixin.qq.com/';
    const browser = await launchProfile(config, false);
    const stop = () => { void browser.close(); };
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
    const terminal = createInterface({ input: process.stdin, output: process.stderr });
    browser.once('close', () => terminal.close());
    try {
      const page = browser.pages()[0] || await browser.newPage();
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: config.timeoutMs });
      await terminal.question('请在浏览器中扫码登录，确认文档可访问后，回到这里按 Enter 保存并关闭浏览器。\n');
      console.error('登录流程结束。登录态是否有效将在首次读取文档时检测。');
    } finally {
      terminal.close(); await browser.close(); process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop);
    }
    return;
  }
  if (values.url) throw new WecomError('INVALID_ARGUMENT', '--url 仅用于 login 命令。');
  const reader = new BrowserReader(config);
  const service = new WecomService(reader);
  const control = config.controlSocket ? await startControlSocket(config.controlSocket, reader) : undefined;
  const closeService = async () => {
    control?.close(); control?.closeAllConnections();
    await service.close();
  };
  if (values.transport === 'stdio') {
    const server = createServer(service);
    const transport = new StdioServerTransport();
    let stopped = false;
    const stop = async () => { if (stopped) return; stopped = true; await server.close().catch(() => {}); await closeService(); };
    transport.onclose = () => { void stop(); };
    process.stdin.once('end', () => { void stop(); });
    process.stdin.once('error', () => { void stop(); });
    await server.connect(transport);
    process.once('SIGINT', () => { void stop(); }); process.once('SIGTERM', () => { void stop(); });
  } else {
    const listener = createHttpApp(service).listen(config.port, '127.0.0.1', () => console.error(`WeCom Doc MCP: http://127.0.0.1:${config.port}/mcp`));
    listener.on('error', () => { console.error('无法启动本机 HTTP 服务，请检查 WECOM_DOC_PORT。'); process.exitCode = 1; void closeService(); });
    const stop = () => { listener.close(); listener.closeAllConnections(); void closeService(); };
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
  }
}
main().catch(error => {
  console.error(error instanceof WecomError ? `${error.code}: ${error.message}` : '企业微信文档 MCP 启动失败，请检查配置、浏览器和网络。');
  process.exitCode = 1;
});
