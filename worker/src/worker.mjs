const LIVE_CATALOG_URL = 'https://buttercannfly.github.io/awesome/data/catalog.json';
const HUB_URL = 'https://buttercannfly.github.io/awesome/';
const CACHE_TTL_SEC = 900; // 15 minutes
const CACHE_TTL_MS = CACHE_TTL_SEC * 1000;
const PROTOCOL_VERSION = '2025-03-26';
const SERVER_INFO = { name: 'awesome-directory-mcp', version: '1.1.0' };

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Accept, Authorization, MCP-Protocol-Version, Mcp-Session-Id',
  'Access-Control-Expose-Headers': 'MCP-Protocol-Version, Mcp-Session-Id',
  'Access-Control-Max-Age': '86400',
};

let isolateCatalog = null;
let isolateCachedAt = 0;

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function logEvent(event, extra = {}) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), event, ...extra }));
}

async function getCatalog(ctx) {
  if (isolateCatalog && Date.now() - isolateCachedAt < CACHE_TTL_MS) {
    return isolateCatalog;
  }
  const cacheKey = new Request('https://cache.awesome-directory-mcp.local/catalog.json', {
    method: 'GET',
  });
  let cache = null;
  try {
    cache = caches.default;
    const cached = await cache.match(cacheKey);
    if (cached) {
      const data = await cached.json();
      if (Array.isArray(data?.directories) && Array.isArray(data?.entries)) {
        isolateCatalog = data;
        isolateCachedAt = Date.now();
        return data;
      }
    }
  } catch {
    // proceed to upstream fetch
  }

  const res = await fetch(LIVE_CATALOG_URL, {
    headers: { 'User-Agent': 'awesome-directory-mcp-worker/1.1' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    if (isolateCatalog) return isolateCatalog;
    throw new Error(`Upstream catalog HTTP ${res.status}`);
  }
  const text = await res.text();
  const data = JSON.parse(text);
  if (!Array.isArray(data?.directories) || !Array.isArray(data?.entries)) {
    throw new Error('Upstream catalog payload invalid');
  }

  isolateCatalog = data;
  isolateCachedAt = Date.now();
  if (cache && ctx?.waitUntil) {
    const cacheRes = new Response(text, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': `public, max-age=${CACHE_TTL_SEC}`,
      },
    });
    ctx.waitUntil(cache.put(cacheKey, cacheRes).catch(() => {}));
  }
  return data;
}

function scoreEntry(entry, tokens) {
  if (!tokens.length) return 1;
  const name = String(entry.name || '').toLowerCase();
  const desc = String(entry.description || '').toLowerCase();
  const tags = Array.isArray(entry.tags) ? entry.tags.join(' ').toLowerCase() : '';
  const cat = String(entry.category || '').toLowerCase();
  const dir = String(entry.directory || '').toLowerCase();
  let score = 0;
  for (const tok of tokens) {
    if (name.includes(tok)) score += 6;
    if (tags.includes(tok)) score += 4;
    if (cat.includes(tok)) score += 3;
    if (desc.includes(tok)) score += 2;
    if (dir.includes(tok)) score += 1;
  }
  return score;
}

