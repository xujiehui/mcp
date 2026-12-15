#!/usr/bin/env node
// Used exclusively by the hosting runner's fixed docker exec command.
import { sendControl } from './control.js';
try {
  const chunks: Buffer[] = []; let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > 20000) throw new Error('oversize');
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks).toString('utf8');
  const path = process.env.WECOM_DOC_CONTROL_SOCKET;
  if (!path) throw new Error('disabled');
  console.log(JSON.stringify(await sendControl(path, JSON.parse(body))));
} catch {
  console.log(JSON.stringify({ ok: false, code: 'LOGIN_CONTROL_FAILED', message: '无法连接登录窗口，请确认服务已经启动并使用最新浏览器镜像。' }));
  process.exitCode = 1;
}
