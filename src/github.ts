import type { GreetableItem, GreetingKind } from "./types.js";

export class GitHubError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "GitHubError";
    this.status = status;
  }
}

interface RawIssue {
  number: number;
  title: string;
  created_at: string;
  draft?: boolean;
  user?: { login?: string } | null;
  pull_request?: unknown;
}

export interface CommentRef {
  id: number;
  user: string | null;
}

/**
 * Minimal typed GitHub REST client. Only the endpoints the greeting run needs;
 * token comes from the GITHUB_TOKEN environment variable (or an explicit override).
 * The constructor takes an injectable fetch so tests run fully offline.
 */
export class GitHubClient {
  private readonly token?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: { token?: string; fetchImpl?: typeof fetch } = {}) {
    this.token = opts.token ?? process.env.GITHUB_TOKEN;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "auto-greetings-system",
      ...(init.headers as Record<string, string> | undefined),
    };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;

    const res = await this.fetchImpl(`https://api.github.com${path}`, { ...init, headers });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      if (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0") {
        throw new GitHubError("GitHub API rate limit exhausted — retry later", 403);
      }
      throw new GitHubError(`GitHub API ${res.status} on ${path}: ${body.slice(0, 300)}`, res.status);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  /** Verifies the repository exists and returns its full name. */
  async getRepository(owner: string, repo: string): Promise<{ fullName: string }> {
    const raw = await this.request<{ full_name?: string }>(`/repos/${owner}/${repo}`);
    return { fullName: raw.full_name ?? `${owner}/${repo}` };
  }

  /**
   * Logins with at least one commit/contribution in the repository, paged
   * through fully so a return contributor is never mistaken for a newcomer.
   */
  async listContributors(owner: string, repo: string): Promise<Set<string>> {
    const logins = new Set<string>();
    for (let page = 1; page <= 100; page += 1) {
      const batch = await this.request<Array<{ login?: string }>>(
        `/repos/${owner}/${repo}/contributors?per_page=100&page=${page}`,
      );
      for (const c of batch) if (c.login) logins.add(c.login);
      if (batch.length < 100) break;
    }
    return logins;
  }

  /** Open issues and non-draft pull requests (the issues endpoint returns both). */
  async listOpenItems(owner: string, repo: string, perPage = 30): Promise<GreetableItem[]> {
    const raw = await this.request<RawIssue[]>(
      `/repos/${owner}/${repo}/issues?state=open&sort=created&direction=desc&per_page=${perPage}`,
    );
    const items: GreetableItem[] = [];
    for (const entry of raw) {
      const kind: GreetingKind = entry.pull_request ? "pull_request" : "issue";
      if (kind === "pull_request" && entry.draft) continue;
      items.push({
        kind,
        number: entry.number,
        title: entry.title ?? "",
        author: entry.user?.login ?? "unknown",
        createdAt: entry.created_at,
      });
    }
    return items;
  }

  /** Existing comments on an issue/PR (first page, newest last as returned by the API). */
  async listComments(owner: string, repo: string, number: number): Promise<CommentRef[]> {
    const comments = await this.request<Array<{ id: number; user: { login: string } | null }>>(
      `/repos/${owner}/${repo}/issues/${number}/comments?per_page=100`,
    );
    return comments.map((c) => ({ id: c.id, user: c.user?.login ?? null }));
  }

  /** Posts a comment; works for issues and pull requests alike. */
  async postComment(owner: string, repo: string, number: number, body: string): Promise<number> {
    const res = await this.request<{ id: number }>(`/repos/${owner}/${repo}/issues/${number}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body }),
    });
    return res.id;
  }
}
