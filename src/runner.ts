import { GitHubClient } from "./github.js";
import { planGreetings, isBotAuthor, renderGreeting } from "./greeting.js";
import type {
  GreetableItem,
  GreetingsConfig,
  GreetingDecision,
} from "./types.js";

export interface SkippedItem {
  number: number;
  kind: string;
  author: string;
  reason: string;
}

export interface GreetingReport {
  repository: string;
  scanned: number;
  ready: number;
  posted: number;
  dryRun: boolean;
  skipped: SkippedItem[];
  /** Full per-item decisions (item + reason), in plan order. */
  decisions: GreetingDecision[];
  /** Numbers that were (or in a dry run, would be) greeted. */
  postedNumbers: number[];
}

/**
 * End-to-end run: scan -> classify -> (optionally) post.
 * Posting happens only when cfg.post is true; the report always records what
 * would have been posted so a dry run and a real run produce identical plans.
 */
export async function runGreetings(cfg: GreetingsConfig, gh: GitHubClient, now = Date.now()): Promise<GreetingReport> {
  const { fullName } = await gh.getRepository(cfg.owner, cfg.repo);
  const items = (await gh.listOpenItems(cfg.owner, cfg.repo)).sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );

  const priorContributors = await gh.listContributors(cfg.owner, cfg.repo);

  const alreadyGreeted = new Set<number>();
  for (const item of items) {
    if (isBotAuthor(item.author) || priorContributors.has(item.author)) continue;
    const comments = await gh.listComments(cfg.owner, cfg.repo, item.number);
    if (comments.some((c) => c.user?.toLowerCase() === cfg.botLogin.toLowerCase())) {
      alreadyGreeted.add(item.number);
    }
  }

  const plan = planGreetings(items, cfg, { priorContributors, alreadyGreeted, now, greetedThisRun: 0 });
  const decisions: GreetingDecision[] = [
    ...plan.ready.map((item) => ({ item, reason: "ready" as const })),
    ...plan.skipped,
  ];

  const postedNumbers: number[] = [];
  if (cfg.post) {
    for (const item of plan.ready) {
      await gh.postComment(cfg.owner, cfg.repo, item.number, renderGreeting(item, cfg));
      postedNumbers.push(item.number);
    }
  }

  return {
    repository: fullName,
    scanned: items.length,
    ready: plan.ready.length,
    posted: postedNumbers.length,
    dryRun: !cfg.post,
    skipped: plan.skipped.map(({ item, reason }) => ({
      number: item.number,
      kind: item.kind,
      author: item.author,
      reason,
    })),
    decisions,
    postedNumbers,
  };
}

/** Renders the greeting an item would receive, exactly as it would be posted. */
export function previewGreeting(item: GreetableItem, cfg: GreetingsConfig): string {
  return renderGreeting(item, cfg);
}
