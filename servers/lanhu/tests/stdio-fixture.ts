import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readFile } from 'node:fs/promises';
import { createServer, createServices } from '../src/server.js';
import { fixtureConfig, fixtureFetcher } from './fixtures.js';
const mock = fixtureFetcher(() => JSON.parse(requireSource()));
function requireSource() { return current; }
let current = await readFile(process.env.MOCK_SOURCE_FILE!, 'utf8');
const fetcher = (async (u: any, init: any) => { current = await readFile(process.env.MOCK_SOURCE_FILE!, 'utf8'); return mock.fetcher(u, init); }) as typeof fetch;
await createServer(createServices(fixtureConfig(process.env.MOCK_ASSET_DIR!), fetcher)).connect(new StdioServerTransport());
