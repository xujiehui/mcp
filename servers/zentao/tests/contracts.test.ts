import { describe, expect, it, vi } from 'vitest';
import { ZentaoClient } from '../src/client.js';
import { loadConfig } from '../src/config.js';
import { createTools } from '../src/tools.js';

// Expected paths/fields are transcribed from official config/apiv1.php and api/v1/entries,
// commit 394a2c0932fff320b993845deaa24c836d435a15. No upstream implementation is copied.
const task = { executionId: 4, name: '接口测试任务', type: 'devel', assignedTo: 'dev', estStarted: '2026-11-17', deadline: '2026-11-18' };
const bug = { productId: 2, title: '接口测试 Bug', type: 'codeerror', openedBuild: ['trunk'] };
const at = '2026-11-17 10:00:00';
const cases: [string, Record<string, unknown>, string, string, Record<string, unknown>][] = [
  ['create_task', task, 'POST', 'executions/4/tasks', { name: task.name, type: 'devel', assignedTo: 'dev', estStarted: task.estStarted, deadline: task.deadline, estimate: 0, pri: 3, desc: '' }],
  ['update_task', { id: 5, fields: { name: 'changed' } }, 'PUT', 'tasks/5', { name: 'changed' }],
  ['assign_task', { id: 5, assignedTo: 'qa', left: 2 }, 'POST', 'tasks/5/assignto', { assignedTo: 'qa', left: 2 }],
  ['start_task', { id: 5, consumed: 1, left: 2, realStarted: at }, 'POST', 'tasks/5/start', { consumed: 1, left: 2, realStarted: at }],
  ['pause_task', { id: 5, comment: 'pause' }, 'POST', 'tasks/5/pause', { comment: 'pause' }],
  ['finish_task', { id: 5, currentConsumed: 2, realStarted: at, finishedDate: at }, 'POST', 'tasks/5/finish', { currentConsumed: 2, realStarted: at, finishedDate: at }],
  ['close_task', { id: 5 }, 'POST', 'tasks/5/close', {}],
  ['activate_task', { id: 5, assignedTo: 'dev', left: 3 }, 'POST', 'tasks/5/active', { assignedTo: 'dev', left: 3 }],
  ['create_bug', bug, 'POST', 'products/2/bugs', { title: bug.title, type: 'codeerror', openedBuild: ['trunk'], pri: 3, severity: 3, steps: '' }],
  ['update_bug', { id: 8, fields: { severity: 1 } }, 'PUT', 'bugs/8', { severity: 1 }],
  ['assign_bug', { id: 8, assignedTo: 'dev' }, 'POST', 'bugs/8/assign', { assignedTo: 'dev' }],
  ['resolve_bug', { id: 8, resolution: 'fixed', resolvedBuild: 9 }, 'POST', 'bugs/8/resolve', { resolution: 'fixed', resolvedBuild: 9 }],
  ['close_bug', { id: 8 }, 'POST', 'bugs/8/close', {}],
  ['activate_bug', { id: 8, assignedTo: 'dev', openedBuild: ['trunk'] }, 'POST', 'bugs/8/active', { assignedTo: 'dev', openedBuild: ['trunk'] }],
];

describe('official REST v1 write contracts', () => {
  it.each(cases)('%s sends the documented method/path/body exactly once', async (name, args, method, path, body) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: 5 }));
    const tools = createTools(new ZentaoClient(loadConfig({ ZENTAO_BASE_URL: 'https://example.test/zentao/', ZENTAO_TOKEN: 'test-token' }), fetcher));
    await tools.find(t => t.name === `zentao_${name}`)!.execute(args);
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toBe(`https://example.test/zentao/api.php/v1/${path}`);
    expect(init?.method).toBe(method);
    expect(JSON.parse(init?.body as string)).toEqual(body);
  });

  it.each([
    ['create_task', { ...task, deadline: '2026-02-30' }],
    ['create_task', { ...task, assignedTo: '' }],
    ['create_bug', { ...bug, openedBuild: [] }],
    ['update_task', { id: 5, fields: {} }],
    ['update_task', { id: 5, fields: { status: 'done' } }],
    ['update_bug', { id: 8, fields: { resolution: 'fixed' } }],
    ['resolve_bug', { id: 8, resolution: 'duplicate' }],
    ['resolve_bug', { id: 8, resolution: 'fixed' }],
    ['list_products', { limit: 101 }],
    ['list_bugs', {}],
    ['list_tasks', { executionId: '../private' }],
  ])('rejects invalid %s inputs before making a request', async (name, args) => {
    const fetcher = vi.fn<typeof fetch>();
    const tools = createTools(new ZentaoClient(loadConfig({}), fetcher));
    await expect(tools.find(t => t.name === `zentao_${name}`)!.execute(args)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ['list_products', {}, 'products', 'products'],
    ['list_projects', { programId: 3 }, 'projects', 'projects'],
    ['list_executions', { projectId: 3 }, 'projects/3/executions', 'executions'],
    ['list_stories', { productId: 2 }, 'products/2/stories', 'stories'],
    ['list_tasks', { executionId: 4 }, 'executions/4/tasks', 'tasks'],
    ['list_bugs', { productId: 2 }, 'products/2/bugs', 'bugs'],
    ['list_bugs', { executionId: 137 }, 'executions/137/bugs', 'bugs'],
    ['list_users', {}, 'users', 'users'],
  ])('uses upstream pagination for %s without extra requests', async (name, args, path, key) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ [key]: [{ id: 1 }], page: 2, limit: 20, total: 41 }));
    const tools = createTools(new ZentaoClient(loadConfig({ ZENTAO_BASE_URL: 'https://example.test', ZENTAO_TOKEN: 'test-token' }), fetcher));
    const result = await tools.find(t => t.name === `zentao_${name}`)!.execute({ ...args, page: 2 });
    expect(result).toMatchObject({ items: [{ id: 1 }], page: 2, limit: 20, total: 41, nextPage: 3 });
    expect(fetcher).toHaveBeenCalledOnce();
    const url = new URL(String(fetcher.mock.calls[0][0]));
    expect(url.pathname).toBe(`/api.php/v1/${path}`);
    expect(url.searchParams.get('limit')).toBe('20');
    expect(url.searchParams.get('page')).toBe('2');
  });

  it('filters an execution bug list by product when both IDs are supplied', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ bugs: [], page: 1, total: 0, limit: 20 }));
    const tools = createTools(new ZentaoClient(loadConfig({ ZENTAO_BASE_URL: 'https://example.test:8000/', ZENTAO_COOKIE: 'zentaosid=session-fixture-value' }), fetcher));
    await tools.find(t => t.name === 'zentao_list_bugs')!.execute({ executionId: 137, productId: 2, status: 'all' });
    expect(fetcher).toHaveBeenCalledOnce();
    const url = new URL(String(fetcher.mock.calls[0][0]));
    expect(url.pathname).toBe('/api.php/v1/executions/137/bugs');
    expect(url.searchParams.get('product')).toBe('2');
    expect(url.searchParams.get('status')).toBe('all');
    expect(url.port).toBe('8000');
  });
});
