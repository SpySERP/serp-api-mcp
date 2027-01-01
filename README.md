# SpySERP SERP API MCP server

Official Model Context Protocol (MCP) server for **SpySERP SERP API** (`https://serpapi.spyserp.com`).

Supports **two connection modes**:
1. **Remote Streamable HTTP MCP (recommended, zero install):** `https://serpapi.spyserp.com/mcp` (MCP `2025-03-26`, stateless JSON-RPC 2.0)
2. **Local `stdio` MCP CLI:** built from this repository (the npm package is not published yet), zero runtime dependencies, Node.js `>= 20`, proxies all 6 tools over HTTPS using `SPYSERP_API_KEY`.

---

## Available MCP Tools (6)

| Tool | Mode / Cost | Description |
|---|---|---|
| `google_search` | Live (`×2`: `0.50` / `1.40` / `2.00` cr; Full AI `+0.30`) | Synchronous Google SERP search. Defaults to token-efficient **Markdown** (`format: "markdown" \| "json"`). |
| `google_search_batch_submit` | Batch (`×1`: `0.25` / `0.70` / `1.00` cr; Full AI `+0.15`) | Async batch submission for up to **10,000** queries with shared `defaults` and optional `postback_url`. |
| `google_search_batch_status` | Free (`0` cr) | Progress, ETA, and units accounting for a batch (`batch_id`). |
| `google_search_batch_results` | Free (`0` cr) | Paginated batch results (`offset`, `limit`, `format: "markdown" \| "json"`). |
| `serp_api_calculate_cost` | Free (`0` cr) | Exact cost calculator for single or bulk queries (`1 credit = 100 units`). |
| `serp_api_usage` | Free (`0` cr) | Read-only balance and 24h / 7d / 30d usage summary for the authenticated workspace. |

---

## Quick Setup (`mcp.json`)

### 1. Remote Streamable HTTP (Recommended — Zero Install)

**Claude Code (`.mcp.json`) / Cursor (`.cursor/mcp.json`):**
```json
{
  "mcpServers": {
    "spyserp-serp-api": {
      "type": "http",
      "url": "https://serpapi.spyserp.com/mcp",
      "headers": {
        "Authorization": "Bearer ss_live_YOUR_API_KEY"
      }
    }
  }
}
```

**Claude Code CLI one-liner:**
```bash
claude mcp add --transport http spyserp-serp-api https://serpapi.spyserp.com/mcp \
  --header "Authorization: Bearer ss_live_YOUR_API_KEY"
```

**Antigravity (`mcp_config.json`):**
```json
{
  "mcpServers": {
    "spyserp-serp-api": {
      "serverUrl": "https://serpapi.spyserp.com/mcp",
      "headers": {
        "Authorization": "Bearer ss_live_YOUR_API_KEY"
      }
    }
  }
}
```

**Codex (`~/.codex/config.toml`):**
```toml
[mcp_servers.spyserp_serp_api]
url = "https://serpapi.spyserp.com/mcp"
http_headers = { "Authorization" = "Bearer ss_live_YOUR_API_KEY" }
```

### 2. Local `stdio` (`Claude Desktop`, `Cursor`, `Claude Code`, `Codex`, `Antigravity`)

The npm package is not published yet, so build the server from source:

```bash
git clone https://github.com/SpySERP/serp-api-mcp.git
cd serp-api-mcp
npm ci
npm run build
```

Then use the absolute path to `dist/cli.js` in the config.

**Claude Desktop (`claude_desktop_config.json`) / Cursor (`.cursor/mcp.json`) / Antigravity (`mcp_config.json`):**
```json
{
  "mcpServers": {
    "spyserp-serp-api": {
      "command": "node",
      "args": ["/absolute/path/to/serp-api-mcp/dist/cli.js"],
      "env": {
        "SPYSERP_API_KEY": "ss_live_YOUR_API_KEY"
      }
    }
  }
}
```

**Codex (`~/.codex/config.toml`):**
```toml
[mcp_servers.spyserp_serp_api]
command = "node"
args = ["/absolute/path/to/serp-api-mcp/dist/cli.js"]

[mcp_servers.spyserp_serp_api.env]
SPYSERP_API_KEY = "ss_live_YOUR_API_KEY"
```

### Environment Variables (`stdio`)

- `SPYSERP_API_KEY` *(required)* — SpySERP SERP API key (`ss_live_...` or `spk_...`).
- `SPYSERP_API_BASE_URL` *(optional)* — Defaults to `https://serpapi.spyserp.com`.

---

## Local Development

```bash
npm run typecheck
npm run build
npm test
```
