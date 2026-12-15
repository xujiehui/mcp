import express from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { ZentaoClient } from './client.js';
import { createServer } from './server.js';

export function createHttpApp(client: ZentaoClient) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const port = req.socket.localPort;
    const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
    const origins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
    if (!hosts.has(req.headers.host ?? '') || (req.headers.origin && !origins.has(req.headers.origin))) {
      res.status(403).json({ error: 'Invalid Host or Origin.' }); return;
    }
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.post('/mcp', async (req, res) => {
    const server = createServer(client);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { void server.close().catch(() => {}); });
    try { await server.connect(transport); await transport.handleRequest(req, res, req.body); }
    catch { if (!res.headersSent) res.status(500).json({ error: 'MCP request failed.' }); }
    finally { await transport.close().catch(() => {}); await server.close().catch(() => {}); }
  });
  app.all('/mcp', (_req, res) => { res.set('Allow', 'POST').status(405).json({ error: 'Use POST for stateless Streamable HTTP.' }); });
  app.use((_req, res) => { res.status(404).json({ error: 'Not found.' }); });
  app.use((error: { type?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(error.type === 'entity.too.large' ? 413 : 400).json({ error: 'Invalid request body.' });
  });
  return app;
}
