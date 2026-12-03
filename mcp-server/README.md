# ADIA v2.5.1 MCP Server

Lightweight **Model Context Protocol (`FastMCP`)** stdio server exposing ADIA's 5 read-only, tenant-scoped business analytics & `pgvector` tools (`search_business_knowledge`, `get_sales_summary`, `get_top_products`, `get_open_days_status`, `simulate_order_pricing`) to external AI coding agents (Antigravity, Cursor, Claude Desktop).

## Tenant Isolation & Abuse Guards

- `ADIA_TENANT_USER_ID` is bound at process startup from the server environment — external MCP callers cannot query or override another tenant's `user_id`.
- Per-process sliding-window rate limit (`60 calls/min`), bounded `items_json` (`<= 8192` chars), and bounded date queries (`<= 366` days).

## Client Configuration Example

```json
{
  "mcpServers": {
    "adia": {
      "command": "/path/to/adia/ai-service/.venv/bin/python",
      "args": ["/path/to/adia/mcp-server/server.py"],
      "env": {
        "DATABASE_URL": "postgresql://...",
        "ADIA_TENANT_USER_ID": "1",
        "EMBEDDING_PROVIDER": "onnx"
      }
    }
  }
}
```
