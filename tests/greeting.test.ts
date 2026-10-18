import { describe, test, expect } from "bun:test";
import { buildConfig, ConfigError, parseOwnerRepo } from "../src/config.js";
import { DEFAULT_ISSUE_TEMPLATE, DEFAULT_PR_TEMPLATE, type GreetableItem } from "../src/types.js";
import { decide, inQuietHours, planGreetings, renderTemplate } from "../src/greeting.js";

function item(n: number, author = "newbie", kind: "issue" | "pull_request" = "issue", ageMsBack = 3 * 60 * 60 * 1000): GreetableItem {
  return { kind, number: n, title: `Item #${n}`, author, createdAt: new Date(Date.now() - ageMsBack).toISOString() };
}

function baseConfig(overrides: Record<string, unknown> = {}) {
  return buildConfig({ owner: "acme", repo: "widgets", ...overrides });
}

describe("parseOwnerRepo", () => {
  test("accepts owner/name", () => {
    expect(parseOwnerRepo("Retsumdk/auto-greetings-system")).toEqual({
      owner: "Retsumdk",
      repo: "auto-greetings-system",
    });
  });
  test("rejects malformed values", () => {
    expect(() => parseOwnerRepo("nope")).toThrow(ConfigError);
    expect(() => parseOwnerRepo("a/b/c")).toThrow(ConfigError);
  });
});

describe("buildConfig", () => {
  test("applies defaults", () => {
    const cfg = baseConfig();
    expect(cfg.greeting.issue).toBe(DEFAULT_ISSUE_TEMPLATE);
    expect(cfg.botLogin).toBe("github-actions[bot]");
    expect(cfg.maxPerRun).toBe(10);
    expect(cfg.delayMs).toBe(0);
  });

  test("converts delayMinutes to ms", () => {
    expect(baseConfig({ delayMinutes: 30 }).delayMs).toBe(30 * 60_000);
  });

  test("rejects bad quiet hours", () => {
    expect(() => baseConfig({ quietHours: { start: 24, end: 6 } })).toThrow(ConfigError);
    expect(() => baseConfig({ quietHours: { start: 22 } })).toThrow(ConfigError);
  });

  test("valid quiet hours pass through", () => {
    expect(baseConfig({ quietHours: { start: 22, end: 6 } }).quietHours).toEqual({ start: 22, end: 6 });
  });
});

describe("renderTemplate", () => {
  test("substitutes all variables", () => {
    const out = renderTemplate("Hi @{{user}}, welcome to {{repo}}! Your {{type}} #{{number}} ({{title}})", {
      user: "octo", repo: "acme/widgets", kind: "issue", title: "Bug", number: 7,
    });
    expect(out).toBe("Hi @octo, welcome to acme/widgets! Your issue #7 (Bug)");
  });

  test("pull_request kind renders as pull request", () => {
    const out = renderTemplate("{{type}}", { user: "x", repo: "r", kind: "pull_request", title: "t", number: 1 });
    expect(out).toBe("pull request");
  });

  test("leaves unknown braces untouched", () => {
    const out = renderTemplate("keep {{nope}}", { user: "u", repo: "r", kind: "issue", title: "t", number: 1 });
    expect(out).toBe("keep {{nope}}");
  });
});

describe("inQuietHours", () => {
  test("overnight window wraps", () => {
    const qh = { start: 22, end: 6 };
    expect(inQuietHours(23, qh)).toBe(true);
    expect(inQuietHours(2, qh)).toBe(true);
    expect(inQuietHours(12, qh)).toBe(false);
  });

  test("same-day window", () => {
    const qh = { start: 9, end: 17 };
    expect(inQuietHours(10, qh)).toBe(true);
    expect(inQuietHours(18, qh)).toBe(false);
  });

  test("undefined window is never quiet", () => {
    expect(inQuietHours(3, undefined)).toBe(false);
  });
});

describe("decide", () => {
  const now = Date.now();

  test("ready for a first-time author past the delay", () => {
    const d = decide(item(1), baseConfig({ delayMinutes: 60 }), {
      priorContributors: new Set(["acme-maintainer"]),
      alreadyGreeted: new Set(),
      now,
      greetedThisRun: 0,
    });
    expect(d.reason).toBe("ready");
  });

  test("too-soon inside the delay window", () => {
    const d = decide(item(2, "newbie", "issue", 5 * 60_000), baseConfig({ delayMinutes: 60 }), {
      priorContributors: new Set(),
      alreadyGreeted: new Set(),
      now,
      greetedThisRun: 0,
    });
    expect(d.reason).toBe("too-soon");
  });

  test("not-first-time for known contributors and bots", () => {
    const opts = { priorContributors: new Set(["oldhand"]), alreadyGreeted: new Set<number>(), now, greetedThisRun: 0 };
    expect(decide(item(3, "oldhand"), baseConfig(), opts).reason).toBe("not-first-time");
    expect(decide(item(4, "dependabot[bot]"), baseConfig(), opts).reason).toBe("not-first-time");
  });

  test("already-greeted wins over other reasons", () => {
    const d = decide(item(5), baseConfig(), {
      priorContributors: new Set(),
      alreadyGreeted: new Set([5]),
      now,
      greetedThisRun: 0,
    });
    expect(d.reason).toBe("already-greeted");
  });

  test("quiet hours by timezone offset", () => {
    // 23:00 UTC at +300 minutes (UTC+5) is 04:00 local — inside 22..6 window.
    const createdAt = "2026-10-17T23:00:00.000Z";
    const d = decide(
      { kind: "issue", number: 6, title: "t", author: "newbie", createdAt },
      baseConfig({ quietHours: { start: 22, end: 6 }, timezoneOffsetMinutes: 300 }),
      { priorContributors: new Set(), alreadyGreeted: new Set(), now: Date.parse(createdAt), greetedThisRun: 0 },
    );
    expect(d.reason).toBe("quiet-hours");
  });

  test("limit-reached caps the run", () => {
    const d = decide(item(7), baseConfig({ maxPerRun: 1 }), {
      priorContributors: new Set(),
      alreadyGreeted: new Set(),
      now,
      greetedThisRun: 1,
    });
    expect(d.reason).toBe("limit-reached");
  });
});

describe("planGreetings", () => {
  test("greets newest-first up to the limit and reports skips", () => {
    const cfg = baseConfig({ maxPerRun: 2, delayMinutes: 60 });
    const now = Date.now();
    const items = [item(11), item(12), item(13), item(14, "veteran"), item(15, "other", "issue", 60_000)];
    const { ready, skipped } = planGreetings(items, cfg, {
      priorContributors: new Set(["veteran"]),
      alreadyGreeted: new Set(),
      now,
      greetedThisRun: 0,
    });
    expect(ready.map((i) => i.number)).toEqual([11, 12]);
    expect(skipped.find((s) => s.item.number === 14)?.reason).toBe("not-first-time");
    expect(skipped.find((s) => s.item.number === 13)?.reason).toBe("limit-reached");
    expect(skipped.find((s) => s.item.number === 15)?.reason).toBe("too-soon");
  });
});
