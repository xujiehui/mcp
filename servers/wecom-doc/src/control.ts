import { createServer, request, type Server } from 'node:http';
import { chmod, lstat, mkdir, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { ZodError } from 'zod';
import { controlSchema, type ControlRequest } from './login.js';
import { WecomError } from './errors.js';

export interface LoginController { control(input: ControlRequest): Promise<Record<string, unknown>>; }
export async function startControlSocket(path: string, controller: LoginController): Promise<Server> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const existing = await lstat(path).catch(() => undefined);
  if (existing) {
    if (!existing.isSocket()) throw new WecomError('CONFIG_ERROR', '控制通道路径已被其他文件占用。');
    // Never unlink the socket of a running instance using the same profile.
    const alive = await new Promise<boolean>(resolve => {
      const probe = request({ socketPath: path, path: '/', method: 'GET', timeout: 1000 }, response => { response.resume(); resolve(true); });
      probe.on('timeout', () => { probe.destroy(); resolve(true); });
      probe.on('error', (error: NodeJS.ErrnoException) => resolve(error.code !== 'ECONNREFUSED' && error.code !== 'ENOENT'));
      probe.end();
    });
    if (alive) throw new WecomError('CONFIG_ERROR', '控制通道已被其他服务占用。');
    await unlink(path).catch(() => {});
  }
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json');
    if (req.method !== 'POST' || req.url !== '/') { res.writeHead(405).end('{}'); return; }
    try {
      const chunks: Buffer[] = []; let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 20000) throw new WecomError('INVALID_ARGUMENT', '控制请求过大。');
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks).toString('utf8');
      const input = controlSchema.parse(JSON.parse(body));
      res.end(JSON.stringify(await controller.control(input)));
    } catch (error) {
      const failure = error instanceof WecomError ? error : error instanceof ZodError || error instanceof SyntaxError
        ? new WecomError('INVALID_ARGUMENT', '登录操作参数无效。') : new WecomError('LOGIN_CONTROL_FAILED', '浏览器操作失败，请刷新画面或重新登录。');
      res.statusCode = failure.code === 'INVALID_ARGUMENT' ? 400 : 409;
      res.end(JSON.stringify(failure.toJSON()));
    }
  });
  server.requestTimeout = 30000;
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(path, resolve); });
  await chmod(path, 0o600);
  return server;
}

export function sendControl(path: string, input: unknown): Promise<Record<string, unknown>> {
  const body = JSON.stringify(controlSchema.parse(input));
  return new Promise((resolve, reject) => {
    const req = request({ socketPath: path, path: '/', method: 'POST', timeout: 30000, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, res => {
      let result = '';
      const decoder = new StringDecoder('utf8');
      res.on('data', chunk => {
        result += decoder.write(chunk);
        if (result.length > 3 * 1024 * 1024) { res.destroy(); reject(new WecomError('LOGIN_CONTROL_FAILED', '控制响应过大。')); }
      });
      res.on('error', () => reject(new WecomError('LOGIN_CONTROL_FAILED', '控制通道已断开。')));
      res.on('end', () => {
        result += decoder.end();
        try { resolve(JSON.parse(result)); } catch { reject(new WecomError('LOGIN_CONTROL_FAILED', '控制通道响应无效。')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => reject(new WecomError('LOGIN_CONTROL_FAILED', '无法连接登录控制通道，请检查服务状态。')));
    req.end(body);
  });
}
