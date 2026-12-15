// Exercise the live verifier against a disposable mock; never use a real account.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

let writes = 0;
const paths = [];
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://fixture.test').pathname.replace('/api.php/v1/', '');
  paths.push([req.method, path]);
  res.setHeader('Content-Type', 'application/json');
  if (req.headers.token !== 'verifier-fixture-token') { res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' })); return; }
  if (req.method === 'POST') {
    writes++;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    assert.equal(path, 'executions/2/tasks');
    assert.equal(JSON.parse(Buffer.concat(chunks).toString()).assignedTo, 'dev');
    res.end(JSON.stringify({ id: 9 })); return;
  }
  const responses = {
    products: { products: [{ id: 1 }], total: 1, page: 1, limit: 1 },
    'projects/1': { id: 1 }, 'projects/3': { id: 3 }, 'executions/2': { id: 2, project: 1 }, 'tasks/9': { id: 9 },
  };
  if (!responses[path]) { res.writeHead(404).end(JSON.stringify({ error: 'Not found' })); return; }
  res.end(JSON.stringify(responses[path]));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
async function verify(args = []) {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../scripts/verify-live.mjs', import.meta.url)), ...args], {
    env: { PATH: process.env.PATH, DOTENV_CONFIG_PATH: '/dev/null', ZENTAO_BASE_URL: base, ZENTAO_TOKEN: 'verifier-fixture-token', ZENTAO_VERIFY_VERSION: 'fixture-only' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '', err = '';
  child.stdout.on('data', chunk => { out += chunk; });
  child.stderr.on('data', chunk => { err += chunk; });
  const code = await new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve); });
  assert.ok(!`${out}${err}`.includes('verifier-fixture-token'));
  return { code, report: JSON.parse(code === 0 ? out : err) };
}
try {
  const read = await verify();
  assert.equal(read.code, 0);
  assert.equal(read.report.instanceVersion, 'fixture-only');
  assert.equal(read.report.versionSource, 'operator-reported');
  assert.equal(writes, 0);
  assert.ok(paths.every(([method]) => method === 'GET'));
  const before = paths.length;
  assert.equal((await verify(['--write-task'])).code, 1);
  assert.equal(paths.length, before);
  const scope = ['--write-task', '--execution-id', '2', '--assigned-to', 'dev', '--start-date', '2026-11-17', '--deadline', '2026-11-18'];
  assert.equal((await verify([...scope, '--test-project-id', '3'])).code, 1);
  assert.equal(writes, 0);
  const written = await verify([...scope, '--test-project-id', '1']);
  assert.equal(written.code, 0);
  assert.equal(written.report.createdTaskId, 9);
  assert.equal(writes, 1);
  assert.deepEqual(paths.at(-1), ['GET', 'tasks/9']);
  console.log('Live verifier mock checks passed: read-only default, required scope, project mismatch rejection, explicit creation and redaction.');
} finally {
  await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
}
