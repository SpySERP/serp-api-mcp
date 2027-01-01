export const DEFAULT_SPYSERP_API_BASE_URL = 'https://serpapi.spyserp.com';
export const MCP_PROTOCOL_VERSION = '2025-03-26';
export const STDIO_SERVER_NAME = '@spyserp/serp-api-mcp';
export const STDIO_SERVER_VERSION = '0.1.0';

export interface SpySerpMcpClientConfig {
    apiKey: string;
    baseUrl?: string;
    timeoutMs?: number;
}

export interface JsonRpcMessage {
    jsonrpc: '2.0';
    id?: string | number | null;
    method?: string;
    params?: unknown;
    result?: unknown;
    error?: {
        code: number;
        message: string;
        data?: unknown;
    };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Fallback static tool schema list used only when SPYSERP_API_KEY is not yet configured
 * during IDE discovery; whenever SPYSERP_API_KEY is set, tools/list proxies live to POST /mcp.
 */
export const FALLBACK_TOOL_DEFINITIONS: ReadonlyArray<Record<string, unknown>> = [
    {
        name: 'google_search',
        description:
            'Run a live synchronous Google SERP search via SpySERP (Live x2 billing). Defaults to token-efficient Markdown output.',
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['q'],
            properties: {
                q: { type: 'string', minLength: 1, maxLength: 2048 },
                gl: { type: 'string' },
                hl: { type: 'string' },
                location: { type: 'string' },
                device: { type: 'string', enum: ['desktop', 'mobile'], default: 'desktop' },
                depth: { type: 'integer', enum: [10, 30, 100], default: 10 },
                parse_ai: { type: 'string', enum: ['basic', 'full'], default: 'basic' },
                format: { type: 'string', enum: ['markdown', 'json'], default: 'markdown' },
            },
        },
    },
    {
        name: 'google_search_batch_submit',
        description: 'Submit an asynchronous batch of up to 10,000 Google SERP queries (Batch x1 billing).',
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['items'],
            properties: {
                items: { type: 'array', minItems: 1, maxItems: 10000 },
                defaults: { type: 'object' },
                postback_url: { type: 'string' },
                pingback_url: { type: 'string' },
                tag: { type: 'string' },
            },
        },
    },
    {
        name: 'google_search_batch_status',
        description: 'Check status, progress, ETA, and units accounting for a submitted SERP batch.',
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['batch_id'],
            properties: {
                batch_id: { type: 'string', minLength: 1 },
            },
        },
    },
    {
        name: 'google_search_batch_results',
        description: 'Retrieve paginated results for a SERP batch in Markdown (default) or JSON.',
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['batch_id'],
            properties: {
                batch_id: { type: 'string', minLength: 1 },
                offset: { type: 'integer', minimum: 0, default: 0 },
                limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
                format: { type: 'string', enum: ['markdown', 'json'], default: 'markdown' },
            },
        },
    },
    {
        name: 'serp_api_calculate_cost',
        description: 'Calculate exact credit and unit cost without spending credits.',
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                depth: { type: 'integer', minimum: 10, maximum: 100, default: 10 },
                pages: { type: 'integer', minimum: 1, maximum: 10 },
                mode: { type: 'string', enum: ['batch', 'live', 'live_sync', 'live_async'], default: 'live_sync' },
                parse_ai: { type: 'string', enum: ['basic', 'inline', 'full'], default: 'basic' },
                store_html: { type: 'string', enum: ['none', 'inline', 'stored'], default: 'none' },
                html_mode: { type: 'string', enum: ['slim', 'raw'], default: 'slim' },
                count: { type: 'integer', minimum: 1, maximum: 1000000, default: 1 },
            },
        },
    },
    {
        name: 'serp_api_usage',
        description: 'Read-only workspace SERP API balance and 24h / 7d / 30d usage summary.',
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {},
        },
    },
];

