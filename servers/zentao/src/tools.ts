import { z } from 'zod';
import { ZentaoClient, type JsonObject } from './client.js';
import { ZentaoError } from './errors.js';
import { parseZentaoUrl } from './url.js';
import { VERSION } from './version.js';

export interface Tool {
  name: string;
  description: string;
  schema: z.ZodObject;
  readOnly: boolean;
  execute(args: unknown, signal?: AbortSignal): Promise<JsonObject>;
}

const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const optionalId = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional();
const text = z.string().trim().min(1).max(255);
const account = z.string().trim().min(1).max(100).describe('禅道账号 account，不是显示姓名或用户 ID');
const comment = z.string().max(20_000).optional();
const hours = z.number().finite().min(0).max(1_000_000);
const date = z.iso.date().describe('YYYY-MM-DD');
const dateTime = z.string().regex(/^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/)
  .refine(v => z.iso.date().safeParse(v.slice(0, 10)).success, 'Invalid calendar date').describe('YYYY-MM-DD HH:mm:ss，使用禅道实例所在时区');
const build = z.union([id, z.literal('trunk')]);
const builds = z.array(build).min(1).max(100);
const page = { page: id.default(1), limit: z.number().int().min(1).max(100).default(20) };
const order = z.string().regex(/^[a-zA-Z][a-zA-Z0-9]*_(?:asc|desc)$/).max(100).optional().describe('如 id_desc；仅支持单字段排序');
const status = z.string().trim().min(1).max(50).optional().describe('禅道接口的浏览分类，如 all、unclosed；各模块允许值不同');
const taskFields = {
  name: text, type: text, estimate: hours, pri: z.number().int().min(0).max(4),
  desc: z.string().max(100_000), story: optionalId, module: optionalId,
  estStarted: date, deadline: date,
};
const bugFields = {
  title: text, type: text, severity: z.number().int().min(1).max(4), pri: z.number().int().min(0).max(4),
  steps: z.string().max(100_000), openedBuild: builds, project: optionalId, execution: optionalId,
  module: optionalId, story: optionalId, task: optionalId, branch: optionalId,
  os: text.optional(), browser: text.optional(), keywords: z.string().max(1000).optional(), deadline: date.optional(),
};

function records(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return Object.values(value);
  throw new ZentaoError('INVALID_RESPONSE', '列表响应缺少预期的集合字段。');
}

function paged(data: JsonObject, key: string, requested: { page: number; limit: number }, local = false): JsonObject {
  const all = records(data[key]);
  const items = local ? all.slice((requested.page - 1) * requested.limit, requested.page * requested.limit) : all.slice(0, requested.limit);
  const totalValue = local ? all.length : Number(data.total);
  const total = Number.isSafeInteger(totalValue) && totalValue >= 0 ? totalValue : null;
  const actualPage = !local && Number.isSafeInteger(Number(data.page)) && Number(data.page) > 0 ? Number(data.page) : requested.page;
  const nextPage = total === null ? (items.length === requested.limit ? actualPage + 1 : null) : (actualPage * requested.limit < total ? actualPage + 1 : null);
  return { items, page: actualPage, limit: requested.limit, total, nextPage, pagination: local ? 'local' : 'upstream' };
}

function flattenModules(value: unknown, depth = 0): unknown[] {
  if (depth > 100) throw new ZentaoError('INVALID_RESPONSE', '模块树嵌套过深。');
  return records(value).flatMap(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new ZentaoError('INVALID_RESPONSE', '模块树包含无效节点。');
    const { children, ...node } = item as JsonObject;
    return [node, ...(children ? flattenModules(children, depth + 1) : [])];
  });
}

