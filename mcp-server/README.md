# ADIA v2.5 MCP Server

Lightweight **Model Context Protocol (MCP)** stdio server exposing ADIA's 5 read-only, tenant-scoped business analytics & `pgvector` tools (`search_business_knowledge`, `get_sales_summary`, `get_top_products`, `get_open_days_status`, `simulate_order_pricing`) to external AI coding agents (Antigravity, Cursor, Claude Desktop).

## Tenant Isolation

`ADIA_TENANT_USER_ID` is bound at process startup from the server environment — external MCP callers cannot query or override another tenant's `user_id`.

## Client Configuration Example

```json
{
  "mcpServers": {
    "adia": {
      "command": "c:/Users/Usuario/Projects/adia/adia/ai-service/.venv/Scripts/python.exe",
      "args": ["c:/Users/Usuario/Projects/adia/adia/mcp-server/server.py"],
      "env": {
        "DATABASE_URL": "postgresql://...",
        "ADIA_TENANT_USER_ID": "1",
        "EMBEDDING_PROVIDER": "onnx"
      }
    }
  }
}
```
