#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_PATH = path.resolve(__dirname, '..', 'data', 'catalog-snapshot.json');
const LIVE_CATALOG_URL = 'https://buttercannfly.github.io/awesome/data/catalog.json';
const HUB_URL = 'https://buttercannfly.github.io/awesome/';
const CACHE_TTL_MS = 15 * 60 * 1000;

let cachedCatalog = null;
let cachedAt = 0;

function loadSnapshot() {
  const raw = fs.readFileSync(SNAPSHOT_PATH, 'utf8');
  return JSON.parse(raw);
}

async function getCatalog() {
  if (cachedCatalog && Date.now() - cachedAt < CACHE_TTL_MS) {
    return cachedCatalog;
  }
  try {
    const res = await fetch(LIVE_CATALOG_URL, {
      headers: { 'User-Agent': 'awesome-directory-mcp/1.1' },
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.directories) && Array.isArray(data?.entries)) {
        cachedCatalog = data;
        cachedAt = Date.now();
        return cachedCatalog;
      }
    }
  } catch {
    // Fallback cleanly to bundled offline snapshot
  }
  cachedCatalog = loadSnapshot();
  cachedAt = Date.now();
  return cachedCatalog;
}

function normalizeUrl(rawUrl) {
  const parsed = new URL(String(rawUrl || '').trim());
  parsed.protocol = parsed.protocol.toLowerCase();
  parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
  parsed.hash = '';
  for (const k of Array.from(parsed.searchParams.keys())) {
    if (k.toLowerCase().startsWith('utm_') || ['ref', 'fbclid', 'gclid'].includes(k.toLowerCase())) {
      parsed.searchParams.delete(k);
    }
  }
  let out = parsed.toString();
  if (out.endsWith('/')) out = out.slice(0, -1);
  return out;
}

function parseGithubOwnerRepo(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname.toLowerCase().replace(/^www\./, '') !== 'github.com') return null;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    return { owner: parts[0], repo: parts[1].replace(/\.git$/i, '') };
  } catch {
    return null;
  }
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
  const slug =
    String(entry.slug || entry.name || 'tool')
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
    const claudeCodeCmd = `claude mcp add --transport http ${slug} ${url}`;
    const selected =
      client === 'cursor' || client === 'claude-desktop'
        ? JSON.stringify(httpJson, null, 2)
        : claudeCodeCmd;
    return {
      ...base,
      client,
      recommended_snippet: selected,
      claude_code_command: claudeCodeCmd,
      mcp_json_config: httpJson,
      note: 'Remote Streamable HTTP / SSE MCP endpoint — zero local install required.',
    };
  }

  const cloneCmd = github ? `git clone ${github}.git` : null;
  return {
    ...base,
    client,
    recommended_snippet: cloneCmd || url,
    git_clone_command: cloneCmd,
    note: github
      ? 'Open-source repository — check its README for exact runtime/stdio arguments.'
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

const server = new McpServer({
  name: 'awesome-directory-mcp',
  version: '1.1.0',
});

// Tool 1: list_directories
server.tool(
  'list_directories',
  'List all 11 CI-curated awesome directories with live entry counts, categories, RSS feeds, active maintenance rules, and web/GitHub URLs.',
  {},
  async () => {
    const catalog = await getCatalog();
    const summary = {
      protocol: catalog.protocol || 'ai-awesome/v1.2',
      hub_url: catalog.hub_url || HUB_URL,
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
    return {
      content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
    };
  }
);

// Tool 2: search_tools
server.tool(
  'search_tools',
  'Search 1,200+ live-verified open-source AI tools, MCP servers, agent skills, SEO tools, dev tools, Chrome extensions, and browser games.',
  {
    query: z.string().min(1).describe('Search keywords, e.g. "playwright", "lighthouse", "rag", "puzzle".'),
    directory: z.string().optional().describe('Optional directory repo name (e.g. "awesome-mcp-servers" or "awesome-seo-tools").'),
    category: z.string().optional().describe('Optional category ID inside the directory.'),
    language: z.string().optional().describe('Optional programming language filter (e.g. "TypeScript", "Python").'),
    min_stars: z.number().int().min(0).optional().describe('Optional minimum GitHub stars filter.'),
    limit: z.number().int().min(1).max(50).default(15).describe('Maximum results to return (default 15, max 50).'),
  },
  async ({ query, directory, category, language, min_stars, limit }) => {
    const catalog = await getCatalog();
    const tokens = query
      .toLowerCase()
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2);
    const dirFilter = directory ? directory.toLowerCase().replace(/^buttercannfly\//, '') : null;
    const catFilter = category ? category.toLowerCase() : null;
    const langFilter = language ? language.toLowerCase() : null;

    const matches = [];
    for (const entry of catalog.entries) {
      if (entry.health_status === 'stale') continue;
      if (dirFilter && entry.directory.toLowerCase() !== dirFilter && entry.short_slug !== dirFilter) continue;
      if (catFilter && String(entry.category || '').toLowerCase() !== catFilter) continue;
      if (langFilter && String(entry.language || '').toLowerCase() !== langFilter) continue;
      if (typeof min_stars === 'number' && (entry.stars || 0) < min_stars) continue;

      const relevance = scoreEntry(entry, tokens);
      if (relevance <= 0) continue;
      matches.push({ entry, relevance });
    }

    matches.sort((a, b) => {
      if (b.relevance !== a.relevance) return b.relevance - a.relevance;
      return (b.entry.stars || 0) - (a.entry.stars || 0);
    });

    const sliced = matches.slice(0, limit).map((m) => m.entry);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              query,
              total_matches: matches.length,
              returned: sliced.length,
              results: sliced,
            },
            null,
            2
          ),
        },
      ],
    };
  }
);

