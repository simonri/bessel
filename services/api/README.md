# API

FastAPI server, MCP server and Dramatiq worker. [ARCHITECTURE.md](../../ARCHITECTURE.md#backend) explains how it works.

```bash
docker compose up -d       # PostgreSQL and Redis
uv run task db_migrate
uv run task api            # http://127.0.0.1:8100, docs at /docs
uv run task worker
uv run task test
```
