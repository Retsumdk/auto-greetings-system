import { describe, test, expect, mock } from "bun:test";
import { buildConfig } from "../src/config.js";
import { GitHubClient, GitHubError } from "../src/github.js";
import { runGreetings, previewGreeting } from "../src/runner.js";
import type { GreetableItem } from "../src/types.js";

interface RecordedRequest {
  method: string;
  path: string;
  body?: unknown;
}

function okJson(data: unknown) {
  return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
}

/** Fake fetch that records requests and serves canned issue/contributor/comment data. */
function fakeClient(items: GreetableItem[], contributors: string[], greetedNumbers: number[] = []) {
  const requests: RecordedRequest[] = [];
  const fetchImpl = mock(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const url = String(_url);
    const path = url.replace(/^https:\/\/api\.github\.com/, "");
    const method = (init?.method ?? "GET") as string;
    let body: unknown;
    if (init?.body) body = JSON.parse(String(init.body));

    if (path.includes("/contributors")) {
      return okJson(contributors.map((login) => ({ login })));
    }
    const postMatch = path.match(/\/issues\/(\d+)\/comments$/);
    if (postMatch && method === "POST") {
      requests.push({ method, path, body });
      return okJson({ id: 1 });
    }
    if (path.includes("/comments")) {
      return okJson(greetedNumbers.map(() => ({ user: { login: "github-actions[bot]" } })));
    }
    if (path.match(/\/issues\?state=open/)) {
      return okJson(
        items.map((i) => ({
          number: i.number,
          title: i.title,
          state: "open",
          created_at: i.createdAt,
          user: { login: i.author },
          ...(i.kind === "pull_request" ? { pull_request: { url: "x" }, draft: false } : {}),
        })),
      );
    }
    if (path.match(/\/repos\/[^/]+\/[^/]+$/)) {
      return okJson({ full_name: path.replace("/repos/", ""), open_issues_count: items.length });
    }
    throw new Error(`unexpected request: ${method} ${path}`);
  }) as unknown as typeof fetch;

  return { client: new GitHubClient({ fetchImpl }), requests };
}

const HOUR = 3_600_000;

function sampleItems(): GreetableItem[] {
  const now = Date.now();
  return [
    { kind: "issue", number: 2, title: "New issue", author: "rookie", createdAt: new Date(now - 2 * HOUR).toISOString() },
    { kind: "pull_request", number: 1, title: "First PR", author: "rookie", createdAt: new Date(now - 4 * HOUR).toISOString() },
    { kind: "issue", number: 3, title: "Maintainer issue", author: "boss", createdAt: new Date(now - HOUR).toISOString() },
  ];
}

describe("runGreetings (dry run)", () => {
  test("identifies first-time items without posting", async () => {
    const { client, requests } = fakeClient(sampleItems(), ["boss"]);
    const cfg = buildConfig({ owner: "acme", repo: "widgets", delayMinutes: 60 });
    const report = await runGreetings(cfg, client);

    expect(report.dryRun).toBe(true);
    expect(report.posted).toBe(0);
    expect(requests.every((r) => r.method !== "POST")).toBe(true);
    expect(report.ready).toBe(2);
    expect(report.skipped.find((s) => s.number === 3)?.reason).toBe("not-first-time");
  });

  test("posts rendered greetings for each ready item", async () => {
    const { client, requests } = fakeClient(sampleItems(), ["boss"]);
    const cfg = buildConfig({ owner: "acme", repo: "widgets", post: true, delayMinutes: 60 });
    const report = await runGreetings(cfg, client);

    expect(report.posted).toBe(2);
    expect(report.dryRun).toBe(false);
    expect(requests.length).toBe(2);
    const bodies = requests.map((r) => (r.body as { body: string }).body);
    for (const body of bodies) {
      expect(body).toContain("@rookie");
      expect(body).toContain("acme/widgets");
    }
  });

  test("never re-greets an item the bot already commented on", async () => {
    const { client, requests } = fakeClient(sampleItems(), ["boss"], [1, 2]);
    const cfg = buildConfig({ owner: "acme", repo: "widgets", post: true });
    const report = await runGreetings(cfg, client);
    expect(report.posted).toBe(0);
    expect(requests.length).toBe(0);
    expect(report.skipped.find((s) => s.number === 1)?.reason).toBe("already-greeted");
  });
});

describe("previewGreeting", () => {
  test("renders the kind-specific template", () => {
    const cfg = buildConfig({ owner: "acme", repo: "widgets" });
    const issueText = previewGreeting({ kind: "issue", number: 9, title: "T", author: "u", createdAt: new Date().toISOString() }, cfg);
    const prText = previewGreeting({ kind: "pull_request", number: 9, title: "T", author: "u", createdAt: new Date().toISOString() }, cfg);
    expect(issueText).not.toBe(prText);
    expect(prText).toContain("pull request");
  });
});

describe("GitHubClient error handling", () => {
  test("surfaces API errors with status", async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ message: "Not Found" }), { status: 404 })) as unknown as typeof fetch;
    const client = new GitHubClient({ fetchImpl });
    await expect(client.getRepository("a", "b")).rejects.toBeInstanceOf(GitHubError);
  });
});