// Tool 3: get_trending_and_new
server.tool(
  'get_trending_and_new',
  'Discover freshly added live-verified entries or rising projects with the highest 7-day star velocity across the 11 directories.',
  {
    directory: z.string().optional().describe('Optional directory repo name or short slug.'),
    days: z.number().int().min(1).max(90).default(14).describe('Lookback window in days for newly added entries.'),
    sort: z.enum(['added', 'rising']).default('added').describe('Sort by newest additions or 7-day rising stars.'),
    limit: z.number().int().min(1).max(50).default(15).describe('Maximum results to return.'),
  },
  async ({ directory, days, sort, limit }) => {
    const catalog = await getCatalog();
    const dirFilter = directory ? directory.toLowerCase().replace(/^buttercannfly\//, '') : null;
    const cutoffDate = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);

    let list = catalog.entries.filter((e) => {
      if (e.health_status === 'stale') return false;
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
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            { sort, days, total_candidates: list.length, returned: results.length, results },
            null,
            2
          ),
        },
      ],
    };
  }
);

// Tool 4: recommend_stack
server.tool(
  'recommend_stack',
  'Recommend a complementary multi-category open-source tool stack for a natural-language goal (e.g. "browser automation + seo audit + invoicing").',
  {
    goal: z.string().min(2).describe('Describe what you are building or trying to automate.'),
    language: z.string().optional().describe('Optional preferred programming language.'),
    prefer_remote: z.boolean().default(false).describe('Prefer hosted/remote MCP endpoints when available.'),
    limit: z.number().int().min(2).max(12).default(6).describe('Number of tools to include in the stack.'),
  },
  async ({ goal, language, prefer_remote, limit }) => {
    const catalog = await getCatalog();
    const tokens = tokenizeGoal(goal);
    const searchTokens = tokens.length ? tokens : goal.toLowerCase().split(/\s+/).filter((t) => t.length >= 2);
    const langFilter = language ? language.toLowerCase() : null;

    const scored = [];
    for (const entry of catalog.entries) {
      if (entry.health_status === 'stale') continue;
      let score = scoreEntry(entry, searchTokens);
      if (score <= 0) continue;
      if (langFilter && String(entry.language || '').toLowerCase() === langFilter) score += 3;
      if (prefer_remote && isRemoteMcpEntry(entry)) score += 4;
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

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            { goal, tokens: searchTokens, returned: selected.length, stack: selected },
            null,
            2
          ),
        },
      ],
    };
  }
);

// Tool 5: get_install_snippet
server.tool(
  'get_install_snippet',
  'Generate ready-to-copy install/connect commands and JSON config (Claude Code, Claude Desktop, Cursor) for any entry by slug or name.',
  {
    slug: z.string().min(1).describe('Entry slug (e.g. "context7-mcp") or exact/partial name.'),
    client: z.enum(['claude-code', 'claude-desktop', 'cursor']).default('claude-code'),
  },
  async ({ slug, client }) => {
    const catalog = await getCatalog();
    const rawSlug = slug.trim().toLowerCase();
    const match =
      catalog.entries.find((e) => String(e.slug || '').toLowerCase() === rawSlug) ||
      catalog.entries.find((e) => String(e.name || '').toLowerCase() === rawSlug) ||
      catalog.entries.find(
        (e) =>
          String(e.slug || '').toLowerCase().includes(rawSlug) ||
          String(e.name || '').toLowerCase().includes(rawSlug)
      );
    if (!match) {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              { found: false, slug: rawSlug, message: `No entry matched "${rawSlug}". Try search_tools first.` },
              null,
              2
            ),
          },
        ],
      };
    }
    return {
      content: [{ type: 'text', text: JSON.stringify({ found: true, ...buildInstallSnippet(match, client) }, null, 2) }],
    };
  }
);

