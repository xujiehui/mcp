import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { config as dotenv } from 'dotenv';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

dotenv({ quiet: true, path: process.env.DOTENV_CONFIG_PATH || '.env' });
const client = new Client({ name: 'zentao-live-verification', version: '0.1.0' });
const report = {
  server: 'zentao-mcp',
  instanceVersion: process.env.ZENTAO_VERIFY_VERSION || null,
  versionSource: process.env.ZENTAO_VERIFY_VERSION ? 'operator-reported' : 'not-provided',
  checks: [],
};
async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error('Tool failed.');
  report.checks.push({ tool: name, ok: true });
  return result.structuredContent;
}
try {
  const { values } = parseArgs({ options: {
    help: { type: 'boolean', short: 'h' }, 'write-task': { type: 'boolean', default: false },
    'test-project-id': { type: 'string' }, 'execution-id': { type: 'string' }, 'assigned-to': { type: 'string' },
    'start-date': { type: 'string' }, 'deadline': { type: 'string' },
  } });
  if (values.help) {
    console.log('默认只读：npm run verify:live\n可选测试任务创建：--write-task --test-project-id N --execution-id N --assigned-to ACCOUNT --start-date YYYY-MM-DD --deadline YYYY-MM-DD\nZENTAO_VERIFY_VERSION 填写实际实例版本用于报告。创建的测试任务会保留，不会自动删除。');
  } else {
    if (!process.env.ZENTAO_BASE_URL) throw new Error('Missing base URL.');
    const scopeOptions = ['test-project-id', 'execution-id', 'assigned-to', 'start-date', 'deadline'];
    if (!values['write-task'] && scopeOptions.some(key => values[key])) throw new Error('Scope options require --write-task.');
    if (values['write-task']) {
      if (scopeOptions.some(key => !values[key])) throw new Error('Explicit test scope and task dates are required.');
      for (const key of ['test-project-id', 'execution-id']) if (!/^[1-9]\d*$/.test(values[key]) || !Number.isSafeInteger(Number(values[key]))) throw new Error('Invalid scope ID.');
    }
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../dist/cli.js', import.meta.url))], env: process.env, stderr: 'inherit' }));
    const tools = await client.listTools();
    if (!tools.tools.some(t => t.name === 'zentao_diagnose')) throw new Error('Missing tools.');
    report.checks.push({ check: 'tools/list', count: tools.tools.length, ok: true });
    await call('zentao_diagnose');
    await call('zentao_list_products', { limit: 1 });
    if (values['write-task']) {
      const projectId = Number(values['test-project-id']);
      const executionId = Number(values['execution-id']);
      await call('zentao_get_project', { id: projectId });
      const execution = await call('zentao_get_execution', { id: executionId });
      const owner = typeof execution.project === 'object' ? execution.project?.id : execution.project;
      if (Number(owner) !== projectId) throw new Error('Execution does not belong to the explicitly selected test project.');
      const created = await call('zentao_create_task', {
        executionId, name: `[MCP 验证] ${new Date().toISOString()}`, type: 'devel',
        assignedTo: values['assigned-to'], estStarted: values['start-date'], deadline: values.deadline,
        desc: '由操作者显式指定测试项目后创建的 MCP 联调任务。',
      });
      if (!created.id) throw new Error('Missing created task ID.');
      report.createdTaskId = created.id;
      await call('zentao_get_task', { id: Number(created.id) });
    }
    console.log(JSON.stringify({ ...report, ok: true }, null, 2));
  }
} catch {
  // Never print raw API responses, environment values or transport error objects.
  console.error(JSON.stringify({ ...report, ok: false, error: 'LIVE_VERIFICATION_FAILED', nextStep: '检查本地配置、实例权限及测试范围参数；写入失败后先查询确认，不要直接重试。' }, null, 2));
  process.exitCode = 1;
} finally { await client.close(); }
