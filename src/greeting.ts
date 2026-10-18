import type { GreetableItem, GreetingsConfig, GreetingDecision, GreetingKind, QuietHours, SkipReason } from "./types.js";
import { ageMs } from "./config.js";

const TEMPLATE_VARS = /\{\{\s*(\w+)\s*\}\}/g;

export interface TemplateContext {
  user: string;
  repo: string;
  /** Resolved wording for {{type}}; derived from `kind` when omitted. */
  type?: string;
  /** Item kind; {{type}} falls back to this when `type` is not given. */
  kind?: GreetingKind;
  title: string;
  number: number;
}

/**
 * Renders `{{var}}` placeholders from the context. Variables with no value in
 * the context are left untouched, so a typo like `{{userr}}` stays visible
 * instead of silently disappearing from a posted comment.
 */
export function renderTemplate(template: string, ctx: TemplateContext): string {
  const type = ctx.type ?? (ctx.kind === "pull_request" ? "pull request" : "issue");
  const resolved: Record<string, unknown> = { ...ctx, type };
  return template.replace(TEMPLATE_VARS, (match, rawName: string) => {
    const value = resolved[rawName];
    return value === undefined || value === null ? match : String(value);
  });
}

function templateFor(kind: GreetingKind, cfg: GreetingsConfig): string {
  return kind === "issue" ? cfg.greeting.issue : cfg.greeting.pull_request;
}

/** The rendered greeting for a single item, exactly as it would be posted. */
export function renderGreeting(item: GreetableItem, cfg: GreetingsConfig): string {
  return renderTemplate(templateFor(item.kind, cfg), {
    user: item.author,
    repo: `${cfg.owner}/${cfg.repo}`,
    type: item.kind === "issue" ? "issue" : "pull request",
    title: item.title,
    number: item.number,
  });
}

/** True when the local hour falls inside the quiet window. Wraps (22 -> 6) supported. */
export function inQuietHours(localHour: number, q?: QuietHours): boolean {
  if (!q) return false;
  if (q.start === q.end) return false;
  if (q.start < q.end) return localHour >= q.start && localHour < q.end;
  return localHour >= q.start || localHour < q.end;
}

/** Local hour at `now` for a config's timezone offset (minutes east of UTC). */
export function localHourAt(cfg: GreetingsConfig, now: number): number {
  return (new Date(now).getUTCHours() + Math.floor(cfg.timezoneOffsetMinutes / 60) + 24) % 24;
}

export function isBotAuthor(author: string): boolean {
  return author.endsWith("[bot]") || author.toLowerCase().endsWith("-bot");
}

export interface PlanState {
  /** Logins with at least one commit/contribution in the repository. */
  priorContributors: Set<string>;
  /** Item numbers the bot has already greeted. */
  alreadyGreeted: Set<number>;
  now: number;
  /** How many greetings were already issued in this run (for the cap). */
  greetedThisRun: number;
}

/**
 * Pure planning core: decides why an item would or would not be greeted right now.
 * Order of evaluation: bots -> veteran status -> dedupe -> age delay -> quiet hours -> per-run cap.
 */
export function decide(item: GreetableItem, cfg: GreetingsConfig, state: PlanState): GreetingDecision {
  if (isBotAuthor(item.author)) return { item, reason: "not-first-time" };
  if (state.priorContributors.has(item.author)) return { item, reason: "not-first-time" };
  if (state.alreadyGreeted.has(item.number)) return { item, reason: "already-greeted" };
  if (ageMs(item.createdAt, state.now) < cfg.delayMs) return { item, reason: "too-soon" };
  if (inQuietHours(localHourAt(cfg, state.now), cfg.quietHours)) return { item, reason: "quiet-hours" };
  if (state.greetedThisRun >= cfg.maxPerRun) return { item, reason: "limit-reached" };
  return { item, reason: "ready" };
}

/** Sorts newest first so a run greets the freshest conversation first. */
export function byNewestFirst(a: GreetableItem, b: GreetableItem): number {
  return Date.parse(b.createdAt) - Date.parse(a.createdAt);
}

export interface PlanResult {
  /** Items that would be greeted, newest first, at most maxPerRun. */
  ready: GreetableItem[];
  /** Everything else, with the explicit reason it was skipped. */
  skipped: GreetingDecision[];
}

/** Plans a full batch: newest first, capped by maxPerRun, every item accounted for. */
export function planGreetings(items: GreetableItem[], cfg: GreetingsConfig, state: PlanState): PlanResult {
  const ready: GreetableItem[] = [];
  const skipped: GreetingDecision[] = [];
  let greeted = state.greetedThisRun;
  for (const item of [...items].sort(byNewestFirst)) {
    const decision = decide(item, cfg, { ...state, greetedThisRun: greeted });
    if (decision.reason === "ready") {
      ready.push(item);
      greeted += 1;
    } else {
      skipped.push(decision);
    }
  }
  return { ready, skipped };
}
