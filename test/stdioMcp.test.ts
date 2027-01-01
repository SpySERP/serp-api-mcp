import * as assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import * as http from 'node:http';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { FALLBACK_TOOL_DEFINITIONS, MCP_PROTOCOL_VERSION, SpySerpRemoteMcpClient } from '../src/client';
import { handleStdioRpcMessage } from '../src/stdio';

const CLI_PATH = path.resolve(__dirname, '../../dist/cli.js');

function startMockMcpServer(): Promise<{
    url: string;
    requests: Array<{ auth: string; body: Record<string, unknown> }>;
    close: () => Promise<void>;
}> {
    const requests: Array<{ auth: string; body: Record<string, unknown> }> = [];
    const server = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
            const auth = String(req.headers.authorization || '');
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<
                string,
                unknown
            >;
            requests.push({ auth, body: parsed });

            if (auth !== 'Bearer ss_live_valid_test_key') {
                res.writeHead(401, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: { code: 'unauthorized', message: 'Invalid API key' } }));
                return;
            }

            const method = String(parsed.method || '');
            const id = parsed.id ?? null;
            if (method === 'tools/list') {
                res.writeHead(200, {
                    'Content-Type': 'application/json',
                    'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
                });
                res.end(
                    JSON.stringify({
                        jsonrpc: '2.0',
                        id,
                        result: { tools: FALLBACK_TOOL_DEFINITIONS },
                    })
                );
                return;
            }

            if (method === 'tools/call') {
                const params = parsed.params as { name?: string; arguments?: Record<string, unknown> };
                if (params.name === 'serp_api_calculate_cost') {
                    res.writeHead(200, { 'Content-Type': 'application/json' });
                    res.end(
                        JSON.stringify({
                            jsonrpc: '2.0',
                            id,
                            result: {
                                content: [
                                    {
                                        type: 'text',
                                        text: JSON.stringify({ per_request_units: 50, total_credits: '0.50' }),
                                    },
                                ],
                            },
                        })
                    );
                    return;
                }
                if (params.name === 'google_search') {
                    res.writeHead(200, { 'Content-Type': 'application/json' });
                    res.end(
                        JSON.stringify({
                            jsonrpc: '2.0',
                            id,
                            result: {
                                content: [
                                    {
                                        type: 'text',
                                        text: `# SERP: ${String(params.arguments?.q ?? '')}\n\n1. [Wikipedia](https://www.wikipedia.org/)`,
                                    },
                                ],
                            },
                        })
                    );
                    return;
                }
            }

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Not found' } }));
        });
    });

    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
            const addr = server.address();
            const port = typeof addr === 'object' && addr ? addr.port : 0;
            resolve({
                url: `http://127.0.0.1:${port}`,
                requests,
                close: () => new Promise<void>((r) => server.close(() => r())),
            });
        });
    });
}

describe('@spyserp/serp-api-mcp stdio transport', () => {
    it('returns fallback tools list and actionable isError when SPYSERP_API_KEY is missing', async () => {
        const client = new SpySerpRemoteMcpClient({ apiKey: '' });
        assert.equal(client.getEndpointUrl(), 'https://serpapi.spyserp.com/mcp');

        const list = await handleStdioRpcMessage(client, {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/list',
        });
        const tools = ((list?.result as { tools?: unknown[] })?.tools ?? []);
        assert.equal(tools.length, 6);

        const call = await handleStdioRpcMessage(client, {
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: { name: 'google_search', arguments: { q: 'test' } },
        });
        assert.equal((call?.result as { isError?: boolean })?.isError, true);
    });

    it('runs CLI child process end-to-end over stdin/stdout (initialize -> tools/list -> tools/call -> 401)', async () => {
        const mock = await startMockMcpServer();
        const child = spawn(process.execPath, [CLI_PATH], {
            env: {
                ...process.env,
                SPYSERP_API_KEY: 'ss_live_valid_test_key',
                SPYSERP_API_BASE_URL: mock.url,
            },
            stdio: ['pipe', 'pipe', 'pipe'],
        });

        const responses: Array<Record<string, unknown>> = [];
        let buf = '';
        const waitForCount = (expected: number): Promise<void> =>
            new Promise((resolve, reject) => {
                const timeout = setTimeout(
                    () => reject(new Error(`Timed out waiting for ${expected} responses, got ${responses.length}`)),
                    5000
                );
                const check = () => {
                    if (responses.length >= expected) {
                        clearTimeout(timeout);
                        resolve();
                    }
                };
                child.stdout.on('data', (chunk: Buffer) => {
                    buf += chunk.toString('utf8');
                    while (true) {
                        const idx = buf.indexOf('\n');
                        if (idx === -1) break;
                        const line = buf.slice(0, idx).trim();
                        buf = buf.slice(idx + 1);
                        if (line) {
                            responses.push(JSON.parse(line) as Record<string, unknown>);
                        }
                    }
                    check();
                });
                check();
            });

        try {
            const send = (msg: unknown) => child.stdin.write(`${JSON.stringify(msg)}\n`);
            const done = waitForCount(4);

            send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: MCP_PROTOCOL_VERSION } });
            send({ jsonrpc: '2.0', method: 'notifications/initialized' });
            send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
            send({
                jsonrpc: '2.0',
                id: 3,
                method: 'tools/call',
                params: { name: 'serp_api_calculate_cost', arguments: { depth: 10, mode: 'live' } },
            });
            send({
                jsonrpc: '2.0',
                id: 4,
                method: 'tools/call',
                params: { name: 'google_search', arguments: { q: 'wikipedia' } },
            });

            await done;

            assert.equal((responses[0]?.result as Record<string, unknown>)?.protocolVersion, MCP_PROTOCOL_VERSION);
            assert.equal(((responses[1]?.result as { tools?: unknown[] })?.tools ?? []).length, 6);
            assert.equal(
                String(
                    ((responses[2]?.result as { content?: Array<{ text: string }> })?.content?.[0]?.text ?? '')
                ).includes('"per_request_units":50'),
                true
            );
            assert.equal(
                String(
                    ((responses[3]?.result as { content?: Array<{ text: string }> })?.content?.[0]?.text ?? '')
                ).includes('# SERP: wikipedia'),
                true
            );
            assert.equal(mock.requests.every((r) => r.auth === 'Bearer ss_live_valid_test_key'), true);
        } finally {
            child.kill('SIGTERM');
            await mock.close();
        }
    });
});
