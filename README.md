# awesome-directory-mcp
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-buttercannfly-awesome-directory-mcp-33cfe87f/badge.svg)](https://www.tensorblock.co/mcp/servers/github-buttercannfly-awesome-directory-mcp-33cfe87f)


Official MCP server for searching and checking eligibility across **11 CI-curated open-source awesome directories** (**1,120+ live-verified entries** covering MCP servers, SEO/GEO tools, AI skills, Claude Code, AI agents, devtools, vibe coding, SaaS directories, Chrome extensions, and browser/indie games).

Web index: [buttercannfly.github.io/awesome](https://buttercannfly.github.io/awesome/)

## Tools Exposed

1. **`list_directories`** — List all 11 directories with live entry counts, categories, active maintenance windows, and machine index URLs.
2. **`search_tools`** — Keyword search with optional `directory`, `category`, `language`, `min_stars`, and `limit` filters across all verified entries.
3. **`get_submission_guide`** — Return exact `ai-awesome/v1.2` submission rules, valid category IDs, CI quality checks, and copy-paste `gh` CLI commands.
4. **`check_project_eligibility`** — Pre-flight check any project URL (HTTPS reachability, GitHub public/non-archived/non-fork/180-day activity, MCP signal check, and duplicate detection) before opening an Issue or PR.

## Quick Setup

```bash
git clone https://github.com/buttercannfly/awesome-directory-mcp.git
cd awesome-directory-mcp
npm install
```

### Claude Code / Codex / Cursor / MCP Client Config

```json
{
  "mcpServers": {
    "awesome-directory": {
      "command": "node",
      "args": ["/absolute/path/to/awesome-directory-mcp/src/index.mjs"]
    }
  }
}
```

Set `GITHUB_TOKEN` (optional) in the server environment to raise GitHub API rate limits for `check_project_eligibility`.

## Data Freshness

The server fetches live data from [`https://buttercannfly.github.io/awesome/data/catalog.json`](https://buttercannfly.github.io/awesome/data/catalog.json) (cached 15 minutes in memory) and falls back gracefully to the bundled `data/catalog-snapshot.json` when offline.

## License

MIT © 2026 [buttercannfly](https://github.com/buttercannfly)
