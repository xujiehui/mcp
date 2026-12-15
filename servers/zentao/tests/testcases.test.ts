import { describe, expect, it, vi } from 'vitest';
import { ZentaoClient } from '../src/client.js';
import { loadConfig } from '../src/config.js';
import { createTools } from '../src/tools.js';

// Contracts checked against the 21.7.1 tag's executioncases, projectcases,
// testcases and testcase REST entry points. All data below is synthetic.
function fixture(fetcher = vi.fn<typeof fetch>()) {
  const tools = createTools(new ZentaoClient(loadConfig({
    ZENTAO_BASE_URL: 'https://example.test:8000/zentao/', ZENTAO_TOKEN: 'fixture-token',
  }), fetcher));
  return { fetcher, call: (name: string, args: unknown) => tools.find(t => t.name === `zentao_${name}`)!.execute(args) };
}

describe('testcase REST v1 contracts', () => {
  it.each([
    [{ executionId: 4, productId: 2, moduleId: 3 }, 'executions/4/testcases', 'cases', { product: '2', module: '3' }],
    [{ projectId: 5, productId: 2, caseType: 'feature' }, 'projects/5/testcases', 'cases', { product: '2', caseType: 'feature' }],
    [{ productId: 2, moduleId: 3, caseType: 'feature' }, 'products/2/testcases', 'testcases', { module: '3', caseType: 'feature' }],
  ] as const)('paginates %s with the correct collection and query fields', async (scope, path, key, filters) => {
    const { fetcher, call } = fixture();
    fetcher.mockResolvedValue(Response.json({ [key]: [{ id: 9, title: '合成用例' }], page: 2, limit: 1, total: 3 }));
    expect(await call('list_testcases', { ...scope, page: 2, limit: 1, status: 'all', branch: 'all', order: 'id_desc' }))
      .toEqual({ items: [{ id: 9, title: '合成用例' }], page: 2, limit: 1, total: 3, nextPage: 3, pagination: 'upstream' });
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0];
    expect(new URL(String(url)).pathname).toBe(`/zentao/api.php/v1/${path}`);
    expect(Object.fromEntries(new URL(String(url)).searchParams)).toEqual({ page: '2', limit: '1', status: 'all', branch: 'all', order: 'id_desc', ...filters });
    expect(init?.method).toBe('GET');
  });

  it('keeps all detail fields, grouped steps and expectations and forwards the requested version', async () => {
    const { fetcher, call } = fixture();
    const detail = { id: 9, title: '合成用例', version: 2, precondition: '<p>已登录</p>', story: 8,
      steps: [{ id: 1, desc: '步骤分组', expect: '', type: 'group', parent: 0 }, { id: 2, desc: '打开页面', expect: '<p>显示内容</p>', type: 'step', parent: 1 }] };
    fetcher.mockResolvedValue(Response.json(detail));
    expect(await call('get_testcase', { id: 9, version: 2 })).toEqual(detail);
    expect(String(fetcher.mock.calls[0][0])).toBe('https://example.test:8000/zentao/api.php/v1/testcases/9?version=2');
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it.each([{}, { executionId: 1, projectId: 2 }, { executionId: 1, caseType: 'feature' }, { projectId: 2, moduleId: 3 },
    { productId: 1, limit: 101 }, { productId: 0 }, { executionId: 1, status: 'all', request: 'arbitrary' }])('rejects invalid scope/filters before networking: %s', async args => {
    const { fetcher, call } = fixture();
    await expect(call('list_testcases', args)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ['list_testcases', { executionId: 4 }, 404, 'UNSUPPORTED_API'],
    ['get_testcase', { id: 9 }, 404, 'NOT_FOUND'],
    ['list_testcases', { executionId: 4 }, 401, 'AUTH_FAILED'],
    ['get_testcase', { id: 9 }, 403, 'PERMISSION_DENIED'],
  ] as const)('reports %s HTTP %s without retry', async (name, args, status, code) => {
    const { fetcher, call } = fixture();
    fetcher.mockResolvedValue(Response.json({ error: 'fixture failure' }, { status }));
    await expect(call(name, args)).rejects.toMatchObject({ code });
    expect(fetcher).toHaveBeenCalledOnce();
  });
});

describe('local browser URL resolution', () => {
  const base = 'https://example.test:8000/zentao/index.php?';
  it.each([
    ['m=execution&amp;f=testcase&amp;executionID=4', 'zentao_list_testcases', { executionId: 4 }],
    ['m=project&f=testcase&projectID=5&productID=2&pageID=2&recPerPage=100', 'zentao_list_testcases', { projectId: 5, productId: 2, page: 2, limit: 100 }],
    ['m=testcase&f=browse&productID=2', 'zentao_list_testcases', { productId: 2 }],
    ['m=product&f=testcase&productID=2', 'zentao_list_testcases', { productId: 2 }],
    ['m=testcase&f=view&caseID=9&version=2', 'zentao_get_testcase', { id: 9, version: 2 }],
    ['m=testcase&f=view&caseID=9&version=0', 'zentao_get_testcase', { id: 9 }],
  ])('resolves %s without fetching the webpage', async (query, tool, args) => {
    const { fetcher, call } = fixture();
    expect(await call('parse_url', { url: base + query })).toMatchObject({ tool, arguments: args, ignoredParameters: [] });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('does not echo query values, and explicitly reports untransferred filters', async () => {
    const { fetcher, call } = fixture();
    const result = await call('parse_url', { url: base + 'm=execution&f=testcase&executionID=4&status=wait&token=private-query-value' });
    expect(result).toMatchObject({ ignoredParameters: ['status', 'token'], notice: expect.any(String) });
    expect(JSON.stringify(result)).not.toContain('private-query-value');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    base + 'm=execution&f=testcase&executionID=4&executionID=5',
    base + 'm=execution&f=testcase&executionID=4&projectID=5',
    base + 'm=execution&f=testcase&executionID=-1',
    base + 'm=execution&f=testcase&executionID=9007199254740992',
    base + 'm=execution&f=testcase&executionID=4&status=bySearch&param=myQueryID',
    base + 'm=execution&f=task&executionID=4',
    base + 'm=testcase&f=view&caseID=9&version=-1',
    base + 'm=execution&f=testcase&executionID=4&recPerPage=101',
    base.replace('example.test', 'other.test') + 'm=execution&f=testcase&executionID=4',
    base.replace('/zentao/', '/other/') + 'm=execution&f=testcase&executionID=4',
    base.replace('https:', 'ftp:') + 'm=execution&f=testcase&executionID=4',
    base.replace('https://', 'https://user:password@') + 'm=execution&f=testcase&executionID=4',
    base + 'm=execution&f=testcase&executionID=4#fragment',
    'invalid-url',
  ])('rejects unsupported, ambiguous or mismatched URLs: %s', async url => {
    const { fetcher, call } = fixture();
    await expect(call('parse_url', { url })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('works without configured credentials or a base URL', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const tool = createTools(new ZentaoClient(loadConfig({}), fetcher)).find(t => t.name === 'zentao_parse_url')!;
    expect(await tool.execute({ url: base + 'm=execution&f=testcase&executionID=4' })).toMatchObject({ arguments: { executionId: 4 } });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
