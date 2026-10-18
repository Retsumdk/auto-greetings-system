export type GreetingKind = "issue" | "pull_request";

export interface GreetableItem {
  kind: GreetingKind;
  number: number;
  title: string;
  author: string;
  /** ISO 8601 timestamp of when the issue/PR was created. */
  createdAt: string;
}

export interface QuietHours {
  start: number;
  end: number;
}

export interface GreetingsConfig {
  owner: string;
  repo: string;
  /** Minimum item age before greeting, in milliseconds (converted from delayMinutes). */
  delayMs: number;
  quietHours?: QuietHours;
  /** Minutes east of UTC used when evaluating quiet hours (e.g. 300 = UTC+5). */
  timezoneOffsetMinutes: number;
  botLogin: string;
  maxPerRun: number;
  greeting: {
    issue: string;
    pull_request: string;
  };
  /** Opt-in only; dry-run is the default. */
  post: boolean;
}

export type SkipReason =
  | "ready"
  | "too-soon"
  | "quiet-hours"
  | "already-greeted"
  | "not-first-time"
  | "limit-reached";

export interface GreetingDecision {
  item: GreetableItem;
  reason: SkipReason;
}

export interface GreetingTemplate {
  issue: string;
  pull_request: string;
}

export const DEFAULT_ISSUE_TEMPLATE =
  "Hi @{{user}}, thanks for opening your first issue in {{repo}}! " +
  "A maintainer will take a look soon — in the meantime, please add any " +
  "reproduction steps, expected behavior, and your environment details. " +
  "We're glad to have you here.";

export const DEFAULT_PR_TEMPLATE =
  "Hi @{{user}}, thanks for opening your first pull request in {{repo}}! " +
  "A maintainer will review it soon. Please make sure the description " +
  "explains what changed and why — and thank you for contributing.";
