import type { Readable, Writable } from 'node:stream';
import {
    FALLBACK_TOOL_DEFINITIONS,
    MCP_PROTOCOL_VERSION,
    SpySerpRemoteMcpClient,
    STDIO_SERVER_NAME,
    STDIO_SERVER_VERSION,
    type JsonRpcMessage,
} from './client';

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function makeRpcError(
    id: string | number | null,
    code: number,
    message: string
): JsonRpcMessage {
    return {
        jsonrpc: '2.0',
        id,
        error: { code, message },
    };
}

export async function handleStdioRpcMessage(
    client: SpySerpRemoteMcpClient,
    raw: unknown
): Promise<JsonRpcMessage | null> {
    if (!isRecord(raw) || raw.jsonrpc !== '2.0' || typeof raw.method !== 'string') {
        return makeRpcError(null, -32600, 'Invalid Request: expected JSON-RPC 2.0 object');
    }

    const id =
        raw.id === undefined
            ? undefined
            : typeof raw.id === 'string' || typeof raw.id === 'number' || raw.id === null
              ? raw.id
              : undefined;
    const isNotification = id === undefined;
    const rpcId = id ?? null;
    const method = raw.method;

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
        return null;
    }

    if (method === 'initialize') {
        if (isNotification) {
            return null;
        }
        return {
            jsonrpc: '2.0',
            id: rpcId,
            result: {
                protocolVersion: MCP_PROTOCOL_VERSION,
                capabilities: {
                    tools: { listChanged: false },
                },
                serverInfo: {
                    name: STDIO_SERVER_NAME,
                    version: STDIO_SERVER_VERSION,
                },
                instructions:
                    'SpySERP SERP API local stdio MCP proxy. Configure SPYSERP_API_KEY (and optional SPYSERP_API_BASE_URL, default https://serpapi.spyserp.com).',
            },
        };
    }

    if (method === 'ping') {
        return isNotification ? null : { jsonrpc: '2.0', id: rpcId, result: {} };
    }

    if (method === 'tools/list') {
        if (isNotification) {
            return null;
        }
        if (!client.hasApiKey()) {
            return {
                jsonrpc: '2.0',
                id: rpcId,
                result: { tools: FALLBACK_TOOL_DEFINITIONS },
            };
        }
        return client.forwardRpc({
            jsonrpc: '2.0',
            id: rpcId,
            method: 'tools/list',
            ...(raw.params !== undefined ? { params: raw.params } : {}),
        });
    }

    if (method === 'tools/call') {
        if (!client.hasApiKey()) {
            if (isNotification) {
                return null;
            }
            return {
                jsonrpc: '2.0',
                id: rpcId,
                result: {
                    content: [
                        {
                            type: 'text',
                            text: 'missing_api_key: Set SPYSERP_API_KEY environment variable to a valid SpySERP SERP API key (ss_live_... or spk_...).',
                        },
                    ],
                    isError: true,
                },
            };
        }
        return client.forwardRpc({
            jsonrpc: '2.0',
            ...(id !== undefined ? { id } : {}),
            method: 'tools/call',
            ...(raw.params !== undefined ? { params: raw.params } : {}),
        });
    }

    if (isNotification) {
        return null;
    }
    return makeRpcError(rpcId, -32601, `Method not found: ${method}`);
}

export interface StdioServerOptions {
    client: SpySerpRemoteMcpClient;
    stdin: Readable;
    stdout: Writable;
    stderr?: Writable;
}

/**
 * Runs newline-delimited JSON-RPC 2.0 MCP server over stdin/stdout (never logs to stdout).
 */
export function startStdioMcpServer(opts: StdioServerOptions): { stop: () => void } {
    const { client, stdin, stdout, stderr } = opts;
    let buffer = '';
    let stopped = false;
    let pending = Promise.resolve();

    const writeMessage = (msg: JsonRpcMessage): void => {
        if (stopped || stdout.destroyed || stdout.writableEnded) {
            return;
        }
        stdout.write(`${JSON.stringify(msg)}\n`);
    };

    const processLine = async (line: string): Promise<void> => {
        const trimmed = line.trim();
        if (!trimmed) {
            return;
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(trimmed);
        } catch {
            writeMessage(makeRpcError(null, -32700, 'Parse error: invalid JSON'));
            return;
        }

        try {
            if (Array.isArray(parsed)) {
                const replies: JsonRpcMessage[] = [];
                for (const item of parsed) {
                    const reply = await handleStdioRpcMessage(client, item);
                    if (reply !== null) {
                        replies.push(reply);
                    }
                }
                if (replies.length > 0 && !stopped && !stdout.destroyed && !stdout.writableEnded) {
                    stdout.write(`${JSON.stringify(replies)}\n`);
                }
                return;
            }
            const reply = await handleStdioRpcMessage(client, parsed);
            if (reply !== null) {
                writeMessage(reply);
            }
        } catch (err) {
            stderr?.write(
                `[@spyserp/serp-api-mcp] unhandled error: ${err instanceof Error ? err.message : String(err)}\n`
            );
        }
    };

    const onData = (chunk: Buffer | string): void => {
        if (stopped) {
            return;
        }
        buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
        while (true) {
            const newlineIdx = buffer.indexOf('\n');
            if (newlineIdx === -1) {
                break;
            }
            const line = buffer.slice(0, newlineIdx);
            buffer = buffer.slice(newlineIdx + 1);
            pending = pending.then(() => processLine(line));
        }
    };

    const onEnd = (): void => {
        if (buffer.trim()) {
            const tail = buffer;
            buffer = '';
            pending = pending.then(() => processLine(tail));
        }
    };

    stdin.on('data', onData);
    stdin.on('end', onEnd);

    return {
        stop: () => {
            stopped = true;
            stdin.off('data', onData);
            stdin.off('end', onEnd);
        },
    };
}
