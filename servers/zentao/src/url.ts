import type { JsonObject } from './client.js';
import { ZentaoError } from './errors.js';

/** Resolve supported browser pages locally; never fetch a user-supplied URL. */
export function parseZentaoUrl(input: string, apiBase?: string): JsonObject {
  const invalid = (message: string): never => { throw new ZentaoError('VALIDATION_ERROR', message); };
  let url: URL;
  try { url = new URL(input.replace(/&amp;/gi, '&')); }
  catch { return invalid('请提供完整的禅道 HTTP(S) 网页链接。'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
    return invalid('网页链接必须为 HTTP(S)，且不含登录凭据或片段。');
  }
  if (apiBase) {
    const base = new URL(apiBase);
    const pagePath = base.pathname.replace(/api\.php\/v1\/$/, 'index.php');
    if (url.origin !== base.origin || url.pathname !== pagePath) {
      return invalid('网页链接与配置的禅道站点或部署子路径不一致。');
    }
  } else if (!url.pathname.endsWith('/index.php')) {
    return invalid('目前只支持 index.php 查询参数形式的测试用例网页链接。');
  }
  const params = url.searchParams;
  for (const key of new Set(params.keys())) {
    if (params.getAll(key).length !== 1) return invalid('网页链接包含重复参数，请使用无歧义的链接。');
  }
  if (params.get('status') === 'bySearch' || params.get('browseType') === 'bySearch' || params.has('param')) {
    return invalid('网页保存的搜索上下文不能直接复用。请改用测试用例列表工具及其明确支持的筛选。');
  }
  const number = (key: string, max = Number.MAX_SAFE_INTEGER): number => {
    const raw = params.get(key) ?? '';
    const value = Number(raw);
    if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(value) || value > max) return invalid('网页链接中的 ID、分页或版本参数无效。');
    return value;
  };
  const module = params.get('m'), action = params.get('f');
  const args: Record<string, number> = {};
  const used = new Set(['m', 'f']);
  let tool: string;
  if (module === 'testcase' && action === 'view') {
    tool = 'zentao_get_testcase';
    args.id = number('caseID'); used.add('caseID');
    if (params.has('version')) {
      if (params.get('version') !== '0') args.version = number('version');
      used.add('version');
    }
  } else {
    const scope = module === 'execution' && action === 'testcase' ? 'execution'
      : module === 'project' && action === 'testcase' ? 'project'
      : (module === 'product' && action === 'testcase') || (module === 'testcase' && action === 'browse') ? 'product' : undefined;
    if (!scope) return invalid('目前只支持执行、项目、产品的测试用例列表，以及测试用例详情网页。');
    tool = 'zentao_list_testcases';
    args[`${scope}Id`] = number(`${scope}ID`); used.add(`${scope}ID`);
    for (const other of ['execution', 'project', 'product']) {
      if (other === scope || !params.has(`${other}ID`)) continue;
      if (other === 'product' && params.get('productID') === '0') { used.add('productID'); continue; }
      if (other !== 'product') return invalid('网页链接包含冲突的对象范围。');
      args.productId = number('productID'); used.add('productID');
    }
    if (params.has('pageID')) { args.page = number('pageID'); used.add('pageID'); }
    if (params.has('recPerPage')) { args.limit = number('recPerPage', 100); used.add('recPerPage'); }
  }
  // Report only parameter names, never arbitrary values that may contain credentials.
  const ignoredParameters = [...new Set(params.keys())].filter(key => !used.has(key)).map(key =>
    /^[A-Za-z][A-Za-z0-9_]{0,49}$/.test(key) ? key : '[unknown]');
  return {
    tool, arguments: args, ignoredParameters,
    nextStep: tool === 'zentao_list_testcases'
      ? '调用推荐工具读取一页用例，再按需调用 zentao_get_testcase 获取前置条件、完整步骤和预期结果；按 nextPage 翻页。'
      : '调用推荐工具读取前置条件、完整步骤和预期结果。',
    ...(ignoredParameters.length ? { notice: '额外网页参数未复用；需要筛选时请显式设置列表工具支持的参数。' } : {}),
  };
}