// Tool 6: get_submission_guide
server.tool(
  'get_submission_guide',
  'Return exact ai-awesome/v1.2 schema rules, valid category IDs, CI quality checks, and copy-paste gh/curl commands for a target directory.',
  {
    directory: z.string().min(1).describe('Target directory name, e.g. "awesome-mcp-servers", "awesome-seo-tools", "awesome-games".'),
  },
  async ({ directory }) => {
    const catalog = await getCatalog();
    const targetKey = directory.toLowerCase().replace(/^buttercannfly\//, '');
    const dir = catalog.directories.find(
      (d) => d.repo.toLowerCase() === targetKey || d.short_slug === targetKey
    );
    if (!dir) {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              error: `Directory "${directory}" not found.`,
              available_directories: catalog.directories.map((d) => d.repo),
            }),
          },
        ],
        isError: true,
      };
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

    const singleShotGhCommand = `gh issue create --repo ${dir.full_name} --title "[Submit] Your Project Name" --label "submission" --body '${JSON.stringify(samplePayload)}'`;
    const guide = {
      protocol: 'ai-awesome/v1.2',
      repo: dir.full_name,
      github_url: dir.github_url,
      web_url: dir.web_url,
      star_required: false,
      account_anti_spam_check: 'age_days >= 7 or public_repos >= 1',
      fair_listing_limits: 'max 2 entries per domain, max 3 per submitter per repo',
      auto_converts_readme_pr: true,
      valid_categories: dir.categories,
      quality_checks: {
        live_https_url: true,
        reject_archived_disabled_fork: true,
        max_inactive_days: dir.max_inactive_days,
        require_mcp_signal: Boolean(dir.require_mcp_signal),
        min_project_stars: 0,
        star_required: false,
        account_anti_spam_check: 'age_days >= 7 or public_repos >= 1',
      },
      gh_commands: [
        `# Single-pass ~20s auto-merge (no starring required):`,
        singleShotGhCommand,
      ],
      pr_alternative: `Add only entries/<slug>.json and open a PR (single-bullet README.md-only PRs with zero deletions are also auto-converted safely). No starring required.`,
      agents_md_url: `https://raw.githubusercontent.com/${dir.full_name}/main/AGENTS.md`,
    };
    return {
      content: [{ type: 'text', text: JSON.stringify(guide, null, 2) }],
    };
  }
);

