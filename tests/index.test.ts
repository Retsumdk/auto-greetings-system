import { describe, test, expect } from "bun:test";
import * as api from "../src/index.js";

/**
 * Public-API smoke test: every export the README documents must exist on the
 * library entry point, so a breaking rename fails here before it fails users.
 */
describe("public API surface", () => {
  test("exports the documented planning and rendering functions", () => {
    for (const name of [
      "buildConfig",
      "loadConfigFile",
      "parseOwnerRepo",
      "withDelayMinutes",
      "ageMs",
      "renderTemplate",
      "renderGreeting",
      "inQuietHours",
      "localHourAt",
      "decide",
      "planGreetings",
      "isBotAuthor",
      "byNewestFirst",
      "previewGreeting",
    ]) {
      expect(typeof (api as Record<string, unknown>)[name]).toBe("function");
    }
    expect(api.GitHubClient).toBeTypeOf("function");
    expect(api.GitHubError).toBeTypeOf("function");
  });

  test("exports the default templates and type values", () => {
    expect(api.DEFAULT_ISSUE_TEMPLATE).toContain("{{user}}");
    expect(api.DEFAULT_PR_TEMPLATE).toContain("{{repo}}");
  });

  test("end-to-end plan on an in-memory scenario", () => {
    const cfg = api.buildConfig({
      owner: "acme",
      repo: "widgets",
      delayMinutes: 30,
      maxPerRun: 1,
    });
    const now = Date.now();
    const items = [
      { kind: "issue" as const, number: 1, title: "A", author: "newbie", createdAt: new Date(now - 3_600_000).toISOString() },
      { kind: "issue" as const, number: 2, title: "B", author: "newbie", createdAt: new Date(now - 3_600_000).toISOString() },
      { kind: "issue" as const, number: 3, title: "C", author: "oldhand", createdAt: new Date(now - 3_600_000).toISOString() },
    ];
    const plan = api.planGreetings(items, cfg, {
      priorContributors: new Set(["oldhand"]),
      alreadyGreeted: new Set(),
      now,
      greetedThisRun: 0,
    });
    expect(plan.ready.map((i) => i.number)).toEqual([1]);
    expect(plan.skipped.find((s) => s.item.number === 2)?.reason).toBe("limit-reached");
    expect(plan.skipped.find((s) => s.item.number === 3)?.reason).toBe("not-first-time");
    expect(api.previewGreeting(plan.ready[0], cfg)).toContain("@newbie");
  });
});
