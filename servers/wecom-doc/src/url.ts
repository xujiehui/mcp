import { WecomError } from './errors.js';

export function documentUrl(value: string): string {
  let url: URL;
  try { url = new URL(value); } catch { throw new WecomError('UNSUPPORTED_URL', '请提供有效的企业微信文档 HTTPS 链接。'); }
  if (url.protocol !== 'https:' || url.hostname !== 'doc.weixin.qq.com' || url.port || url.username || url.password)
    throw new WecomError('UNSUPPORTED_URL', '首版仅支持 https://doc.weixin.qq.com 的文档链接。');
  if (/^\/(?:sheet|smartsheet|slide|form|mind|board)(?:\/|$)/i.test(url.pathname))
    throw new WecomError('UNSUPPORTED_DOCUMENT_TYPE', '首版仅读取普通文档，不支持表格、演示或收集表。');
  if (!/^\/doc\/.+/i.test(url.pathname))
    throw new WecomError('UNSUPPORTED_URL', '请提供包含 /doc/ 的普通文档链接。');
  return url.href;
}