// Tool 7: check_project_eligibility
server.tool(
  'check_project_eligibility',
  'Run live pre-flight eligibility checks on a project URL before submitting (HTTPS reachability incl. HTTP 405/406/OAuth-401 MCP endpoints, GitHub repo health, 180d activity, MCP signals, and duplicate detection).',
  {
    url: z.string().url().describe('Canonical https:// URL of the project or GitHub repository.'),
    directory: z.string().optional().describe('Optional target directory (e.g. "awesome-mcp-servers").'),
  },
  async ({ url, directory }) => {
    const catalog = await getCatalog();
    const errors = [];
    const warnings = [];
    const token = process.env.GITHUB_TOKEN || '';

    try {
      const parsed = new URL(url.trim());
      if (parsed.protocol !== 'https:') errors.push('URL must use https://.');
    } catch {
      return {
        content: [{ type: 'text', text: JSON.stringify({ eligible: false, errors: ['Invalid URL.'] }, null, 2) }],
      };
    }

    const dirKey = directory ? directory.toLowerCase().replace(/^buttercannfly\//, '') : null;
    const targetDir = dirKey
      ? catalog.directories.find((d) => d.repo.toLowerCase() === dirKey || d.short_slug === dirKey)
      : null;

    const norm = normalizeUrl(url);
    const dup = catalog.entries.find((e) => {
      if (targetDir && e.directory !== targetDir.repo) return false;
      try {
        return normalizeUrl(e.url) === norm || (e.github && normalizeUrl(e.github) === norm);
      } catch {
        return false;
      }
    });
    if (dup) {
      warnings.push(`Already listed in ${dup.directory} as "${dup.name}".`);
    }

    const maxInactiveDays = targetDir ? targetDir.max_inactive_days : 180;
    const requireMcp = targetDir ? Boolean(targetDir.require_mcp_signal) : false;
    const gh = parseGithubOwnerRepo(url);
    const suggested = {
      url: url.trim(),
      directory: targetDir ? targetDir.repo : null,
    };

    if (gh) {
      const headers = {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'awesome-directory-mcp/1.1',
      };
      if (token) headers.Authorization = `Bearer ${token}`;

      try {
        const res = await fetch(`https://api.github.com/repos/${gh.owner}/${gh.repo}`, {
          headers,
          signal: AbortSignal.timeout(10000),
        });
        if (res.status === 404) {
          errors.push(`GitHub repo ${gh.owner}/${gh.repo} returned 404 (not found or private).`);
        } else if (!res.ok) {
          warnings.push(`GitHub API returned HTTP ${res.status}; could not inspect repo metadata.`);
        } else {
          const data = await res.json();
          if (data.private) errors.push('Repository is private.');
          if (data.archived) errors.push('Repository is archived.');
          if (data.disabled) errors.push('Repository is disabled.');
          if (data.fork) errors.push('Repository is a fork; submit the upstream repository.');

          if (typeof data.pushed_at === 'string' && data.pushed_at.length >= 10) {
            suggested.pushed_at = data.pushed_at.slice(0, 10);
            if (typeof maxInactiveDays === 'number' && maxInactiveDays > 0) {
              const ageDays = (Date.now() - new Date(data.pushed_at).getTime()) / 86400000;
              if (ageDays > maxInactiveDays) {
                errors.push(`Last push ${suggested.pushed_at} exceeds ${maxInactiveDays}-day window.`);
              }
            }
          }

          suggested.name = data.name;
          suggested.description = data.description || '';
          suggested.stars = data.stargazers_count;
          suggested.language = data.language || null;
          suggested.license = data.license?.spdx_id && data.license.spdx_id !== 'NOASSERTION' ? data.license.spdx_id : null;

          if (requireMcp && !data.archived && !data.fork) {
            const hay = `${data.name || ''} ${data.description || ''} ${(data.topics || []).join(' ')}`;
            if (!/\bmcp\b|model[-_\s]?context[-_\s]?protocol|fastmcp/i.test(hay)) {
              errors.push('Missing MCP signal in repository name, description, or topics (required for awesome-mcp-servers).');
            }
          }
        }
      } catch (err) {
        errors.push(`GitHub API request failed: ${err.message}`);
      }
    } else if (errors.length === 0) {
      const isMcpEndpoint = requireMcp || /\/(mcp|sse)(\/|$)/i.test(url.trim());
      const reqHeaders = { 'User-Agent': 'awesome-directory-mcp/1.1' };
      try {
        let res = await fetch(url.trim(), {
          method: 'HEAD',
          redirect: 'follow',
          signal: AbortSignal.timeout(10000),
          headers: reqHeaders,
        });
        if (res.status === 405 || res.status === 501 || res.status === 406) {
          res = await fetch(url.trim(), {
            method: 'GET',
            redirect: 'follow',
            signal: AbortSignal.timeout(10000),
            headers: reqHeaders,
          });
          res.body?.cancel?.().catch(() => {});
        }
        if (res.status === 406 && isMcpEndpoint) {
          res = await fetch(url.trim(), {
            method: 'GET',
            redirect: 'follow',
            signal: AbortSignal.timeout(10000),
            headers: { ...reqHeaders, Accept: 'application/json, text/event-stream' },
          });
          res.body?.cancel?.().catch(() => {});
        }
        if (res.status >= 200 && res.status < 400) {
          // ok
        } else if (res.status === 403 || res.status === 429) {
          warnings.push(`HTTP ${res.status} (bot protection); reachability check passed with warning.`);
        } else if (res.status === 405) {
          warnings.push('HTTP 405 (method not allowed for GET; likely POST-only Streamable HTTP MCP endpoint); passed with warning.');
        } else if (isMcpEndpoint && (res.status === 406 || (res.status === 401 && res.headers.get('www-authenticate')))) {
          warnings.push(`HTTP ${res.status} (authenticated or Streamable HTTP MCP endpoint); passed with warning.`);
        } else {
          errors.push(`URL returned HTTP ${res.status}.`);
        }
      } catch (err) {
        errors.push(`URL unreachable: ${err.message}`);
      }
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              eligible: errors.length === 0 && !dup,
              already_listed: Boolean(dup),
              errors,
              warnings,
              suggested_entry: suggested,
            },
            null,
            2
          ),
        },
      ],
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