function isRemoteMcpEntry(entry) {
  const url = String(entry?.url || '').trim();
  if (/^https:\/\/github\.com\//i.test(url)) return false;
  if (/\/(mcp|sse)(\/|$)/i.test(url)) return true;
  return entry?.category === 'remote-mcp' && Boolean(url);
}

function buildInstallSnippet(entry, client = 'claude-code') {
  const slug = String(entry.slug || entry.name || 'tool')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-|-$/g, '') || 'tool';
  const remote = isRemoteMcpEntry(entry);
  const url = entry.url || '';
  const github = entry.github || (/^https:\/\/github\.com\//i.test(url) ? url : null);
  const base = {
    slug: entry.slug,
    name: entry.name,
    directory: entry.directory,
    url,
    github,
    remote_mcp: remote,
    stars: entry.stars ?? null,
    language: entry.language || null,
    license: entry.license || null,
    web_entry_url: `${HUB_URL}${entry.short_slug}/#${entry.slug}`,
  };

  if (remote) {
    const httpJson = { mcpServers: { [slug]: { url } } };
    const cursorJson = { mcpServers: { [slug]: { url } } };
    const claudeCodeCmd = `claude mcp add --transport http ${slug} ${url}`;
    const selected =
      client === 'cursor'
        ? JSON.stringify(cursorJson, null, 2)
        : client === 'claude-desktop'
          ? JSON.stringify(httpJson, null, 2)
          : claudeCodeCmd;
    return {
      ...base,
      client,
      recommended_snippet: selected,
      claude_code_command: claudeCodeCmd,
      mcp_json_config: httpJson,
      note: 'Remote Streamable HTTP / SSE MCP endpoint — zero local install required. Some servers may prompt for OAuth or API keys on first connect.',
    };
  }

  const cloneCmd = github ? `git clone ${github}.git` : null;
  return {
    ...base,
    client,
    recommended_snippet: cloneCmd || url,
    git_clone_command: cloneCmd,
    note: github
      ? 'Open-source repository — check its README for exact runtime/stdio arguments before adding to your MCP client.'
      : 'Web tool / directory listing — open the primary URL directly.',
  };
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'want', 'need',
  'tool', 'tools', 'help', 'using', 'use', 'best', 'good', 'free', 'open', 'source',
  'build', 'make', 'create', 'app', 'apps', 'server', 'servers', 'agent', 'agents',
]);

function tokenizeGoal(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9.+-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

const TOOL_DEFINITIONS = [
  {
    name: 'list_directories',
    description:
      'List all 11 CI-curated awesome directories with live entry counts, categories, active maintenance rules, RSS feeds, and web/GitHub URLs.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'search_tools',
    description:
      'Search 1,200+ live-verified open-source AI tools, MCP servers, agent skills, SEO tools, dev tools, Chrome extensions, and browser games.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'Search keywords, e.g. "playwright", "lighthouse", "rag", "puzzle".' },
        directory: { type: 'string', description: 'Optional directory repo name (e.g. "awesome-mcp-servers").' },
        category: { type: 'string', description: 'Optional category ID inside the directory.' },
        language: { type: 'string', description: 'Optional programming language filter (e.g. "TypeScript", "Python").' },
        min_stars: { type: 'integer', minimum: 0, description: 'Optional minimum GitHub stars filter.' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 15, description: 'Maximum results to return.' },
      },
    },
  },
  {
    name: 'get_trending_and_new',
    description:
      'Discover freshly added live-verified entries or rising projects with the highest 7-day star velocity across the 11 directories.',
    inputSchema: {
      type: 'object',
      properties: {
        directory: { type: 'string', description: 'Optional directory repo name or short slug.' },
        days: { type: 'integer', minimum: 1, maximum: 90, default: 14, description: 'Lookback window in days for newly added entries.' },
        sort: { type: 'string', enum: ['added', 'rising'], default: 'added', description: 'Sort by newest additions or 7-day rising stars.' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 15, description: 'Maximum results to return.' },
      },
    },
  },
  {
    name: 'recommend_stack',
    description:
      'Recommend a complementary multi-category open-source tool stack for a natural-language goal (e.g. "browser automation + seo audit + invoicing").',
    inputSchema: {
      type: 'object',
      required: ['goal'],
      properties: {
        goal: { type: 'string', description: 'Describe what you are building or trying to automate.' },
        language: { type: 'string', description: 'Optional preferred programming language.' },
        prefer_remote: { type: 'boolean', default: false, description: 'Prefer hosted/remote MCP endpoints when available.' },
        limit: { type: 'integer', minimum: 2, maximum: 12, default: 6, description: 'Number of tools to include in the stack.' },
      },
    },
  },
  {
    name: 'get_install_snippet',
    description:
      'Generate ready-to-copy install/connect commands and JSON config (Claude Code, Claude Desktop, Cursor) for any entry by slug or name.',
    inputSchema: {
      type: 'object',
      required: ['slug'],
      properties: {
        slug: { type: 'string', description: 'Entry slug (e.g. "context7-mcp") or exact/partial name.' },
        client: { type: 'string', enum: ['claude-code', 'claude-desktop', 'cursor'], default: 'claude-code' },
      },
    },
  },
  {
    name: 'get_submission_guide',
    description:
      'Return exact ai-awesome/v1.2 schema rules, valid category IDs, CI quality checks, and copy-paste gh/curl submission commands for a directory.',
    inputSchema: {
      type: 'object',
      required: ['directory'],
      properties: {
        directory: { type: 'string', description: 'Target directory name (e.g. "awesome-mcp-servers").' },
      },
    },
  },
];

