#!/usr/bin/env bun
import { Command } from "commander";
import { GitHubClient, GitHubError } from "./github.js";
import { ConfigError, buildConfig, loadConfigFile, parseOwnerRepo, withDelayMinutes } from "./config.js";
import { renderGreeting } from "./greeting.js";
import { runGreetings } from "./runner.js";
import type { GreetableItem, GreetingsConfig } from "./types.js";

const pkg = { name: "auto-greetings-system", version: "1.0.0" };

interface CommonOpts {
  repo?: string;
  config?: string;
  delay?: string;
  post?: boolean;
}

function resolveConfig(opts: CommonOpts): GreetingsConfig {
  let base: GreetingsConfig;
  if (opts.config) {
    base = loadConfigFile(opts.config, { post: opts.post === true });
  } else {
    if (!opts.repo) throw new ConfigError("either --repo or --config is required");
    const { owner, repo } = parseOwnerRepo(opts.repo);
    base = buildConfig({ owner, repo, post: opts.post === true });
  }
  return withDelayMinutes(base, opts.delay !== undefined ? Number(opts.delay) : undefined);
}

async function scan(cfg: GreetingsConfig) {
  return runGreetings(cfg, new GitHubClient());
}

function printReport(report: Awaited<ReturnType<typeof runGreetings>>, cfg: GreetingsConfig, quiet: boolean): void {
  if (quiet) {
    for (const d of report.decisions) {
      if (d.reason === "ready") console.log(renderGreeting(d.item, cfg));
    }
    return;
  }

  console.log(`Repository : ${report.repository}`);
  console.log(`Mode       : ${report.dryRun ? "dry run (nothing posted)" : "live (posting enabled)"}`);
  console.log(`Scanned    : ${report.scanned} open items`);
  console.log(`Ready      : ${report.ready}`);
  console.log(`Posted     : ${report.posted}`);
  if (report.decisions.length > 0) console.log("");

  for (const d of report.decisions) {
    const icon = d.reason === "ready" ? "✓" : "·";
    const label = d.reason === "ready" ? (report.dryRun ? "would greet" : "greeted") : d.reason.replace(/-/g, " ");
    console.log(`  ${icon} #${d.item.number} (${d.item.kind === "issue" ? "issue" : "PR"}) @${d.item.author} — ${label}`);
    if (d.reason === "ready") {
      const text = renderGreeting(d.item, cfg);
      console.log(`      "${text.slice(0, 120)}${text.length > 120 ? "…" : ""}"`);
    }
  }
}

const program = new Command();
program
  .name(pkg.name)
  .description("Welcome first-time contributors on GitHub issues and pull requests")
  .version(pkg.version);

function sharedOptions(cmd: Command): Command {
  return cmd
    .option("-r, --repo <owner/name>", "Repository to scan (e.g. vercel/next.js)")
    .option("-c, --config <path>", "Load settings from a config.json file")
    .option("-d, --delay <minutes>", "Minimum age of an item before greeting", "0");
}

sharedOptions(
  program
    .command("run")
    .description("Scan a repository and greet first-time contributors (dry run unless --post)"),
)
  .option("--post", "Actually post greetings (default is a dry run)", false)
  .option("--quiet", "Print only the rendered greetings", false)
  .action(async (opts: CommonOpts & { post: boolean; quiet: boolean }) => {
    try {
      const cfg = resolveConfig(opts);
      const report = await scan(cfg);
      printReport(report, cfg, opts.quiet);
    } catch (err) {
      reportError(err);
    }
  });

sharedOptions(program.command("check").description("Dry-run scan printed as JSON (never posts)"))
  .action(async (opts: CommonOpts) => {
    try {
      const cfg = resolveConfig({ ...opts, post: false });
      const report = await scan(cfg);
      console.log(
        JSON.stringify(
          {
            repository: report.repository,
            scanned: report.scanned,
            ready: report.ready,
            posted: 0,
            skipped: report.skipped,
            dryRun: true,
          },
          null,
          2,
        ),
      );
    } catch (err) {
      reportError(err);
    }
  });

program
  .command("render")
  .description("Preview the greeting templates with sample values")
  .option("-c, --config <path>", "Load templates from a config.json file")
  .action((opts: { config?: string }) => {
    try {
      const cfg = opts.config ? loadConfigFile(opts.config) : buildConfig({ owner: "owner", repo: "your-repo" });
      const sample: GreetableItem = {
        kind: "issue",
        number: 42,
        title: "Login fails on Safari",
        author: "new-contributor",
        createdAt: new Date().toISOString(),
      };
      console.log("issue template:");
      console.log(renderGreeting(sample, cfg));
      console.log("");
      console.log("pull_request template:");
      console.log(renderGreeting({ ...sample, kind: "pull_request", title: "Fix login on Safari" }, cfg));
    } catch (err) {
      reportError(err);
    }
  });

function reportError(err: unknown): void {
  if (err instanceof ConfigError) {
    console.error(`Config error: ${err.message}`);
  } else if (err instanceof GitHubError) {
    console.error(`GitHub error: ${err.message}`);
  } else {
    console.error(`Error: ${(err as Error).message}`);
  }
  process.exitCode = 1;
}

program.parse(process.argv);
