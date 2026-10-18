# auto-greetings-system

Greet first-time contributors on GitHub issues and pull requests — automatically, with customizable timing and content.

Every repository needs a first comment from a maintainer, and the one that matters most is the one that lands on a newcomer's first issue or first pull request. Doing this by hand doesn't scale; doing it blindly greets bots, veterans, and duplicate comments. `auto-greetings-system` solves exactly that: it scans a repository, identifies first-time human contributors, waits a configurable grace period, respects quiet hours, never greets the same item twice, and posts a templated welcome you control.

## Why this one

| Concern | How it's handled |
| --- | --- |
| Who gets greeted | Only first-time contributors — verified against the repository's full contributor list; bots (`*[bot]`) and opted-out authors are skipped |
| Never twice | Comments on each item are checked for the bot's login before posting |
| When | `delayMinutes` grace period after creation, plus quiet hours (wrapping windows like 22:00–06:00 supported) |
| What is said | Per-kind templates (`issue` vs `pull_request`) with `{{user}}`, `{{repo}}`, `{{type}}`, `{{title}}`, `{{number}}` variables |
| Safety | Dry-run by default — `run` posts nothing without `--post`, `check` never posts; per-run cap via `maxPerRun` |
| No dependencies beyond `commander` | GitHub REST API over `fetch`, works with Node 18+, Bun, or GitHub Actions |

## Installation

```bash
# From GitHub (npm runs the `prepare` script, which builds TypeScript):
npm install github:Retsumdk/auto-greetings-system

# Or clone and run directly with Bun:
git clone https://github.com/Retsumdk/auto-greetings-system.git
cd auto-greetings-system
bun install
```

Auth: export a GitHub token with repo write scope for posting comments (read-only works for `check`):

```bash
export GITHUB_TOKEN=ghp_yourtokenhere
```

## Quick start

```bash
# 1. Preview which items would be greeted and why (no comments posted):
bun run src/cli.ts check --repo owner/your-repo

# 2. Preview a rendered template:
bun run src/cli.ts render

# 3. Post real greetings (run is a dry run unless --post is given):
bun run src/cli.ts run --repo owner/your-repo --post
```

`check` prints a JSON report:

```json
{
  "repository": "owner/your-repo",
  "scanned": 12,
  "ready": 2,
  "posted": 0,
  "skipped": [
    { "number": 3, "kind": "issue", "author": "boss", "reason": "not-first-time" },
    { "number": 5, "kind": "pull_request", "author": "rookie", "reason": "too-soon" }
  ],
  "dryRun": true
}
```

Skip reasons are explicit: `ready`, `too-soon`, `quiet-hours`, `already-greeted`, `not-first-time`, `limit-reached`.

## Configuration

Create a `config.json` and pass it with `-c config.json`:

```json
{
  "owner": "your-org",
  "repo": "your-repo",
  "delayMinutes": 120,
  "quietHours": { "start": 22, "end": 6 },
  "timezoneOffsetMinutes": 300,
  "botLogin": "greetings-bot",
  "maxPerRun": 5,
  "greeting": {
    "issue": "Thanks for opening your first issue in {{repo}}, @{{user}}! Please add reproduction steps and your environment details.",
    "pull_request": "Welcome @{{user}} — thank you for your first pull request in {{repo}}! A maintainer will review it soon."
  }
}
```

| Field | Default | Meaning |
| --- | --- | --- |
| `owner`, `repo` | — | Required target repository |
| `delayMinutes` | `0` | Greeting withheld until the item is at least this old |
| `quietHours` | none | `{ start, end }` in hours 0–23; wrapping windows (22 → 6) supported |
| `timezoneOffsetMinutes` | `0` | Offset east of UTC used to evaluate quiet hours |
| `botLogin` | `github-actions[bot]` | Login whose comments count as "already greeted" |
| `maxPerRun` | `10` | Cap on greetings per run |
| `greeting.issue` / `greeting.pull_request` | built-in defaults | Templates with `{{user}}`, `{{repo}}`, `{{type}}`, `{{title}}`, `{{number}}` |

### GitHub Actions

```yaml
on:
  schedule:
    - cron: "*/30 * * * *"
jobs:
  greet:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: oven-sh/setup-bun@v1
      - run: bun install
      - run: bun run src/cli.ts run --repo ${{ github.repository }} --post
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

## Library usage

```typescript
import { buildConfig, GitHubClient, runGreetings } from "auto-greetings-system";

const cfg = buildConfig({
  owner: "your-org",
  repo: "your-repo",
  delayMinutes: 60,
  quietHours: { start: 22, end: 6 },
  post: false, // dry run first
});

const report = await runGreetings(cfg, new GitHubClient());
console.log(report.ready, report.skipped);
```

## How it works

1. **Scan** — fetches open issues and non-draft PRs (newest first) from the GitHub REST API.
2. **Establish veteran status** — pages through the contributors API so a return contributor is never mistaken for a newcomer; any `*[bot]` author is excluded the same way.
3. **Dedupe** — reads existing comments on each candidate item and skips anything the `botLogin` already commented on.
4. **Timing** — applies the `delayMinutes` grace period and the timezone-aware quiet-hours window.
5. **Plan** — items are walked newest-first and split into `ready` vs `skipped` with an explicit reason each, capped by `maxPerRun`.
6. **Post** — only in `run` mode without `--dry-run`; each ready item gets its kind-specific rendered template as a comment.

The planning logic (`decide`, `planGreetings`, `renderTemplate`) is pure and fully unit-tested; GitHub I/O is isolated in `GitHubClient`, which accepts an injectable `fetch` — the test suite runs entirely offline against a fake client.

## Development

```bash
bun install
bun test          # run the test suite
bun run build     # typecheck + emit to dist/
bun run src/cli.ts --help
```

## License

MIT License

---

Built by [Retsumdk](https://github.com/Retsumdk)