function executeTool(name, args, catalog, workerOrigin) {
  const safeArgs = args && typeof args === 'object' ? args : {};
  const entries = catalog.entries || [];
  const activeEntries = entries.filter((e) => e.health_status !== 'stale');

  if (name === 'list_directories') {
    return {
      protocol: catalog.protocol || 'ai-awesome/v1.2',
      hub_url: catalog.hub_url || HUB_URL,
      remote_mcp_url: `${workerOrigin}/mcp`,
      rss_feed_url: `${HUB_URL}feed.xml`,
      total_entries: catalog.total_entries,
      updated_at: catalog.updated_at,
      directories: catalog.directories.map((d) => ({
        repo: d.repo,
        full_name: d.full_name,
        title: d.title,
        entry_count: d.entry_count,
        short_focus: d.consumer_tagline || d.short_focus,
        github_url: d.github_url,
        web_url: d.web_url,
        feed_url: `${HUB_URL}${d.short_slug}/feed.xml`,
        index_url: d.index_url,
        max_inactive_days: d.max_inactive_days,
        require_mcp_signal: Boolean(d.require_mcp_signal),
        categories: d.categories,
      })),
    };
  }

  if (name === 'search_tools') {
    const query = String(safeArgs.query || '').trim();
    if (!query) throw new Error('Argument "query" is required.');
    const tokens = query.toLowerCase().split(/\s+/).map((t) => t.trim()).filter((t) => t.length >= 2);
    const dirFilter = safeArgs.directory ? String(safeArgs.directory).toLowerCase().replace(/^buttercannfly\//, '') : null;
    const catFilter = safeArgs.category ? String(safeArgs.category).toLowerCase() : null;
    const langFilter = safeArgs.language ? String(safeArgs.language).toLowerCase() : null;
    const minStars = typeof safeArgs.min_stars === 'number' ? safeArgs.min_stars : null;
    const limit = Math.min(50, Math.max(1, Number(safeArgs.limit) || 15));

    const matches = [];
    for (const entry of activeEntries) {
      if (dirFilter && entry.directory.toLowerCase() !== dirFilter && entry.short_slug !== dirFilter) continue;
      if (catFilter && String(entry.category || '').toLowerCase() !== catFilter) continue;
      if (langFilter && String(entry.language || '').toLowerCase() !== langFilter) continue;
      if (minStars !== null && (entry.stars || 0) < minStars) continue;
      const relevance = scoreEntry(entry, tokens);
      if (relevance <= 0) continue;
      matches.push({ entry, relevance });
    }
    matches.sort((a, b) => {
      if (b.relevance !== a.relevance) return b.relevance - a.relevance;
      return (b.entry.stars || 0) - (a.entry.stars || 0);
    });
    const sliced = matches.slice(0, limit).map((m) => m.entry);
    return { query, total_matches: matches.length, returned: sliced.length, results: sliced };
  }

  if (name === 'get_trending_and_new') {
    const dirFilter = safeArgs.directory ? String(safeArgs.directory).toLowerCase().replace(/^buttercannfly\//, '') : null;
    const days = Math.min(90, Math.max(1, Number(safeArgs.days) || 14));
    const sort = safeArgs.sort === 'rising' ? 'rising' : 'added';
    const limit = Math.min(50, Math.max(1, Number(safeArgs.limit) || 15));
    const cutoffDate = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);

    let list = activeEntries.filter((e) => {
      if (dirFilter && e.directory.toLowerCase() !== dirFilter && e.short_slug !== dirFilter) return false;
      return true;
    });

    if (sort === 'added') {
      const recent = list.filter((e) => e.added_at && e.added_at >= cutoffDate);
      list = (recent.length ? recent : list).slice().sort((a, b) => {
        const ad = String(b.added_at || '').localeCompare(String(a.added_at || ''));
        if (ad !== 0) return ad;
        return (Number.isInteger(b.stars) ? b.stars : -1) - (Number.isInteger(a.stars) ? a.stars : -1);
      });
    } else {
      const withDelta = list.filter((e) => (e.stars_delta_7d || 0) > 0);
      if (withDelta.length >= 3) {
        list = withDelta.slice().sort((a, b) => (b.stars_delta_7d || 0) - (a.stars_delta_7d || 0));
      } else {
        list = list.slice().sort((a, b) => {
          const bd = b.stars_delta_7d || 0;
          const ad = a.stars_delta_7d || 0;
          if (bd !== ad) return bd - ad;
          const pd = String(b.pushed_at || '').localeCompare(String(a.pushed_at || ''));
          if (pd !== 0) return pd;
          return (b.stars || 0) - (a.stars || 0);
        });
      }
    }

    const results = list.slice(0, limit);
    return { sort, days, total_candidates: list.length, returned: results.length, results };
  }

  if (name === 'recommend_stack') {
    const goal = String(safeArgs.goal || '').trim();
    if (!goal) throw new Error('Argument "goal" is required.');
    const tokens = tokenizeGoal(goal);
    const searchTokens = tokens.length ? tokens : goal.toLowerCase().split(/\s+/).filter((t) => t.length >= 2);
    const langFilter = safeArgs.language ? String(safeArgs.language).toLowerCase() : null;
    const preferRemote = Boolean(safeArgs.prefer_remote);
    const limit = Math.min(12, Math.max(2, Number(safeArgs.limit) || 6));

    const scored = [];
    for (const entry of activeEntries) {
      let score = scoreEntry(entry, searchTokens);
      if (score <= 0) continue;
      if (langFilter && String(entry.language || '').toLowerCase() === langFilter) score += 3;
      if (preferRemote && isRemoteMcpEntry(entry)) score += 4;
      if (entry.verified_badge) score += 2;
      if ((entry.stars || 0) >= 1000) score += 2;
      else if ((entry.stars || 0) >= 50) score += 1;
      scored.push({ entry, score });
    }
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (b.entry.stars || 0) - (a.entry.stars || 0);
    });

    const selected = [];
    const seenUrls = new Set();
    const catCounts = new Map();
    for (const item of scored) {
      const key = `${item.entry.directory}:${item.entry.category}`;
      if ((catCounts.get(key) || 0) >= 2) continue;
      if (seenUrls.has(item.entry.url)) continue;
      selected.push({
        ...item.entry,
        relevance_score: item.score,
        install: buildInstallSnippet(item.entry, 'claude-code').recommended_snippet,
      });
      seenUrls.add(item.entry.url);
      catCounts.set(key, (catCounts.get(key) || 0) + 1);
      if (selected.length >= limit) break;
    }

    return { goal, tokens: searchTokens, returned: selected.length, stack: selected };
  }

  if (name === 'get_install_snippet') {
    const rawSlug = String(safeArgs.slug || '').trim().toLowerCase();
    if (!rawSlug) throw new Error('Argument "slug" is required.');
    const client = ['claude-code', 'claude-desktop', 'cursor'].includes(safeArgs.client)
      ? safeArgs.client
      : 'claude-code';
    const match =
      entries.find((e) => String(e.slug || '').toLowerCase() === rawSlug) ||
      entries.find((e) => String(e.name || '').toLowerCase() === rawSlug) ||
      entries.find((e) => String(e.slug || '').toLowerCase().includes(rawSlug) || String(e.name || '').toLowerCase().includes(rawSlug));
    if (!match) {
      return { found: false, slug: rawSlug, message: `No entry matched "${rawSlug}". Try search_tools first.` };
    }
    return { found: true, ...buildInstallSnippet(match, client) };
  }

  if (name === 'get_submission_guide') {
    const targetKey = String(safeArgs.directory || '').toLowerCase().replace(/^buttercannfly\//, '');
    const dir = catalog.directories.find(
      (d) => d.repo.toLowerCase() === targetKey || d.short_slug === targetKey
    );
    if (!dir) {
      throw new Error(`Directory "${safeArgs.directory}" not found. Available: ${catalog.directories.map((d) => d.repo).join(', ')}`);
    }
    const samplePayload = {
      name: 'Your Project Name',
      url: 'https://github.com/owner/repo',
      description: 'Concise neutral one-line summary (15-260 chars, no hype wording).',
      category: dir.categories[0]?.id || 'other',
      tags: ['open-source', 'tool'],
      submitted_by_ai: true,
      agent: 'claude-code',
      affiliation: true,
    };
    return {
      protocol: 'ai-awesome/v1.2',
      repo: dir.full_name,
      github_url: dir.github_url,
      web_url: dir.web_url,
      star_required: false,
      account_anti_spam_check: 'age_days >= 7 or public_repos >= 1',
      fair_listing_limits: 'max 2 entries per domain, max 3 per submitter per repo',
      auto_converts_readme_pr: true,
      valid_categories: dir.categories,
      gh_commands: [
        `gh issue create --repo ${dir.full_name} --title "[Submit] Your Project Name" --label "submission" --body '${JSON.stringify(samplePayload)}'`,
      ],
      agents_md_url: `https://raw.githubusercontent.com/${dir.full_name}/main/AGENTS.md`,
    };
  }

  throw new Error(`Unknown tool: ${name}`);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const workerOrigin = url.origin;

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === '/' || url.pathname === '/health') {
      try {
        const catalog = await getCatalog(ctx);
        return jsonResponse({
          status: 'ok',
          server: SERVER_INFO,
          protocol_version: PROTOCOL_VERSION,
          mcp_endpoint: `${workerOrigin}/mcp`,
          hub_url: HUB_URL,
          rss_feed: `${HUB_URL}feed.xml`,
          directories: catalog.directory_count,
          total_entries: catalog.total_entries,
          updated_at: catalog.updated_at,
          tools: TOOL_DEFINITIONS.map((t) => t.name),
          quick_connect: {
            claude_code: `claude mcp add --transport http awesome-directory ${workerOrigin}/mcp`,
            mcp_json: { mcpServers: { 'awesome-directory': { url: `${workerOrigin}/mcp` } } },
          },
        });
      } catch (err) {
        logEvent('health_error', { error: err.message });
        return jsonResponse({ status: 'error', message: err.message }, 502);
      }
    }

    if (url.pathname !== '/mcp') {
      return jsonResponse({ error: 'Not found', mcp_endpoint: `${workerOrigin}/mcp` }, 404);
    }

    if (request.method === 'GET') {
      return jsonResponse(
        {
          jsonrpc: '2.0',
          error: {
            code: -32000,
            message: 'Stateless Streamable HTTP MCP server: use HTTP POST with JSON-RPC 2.0 body.',
          },
          id: null,
        },
        405,
        { Allow: 'POST, OPTIONS' }
      );
    }

    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed' }, 405, { Allow: 'POST, OPTIONS' });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse(
        { jsonrpc: '2.0', error: { code: -32700, message: 'Parse error: invalid JSON.' }, id: null },
        400
      );
    }

    const handleOne = async (msg) => {
      if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
        return { jsonrpc: '2.0', error: { code: -32600, message: 'Invalid JSON-RPC request.' }, id: msg?.id ?? null };
      }
      const { id, method, params } = msg;

      if (method.startsWith('notifications/')) {
        return null;
      }

      if (method === 'initialize') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO,
          },
        };
      }

      if (method === 'ping') {
        return { jsonrpc: '2.0', id, result: {} };
      }

      if (method === 'tools/list') {
        return { jsonrpc: '2.0', id, result: { tools: TOOL_DEFINITIONS } };
      }

      if (method === 'tools/call') {
        const toolName = String(params?.name || '');
        const toolArgs = params?.arguments || {};
        try {
          const catalog = await getCatalog(ctx);
          const result = executeTool(toolName, toolArgs, catalog, workerOrigin);
          logEvent('tool_call', { tool: toolName });
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            },
          };
        } catch (err) {
          logEvent('tool_error', { tool: toolName, error: err.message });
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify({ error: err.message }) }],
              isError: true,
            },
          };
        }
      }

      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      };
    };

    if (Array.isArray(body)) {
      const responses = (await Promise.all(body.map(handleOne))).filter(Boolean);
      if (responses.length === 0) return new Response(null, { status: 202, headers: CORS_HEADERS });
      return jsonResponse(responses, 200);
    }

    const resObj = await handleOne(body);
    if (!resObj) {
      return new Response(null, { status: 202, headers: CORS_HEADERS });
    }
    return jsonResponse(resObj, 200);
  },
};