export function createTools(client: ZentaoClient): Tool[] {
  const tools: Tool[] = [];
  function add<S extends z.ZodRawShape>(name: string, description: string, shape: z.ZodObject<S>, readOnly: boolean, run: (args: z.infer<z.ZodObject<S>>, signal?: AbortSignal) => Promise<JsonObject>) {
    tools.push({ name: `zentao_${name}`, description, schema: shape, readOnly, execute: async (args, signal) => run(shape.parse(args), signal) });
  }
  add('diagnose', '检查配置、认证与产品列表 API；不修改业务数据。不会返回凭据或声称未经验证的版本兼容性。', z.object({}).strict(), true, async (_args, signal) => {
    const configuration = { baseUrlConfigured: !!client.config.apiBase, authMode: client.config.cookie ? 'cookie' : client.config.token ? 'token' : client.config.account && client.config.password ? 'accountPassword' : 'missing' };
    try {
      await client.request('products', { query: { page: 1, limit: 1 }, signal, collection: true });
      return { ok: true, server: { name: 'zentao-mcp', version: VERSION }, configuration, api: { version: 'v1', productsReadable: true }, instanceVersion: null };
    } catch (error) {
      if (!(error instanceof ZentaoError)) throw error;
      return { ok: false, configuration, error: error.toJSON(), instanceVersion: null };
    }
  });
  add('list_products', '分页查询可访问产品。', z.object({ ...page, status, order, programId: id.optional() }).strict(), true, async ({ programId, ...query }, signal) =>
    paged(await client.request(programId ? `programs/${programId}/products` : 'products', { query, signal, collection: true }), 'products', query));
  add('list_projects', '分页查询可访问项目，可按项目集筛选。', z.object({ ...page, status, order, programId: id.optional() }).strict(), true, async ({ programId, ...query }, signal) =>
    paged(await client.request('projects', { query: { ...query, program: programId }, signal, collection: true }), 'projects', query));
  add('list_executions', '分页查询执行，可限定所属项目。', z.object({ ...page, status, order, projectId: id.optional() }).strict(), true, async ({ projectId, ...query }, signal) =>
    paged(await client.request(projectId ? `projects/${projectId}/executions` : 'executions', { query, signal, collection: true }), 'executions', query));
  add('list_stories', '分页查询指定产品的软件需求。status 为浏览分类，默认 unclosed。', z.object({ ...page, productId: id, status, order, branch: z.union([z.number().int().nonnegative(), z.literal('all')]).optional() }).strict(), true, async ({ productId, ...query }, signal) =>
    paged(await client.request(`products/${productId}/stories`, { query, signal, collection: true }), 'stories', query));
  add('list_tasks', '分页查询指定执行的任务，支持 status 浏览分类。', z.object({ ...page, executionId: id, status, order }).strict(), true, async ({ executionId, ...query }, signal) =>
    paged(await client.request(`executions/${executionId}/tasks`, { query, signal, collection: true }), 'tasks', query));
  add('list_bugs', '分页查询产品或执行的 Bug。productId、executionId 至少一个；提供 executionId 时限定该执行，productId 可进一步筛选产品。支持 status、branch、order。', z.object({ ...page, productId: id.optional(), executionId: id.optional(), status, order, branch: z.union([z.number().int().nonnegative(), z.literal('all')]).optional() }).strict()
    .refine(v => v.productId !== undefined || v.executionId !== undefined, 'productId or executionId is required'), true, async ({ productId, executionId, ...query }, signal) =>
    paged(await client.request(executionId ? `executions/${executionId}/bugs` : `products/${productId}/bugs`, {
      query: { ...query, ...(executionId && productId ? { product: productId } : {}) }, signal, collection: true,
    }), 'bugs', query));
  for (const [singular, plural, label] of [
    ['product', 'products', '产品'], ['project', 'projects', '项目'], ['execution', 'executions', '执行'],
    ['story', 'stories', '需求'], ['task', 'tasks', '任务'], ['bug', 'bugs', 'Bug'],
  ]) add(`get_${singular}`, `按 ID 读取${label}详情。`, z.object({ id }).strict(), true, ({ id }, signal) => client.request(`${plural}/${id}`, { signal }));
  add('parse_url', '本地解析同一禅道站点的 index.php 测试用例网页链接，支持 HTML &amp; 分隔符。返回推荐的用例列表或详情工具及参数；不访问网页，不需要浏览器登录，不复用网页保存的搜索。',
    z.object({ url: z.string().trim().min(1).max(8192) }).strict(), true, async ({ url }) => parseZentaoUrl(url, client.config.apiBase));
  add('list_testcases', '分页读取执行、项目或产品的测试用例。至少提供一个范围，executionId 与 projectId 互斥；productId 可进一步筛选执行或项目。执行不支持 caseType，项目不支持 moduleId。列表不包含完整正文：按 ID 调用 zentao_get_testcase 读取前置条件、步骤和预期；按 nextPage 翻页。', z.object({
    ...page, executionId: id.optional(), projectId: id.optional(), productId: id.optional(), status, order,
    branch: z.union([z.number().int().nonnegative(), z.literal('all')]).optional(),
    moduleId: id.optional(), caseType: text.optional(),
  }).strict()
    .refine(v => v.executionId !== undefined || v.projectId !== undefined || v.productId !== undefined, 'executionId, projectId or productId is required')
    .refine(v => v.executionId === undefined || v.projectId === undefined, 'executionId and projectId are mutually exclusive')
    .refine(v => v.executionId === undefined || v.caseType === undefined, 'execution testcase lists do not support caseType')
    .refine(v => v.projectId === undefined || v.moduleId === undefined, 'project testcase lists do not support moduleId'), true,
    async ({ executionId, projectId, productId, moduleId, ...query }, signal) => {
      const scope = executionId ? `executions/${executionId}` : projectId ? `projects/${projectId}` : `products/${productId}`;
      const data = await client.request(`${scope}/testcases`, {
        query: { ...query, module: moduleId, ...((executionId || projectId) && productId ? { product: productId } : {}) }, signal, collection: true,
      });
      return paged(data, executionId || projectId ? 'cases' : 'testcases', query);
    });
  add('get_testcase', '按 ID 读取测试用例正文，保留前置条件 precondition、步骤 steps（desc）和预期 expect 等全部上游字段。可选 version 指定用例版本，0 或不传表示当前版本；无需浏览器访问网页。',
    z.object({ id, version: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional() }).strict(), true,
    ({ id, version }, signal) => client.request(`testcases/${id}`, { query: { version }, signal }));
  add('list_users', '分页查询用户账号及显示姓名，写入 assignedTo 使用 account。', z.object({ ...page, order, browse: z.enum(['inside', 'outside', 'all']).optional() }).strict(), true, async (query, signal) =>
    paged(await client.request('users', { query, signal, collection: true }), 'users', query));
  add('list_modules', '查询模块并展开为平面列表后本地分页。task 的 objectId 为执行 ID，其他类型为产品 ID。上游一次返回完整模块树。', z.object({ ...page, objectId: id, type: z.enum(['story', 'task', 'bug', 'product']) }).strict(), true, async ({ objectId, type, ...paging }, signal) => {
    const data = await client.request('modules', { query: { id: objectId, type }, signal, collection: true });
    return paged({ modules: flattenModules(data.modules) }, 'modules', paging, true);
  });
  add('list_builds', '查询指定项目的版本后本地分页。上游一次返回项目全部版本；未发布版本可在 Bug 中使用 trunk。', z.object({ ...page, projectId: id }).strict(), true, async ({ projectId, ...paging }, signal) =>
    paged(await client.request(`projects/${projectId}/builds`, { signal, collection: true }), 'builds', paging, true));

  add('create_task', '在指定执行中创建单人任务。必须明确指派账号、预计开始和截止日期；不自动重试。', z.object({
    ...taskFields, executionId: id, assignedTo: account, estimate: hours.default(0), pri: taskFields.pri.default(3), desc: taskFields.desc.default(''),
  }).strict(), false, ({ executionId, ...body }, signal) => client.request(`executions/${executionId}/tasks`, { method: 'POST', body, signal, collection: true }));
  add('update_task', '编辑任务的明确字段；状态变更和指派使用对应独立工具。fields 不可为空。不自动重试。', z.object({
    id, fields: z.object(taskFields).partial().strict().refine(v => Object.values(v).some(x => x !== undefined), 'fields cannot be empty'),
  }).strict(), false, ({ id, fields }, signal) => client.request(`tasks/${id}`, { method: 'PUT', body: fields, signal }));
  add('assign_task', '指派任务，可同时指定剩余工时。不自动重试。', z.object({ id, assignedTo: account, left: hours.optional(), comment }).strict(), false,
    ({ id, ...body }, signal) => client.request(`tasks/${id}/assignto`, { method: 'POST', body, signal }));
  add('start_task', '开始任务，显式提交累计消耗、剩余工时和实际开始时间。不自动重试。', z.object({ id, consumed: hours, left: hours, realStarted: dateTime, assignedTo: account.optional(), comment }).strict(), false,
    ({ id, ...body }, signal) => client.request(`tasks/${id}/start`, { method: 'POST', body, signal }));
  add('finish_task', '完成任务。currentConsumed 为本次新增工时，不是累计工时；不自动重试。', z.object({ id, currentConsumed: hours, realStarted: dateTime, finishedDate: dateTime, assignedTo: account.optional(), comment }).strict(), false,
    ({ id, ...body }, signal) => client.request(`tasks/${id}/finish`, { method: 'POST', body, signal }));
  for (const action of ['pause', 'close'] as const) add(`${action}_task`, `${action === 'pause' ? '暂停' : '关闭'}任务。不自动重试。`, z.object({ id, comment }).strict(), false,
    ({ id, ...body }, signal) => client.request(`tasks/${id}/${action}`, { method: 'POST', body, signal }));
  add('activate_task', '激活单人任务，指定处理账号和剩余工时。不自动重试。', z.object({ id, assignedTo: account, left: hours, comment }).strict(), false,
    ({ id, ...body }, signal) => client.request(`tasks/${id}/active`, { method: 'POST', body, signal }));

  add('create_bug', '在产品中创建 Bug。openedBuild 为版本 ID 数组，或 ["trunk"]；类型值按实例配置填写。不自动重试。', z.object({
    ...bugFields, productId: id, assignedTo: account.optional(), pri: bugFields.pri.default(3), severity: bugFields.severity.default(3), steps: bugFields.steps.default(''),
  }).strict(), false, ({ productId, ...body }, signal) => client.request(`products/${productId}/bugs`, { method: 'POST', body, signal, collection: true }));
  add('update_bug', '编辑 Bug 的明确字段；状态、解决方案及指派通过独立工具操作。fields 不可为空。不自动重试。', z.object({
    id, fields: z.object(bugFields).omit({ branch: true }).partial().strict().refine(v => Object.values(v).some(x => x !== undefined), 'fields cannot be empty'),
  }).strict(), false, ({ id, fields }, signal) => client.request(`bugs/${id}`, { method: 'PUT', body: fields, signal }));
  add('assign_bug', '指派 Bug 到禅道账号。不自动重试。', z.object({ id, assignedTo: account, comment }).strict(), false,
    ({ id, ...body }, signal) => client.request(`bugs/${id}/assign`, { method: 'POST', body, signal }));
  add('resolve_bug', '解决 Bug。fixed 应填写 resolvedBuild，duplicate 必须填写 duplicateBug。不自动重试。', z.object({
    id, resolution: text, resolvedBuild: build.optional(), resolvedDate: dateTime.optional(), duplicateBug: id.optional(), assignedTo: account.optional(), comment,
  }).strict().refine(v => v.resolution !== 'fixed' || v.resolvedBuild !== undefined, 'fixed requires resolvedBuild')
    .refine(v => v.resolution !== 'duplicate' || v.duplicateBug !== undefined, 'duplicate requires duplicateBug'), false,
    ({ id, ...body }, signal) => client.request(`bugs/${id}/resolve`, { method: 'POST', body, signal }));
  add('close_bug', '关闭已处理的 Bug，具体状态约束由禅道校验。不自动重试。', z.object({ id, comment }).strict(), false,
    ({ id, ...body }, signal) => client.request(`bugs/${id}/close`, { method: 'POST', body, signal }));
  add('activate_bug', '重新激活 Bug，显式指定指派账号和出现版本。不自动重试。', z.object({ id, assignedTo: account, openedBuild: builds, comment }).strict(), false,
    ({ id, ...body }, signal) => client.request(`bugs/${id}/active`, { method: 'POST', body, signal }));
  return tools;
}
