# awesome-directory-mcp
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-buttercannfly-awesome-directory-mcp-33cfe87f/badge.svg)](https://www.tensorblock.co/mcp/servers/github-buttercannfly-awesome-directory-mcp-33cfe87f)
[![Web Directory](https://img.shields.io/badge/web_hub-1200%2B_verified_tools-2563eb?style=flat-square)](https://buttercannfly.github.io/awesome/)
[![RSS Feed](https://img.shields.io/badge/RSS-live_feed-f97316?style=flat-square)](https://buttercannfly.github.io/awesome/feed.xml)

Zero-install **Remote Streamable HTTP & stdio MCP server** to search, discover trending tools, generate tool stacks, and copy install configs across **11 CI-curated open-source awesome directories** (**1,200+ live-verified entries** covering MCP servers, Claude Code, AI agents, AI tools, devtools, SEO/GEO tools, Agent Skills, vibe coding, SaaS alternatives, Chrome extensions, and browser/indie games).

* **Web Hub:** [buttercannfly.github.io/awesome/](https://buttercannfly.github.io/awesome/)
* **Live Remote MCP Endpoint:** `https://awesome-directory-mcp.aipexassistant.workers.dev/mcp`
* **RSS Feed:** [buttercannfly.github.io/awesome/feed.xml](https://buttercannfly.github.io/awesome/feed.xml)

## Option 1: Zero-Install Remote MCP (Recommended)

Connect directly to the free read-only Cloudflare Workers Streamable HTTP endpoint — nothing to clone or install:

### Claude Code (1 line)
```bash
claude mcp add --transport http awesome-directory https://awesome-directory-mcp.aipexassistant.workers.dev/mcp
```

### Cursor / Claude Desktop / Any Streamable HTTP Client
```json
{
  "mcpServers": {
    "awesome-directory": {
      "url": "https://awesome-directory-mcp.aipexassistant.workers.dev/mcp"
    }
  }
}
```

## Option 2: Local stdio via `npx` (No Clone Needed)

```json
{
  "mcpServers": {
    "awesome-directory": {
      "command": "npx",
      "args": ["-y", "github:buttercannfly/awesome-directory-mcp"]
    }
  }
}
```

Or clone locally:
```bash
git clone https://github.com/buttercannfly/awesome-directory-mcp.git && cd awesome-directory-mcp && npm install
```

Set `GITHUB_TOKEN` (optional) in stdio mode to raise GitHub API rate limits for `check_project_eligibility`.

## Tools Exposed

| Tool | Remote | stdio | Description |
| --- | :---: | :---: | --- |
| **`list_directories`** | ✅ | ✅ | List all 11 directories with live entry counts, categories, RSS feeds, and web/GitHub URLs. |
| **`search_tools`** | ✅ | ✅ | Keyword search across 1,200+ live-verified entries (`directory`, `category`, `language`, `min_stars`, `limit`). |
| **`get_trending_and_new`** | ✅ | ✅ | Discover freshly added tools or highest 7-day star velocity (`sort: "added" \| "rising"`). |
| **`recommend_stack`** | ✅ | ✅ | Build a complementary multi-category open-source stack for any natural-language goal. |
| **`get_install_snippet`** | ✅ | ✅ | Generate copy-paste `claude mcp add`, Cursor/Desktop JSON, or `git clone` commands for any slug. |
| **`get_submission_guide`** | ✅ | ✅ | Return exact `ai-awesome/v1.2` schema rules, valid category IDs, and copy-paste `gh` commands. |
| **`check_project_eligibility`** | — | ✅ | Live pre-flight check (HTTPS reachability incl. HTTP 405/406/OAuth-401 MCP endpoints, repo health, duplicates). |

## Data Freshness

Both the Remote Worker and local stdio server fetch live data from [`https://buttercannfly.github.io/awesome/data/catalog.json`](https://buttercannfly.github.io/awesome/data/catalog.json) (cached 15 minutes at the edge/memory). Local stdio mode falls back gracefully to the bundled `data/catalog-snapshot.json` when offline.

## License

MIT © 2026 [buttercannfly](https://github.com/buttercannfly)
