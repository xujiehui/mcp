import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { WecomError } from './errors.js';

export interface Config {
  profileDir: string; port: number; headless: boolean; timeoutMs: number;
  executablePath?: string; noSandbox: boolean;
  controlSocket?: string;
}
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const integer = (key: string, fallback: number, min: number, max: number) => {
    const raw = env[key]?.trim();
    const value = raw ? Number(raw) : fallback;
    if ((raw && !/^\d+$/.test(raw)) || !Number.isSafeInteger(value) || value < min || value > max)
      throw new WecomError('CONFIG_ERROR', `${key} 配置无效。`);
    return value;
  };
  const boolean = (key: string, fallback: boolean) => {
    const value = env[key]?.trim();
    if (!value) return fallback;
    if (!['true', 'false'].includes(value)) throw new WecomError('CONFIG_ERROR', `${key} 必须为 true 或 false。`);
    return value === 'true';
  };
  const profileDir = env.WECOM_DOC_PROFILE_DIR?.trim() || join(homedir(), '.wecom-doc-mcp', 'profile');
  const executablePath = env.WECOM_DOC_BROWSER_EXECUTABLE?.trim() || undefined;
  const controlSocket = env.WECOM_DOC_CONTROL_SOCKET?.trim() || undefined;
  if (!isAbsolute(profileDir) || (executablePath && !isAbsolute(executablePath)) || (controlSocket && !isAbsolute(controlSocket)))
    throw new WecomError('CONFIG_ERROR', '浏览器目录和可执行文件须使用绝对路径。');
  return {
    profileDir, executablePath, controlSocket, port: integer('WECOM_DOC_PORT', 3337, 1, 65535),
    timeoutMs: integer('WECOM_DOC_TIMEOUT_MS', 60000, 1000, 300000),
    headless: boolean('WECOM_DOC_HEADLESS', true), noSandbox: boolean('WECOM_DOC_NO_SANDBOX', false),
  };
}
