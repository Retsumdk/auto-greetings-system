import { existsSync, readFileSync } from "node:fs";
import { DEFAULT_ISSUE_TEMPLATE, DEFAULT_PR_TEMPLATE } from "./types.js";
import type { GreetingsConfig, QuietHours } from "./types.js";

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

/** Splits "owner/repo", rejecting anything else. */
export function parseOwnerRepo(value: string): { owner: string; repo: string } {
  const parts = value.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new ConfigError(`invalid repository "${value}" — expected "owner/repo"`);
  }
  return { owner: parts[0], repo: parts[1] };
}

function parseQuietHours(value: unknown): QuietHours | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object") throw new ConfigError("quietHours must be an object { start, end }");
  const { start, end } = value as Record<string, unknown>;
  if (typeof start !== "number" || typeof end !== "number" || !Number.isInteger(start) || !Number.isInteger(end)) {
    throw new ConfigError("quietHours.start and quietHours.end must be integers 0-23");
  }
  if (start < 0 || start > 23 || end < 0 || end > 23) {
    throw new ConfigError("quietHours.start and quietHours.end must be in 0-23");
  }
  return { start, end };
}

/** Merges a partial config over the defaults, validating as it goes. */
export function buildConfig(input: Record<string, unknown>): GreetingsConfig {
  if (typeof input.owner !== "string" || !input.owner || typeof input.repo !== "string" || !input.repo) {
    throw new ConfigError("owner and repo are required");
  }

  let greeting: GreetingsConfig["greeting"] = { issue: DEFAULT_ISSUE_TEMPLATE, pull_request: DEFAULT_PR_TEMPLATE };
  if (input.greeting !== undefined) {
    if (typeof input.greeting !== "object" || input.greeting === null) {
      throw new ConfigError("greeting must be an object with issue and/or pull_request templates");
    }
    const g = input.greeting as Record<string, unknown>;
    greeting = {
      issue: typeof g.issue === "string" && g.issue.trim() ? g.issue : DEFAULT_ISSUE_TEMPLATE,
      pull_request:
        typeof g.pull_request === "string" && g.pull_request.trim() ? g.pull_request : DEFAULT_PR_TEMPLATE,
    };
  }

  return {
    owner: input.owner,
    repo: input.repo,
    delayMs: numberField(input.delayMinutes, 0, "delayMinutes", { min: 0 }) * 60_000,
    quietHours: parseQuietHours(input.quietHours),
    timezoneOffsetMinutes: numberField(input.timezoneOffsetMinutes, 0, "timezoneOffsetMinutes", {
      min: -840,
      max: 840,
    }),
    botLogin: typeof input.botLogin === "string" && input.botLogin ? input.botLogin : "github-actions[bot]",
    maxPerRun: numberField(input.maxPerRun, 10, "maxPerRun", { min: 1, max: 100 }),
    greeting,
    post: input.post === true,
  };
}

function numberField(value: unknown, fallback: number, name: string, bounds: { min: number; max?: number }): number {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ConfigError(`${name} must be a number`);
  }
  if (value < bounds.min || (bounds.max !== undefined && value > bounds.max)) {
    throw new ConfigError(`${name} out of range`);
  }
  return value;
}

/** Converts delayMinutes (CLI surface) to delayMs, overriding the config value when given. */
export function withDelayMinutes(cfg: GreetingsConfig, delayMinutes: number | undefined): GreetingsConfig {
  if (delayMinutes === undefined) return cfg;
  if (typeof delayMinutes !== "number" || !Number.isFinite(delayMinutes) || delayMinutes < 0) {
    throw new ConfigError("delayMinutes must be a non-negative number");
  }
  return { ...cfg, delayMs: delayMinutes * 60_000 };
}

/** Loads a config.json file and merges it over the defaults; `overrides` win over the file. */
export function loadConfigFile(path: string, overrides: Record<string, unknown> = {}): GreetingsConfig {
  if (!existsSync(path)) {
    throw new ConfigError(`config file not found: ${path}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf-8"));
  } catch (err) {
    throw new ConfigError(`config file is not valid JSON: ${(err as Error).message}`);
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new ConfigError("config file must contain a JSON object");
  }
  return buildConfig({ ...(parsed as Record<string, unknown>), ...overrides });
}

/** Milliseconds since the item was created. */
export function ageMs(createdAtIso: string, now: number): number {
  const created = Date.parse(createdAtIso);
  if (Number.isNaN(created)) {
    throw new ConfigError(`invalid createdAt timestamp: ${createdAtIso}`);
  }
  return Math.max(0, now - created);
}