export class SpySerpRemoteMcpClient {
    private readonly apiKey: string;
    private readonly mcpUrl: string;
    private readonly timeoutMs: number;

    constructor(config: SpySerpMcpClientConfig) {
        this.apiKey = config.apiKey.trim();
        const base = (config.baseUrl || DEFAULT_SPYSERP_API_BASE_URL).trim().replace(/\/+$/, '');
        this.mcpUrl = base.endsWith('/mcp') ? base : `${base}/mcp`;
        this.timeoutMs = config.timeoutMs ?? 120_000;
    }

    public hasApiKey(): boolean {
        return this.apiKey.length > 0;
    }

    public getEndpointUrl(): string {
        return this.mcpUrl;
    }

    public async forwardRpc(request: JsonRpcMessage): Promise<JsonRpcMessage | null> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        try {
            const response = await fetch(this.mcpUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    Authorization: `Bearer ${this.apiKey}`,
                    'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
                },
                body: JSON.stringify(request),
                signal: controller.signal,
            });

            if (response.status === 202 || response.status === 204) {
                return null;
            }

            const text = await response.text();
            let parsed: unknown = null;
            if (text.trim() !== '') {
                try {
                    parsed = JSON.parse(text);
                } catch {
                    parsed = null;
                }
            }

            if (!response.ok) {
                let errMsg = `HTTP ${response.status} from ${this.mcpUrl}`;
                if (isRecord(parsed) && isRecord(parsed.error) && typeof parsed.error.message === 'string') {
                    errMsg = `HTTP ${response.status}: ${parsed.error.message}`;
                }
                if (request.id === undefined) {
                    return null;
                }
                if (request.method === 'tools/call') {
                    return {
                        jsonrpc: '2.0',
                        id: request.id,
                        result: {
                            content: [{ type: 'text', text: errMsg }],
                            isError: true,
                        },
                    };
                }
                return {
                    jsonrpc: '2.0',
                    id: request.id,
                    error: {
                        code: response.status === 401 ? -32001 : -32000,
                        message: errMsg,
                    },
                };
            }

            if (isRecord(parsed) && parsed.jsonrpc === '2.0') {
                const rpcMsg: JsonRpcMessage = { jsonrpc: '2.0' };
                if (
                    typeof parsed.id === 'string' ||
                    typeof parsed.id === 'number' ||
                    parsed.id === null
                ) {
                    rpcMsg.id = parsed.id;
                }
                if (typeof parsed.method === 'string') {
                    rpcMsg.method = parsed.method;
                }
                if (parsed.params !== undefined) {
                    rpcMsg.params = parsed.params;
                }
                if (parsed.result !== undefined) {
                    rpcMsg.result = parsed.result;
                }
                if (
                    isRecord(parsed.error) &&
                    typeof parsed.error.code === 'number' &&
                    typeof parsed.error.message === 'string'
                ) {
                    rpcMsg.error = {
                        code: parsed.error.code,
                        message: parsed.error.message,
                        ...(parsed.error.data !== undefined ? { data: parsed.error.data } : {}),
                    };
                }
                return rpcMsg;
            }
            if (request.id === undefined) {
                return null;
            }
            return {
                jsonrpc: '2.0',
                id: request.id,
                error: {
                    code: -32603,
                    message: 'Invalid JSON-RPC response from SpySERP MCP endpoint',
                },
            };
        } catch (err) {
            if (request.id === undefined) {
                return null;
            }
            const msg = err instanceof Error ? err.message : String(err);
            if (request.method === 'tools/call') {
                return {
                    jsonrpc: '2.0',
                    id: request.id,
                    result: {
                        content: [{ type: 'text', text: `transport_error: ${msg}` }],
                        isError: true,
                    },
                };
            }
            return {
                jsonrpc: '2.0',
                id: request.id,
                error: {
                    code: -32000,
                    message: `transport_error: ${msg}`,
                },
            };
        } finally {
            clearTimeout(timer);
        }
    }
}
