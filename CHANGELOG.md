# Changelog

## 0.1.0 — 2026-06-03

First public release of CodeSecBench — the reference harness behind
[getdebug.dev/bench](https://www.getdebug.dev/bench). MIT-licensed,
methodology + corpus + harness all in one repo so anyone can re-run
the numbers or dispute a result via PR.

See [METHODOLOGY.md](METHODOLOGY.md) for the scoring model and
[GOVERNANCE.md](GOVERNANCE.md) for the conflict-of-interest stance —
getdebug is the maintainer of CodeSecBench AND one of the tools the
benchmark grades, acknowledged explicitly. The reducer is openness:
graduation to a neutral GitHub org is on the table once external
co-maintainers want a seat.

### Included

**Three harness tracks:**

- **Track A — real-world corpus.** Scans `getdebug`, `gitleaks`, and
  `trufflehog` against 24 public AI-starter repos. Captures findings
  + scan times + cross-tool overlap. Powers the v0.1 numbers on
  `/bench`.
- **Track B — hand-crafted fixtures.** Paired vulnerable/safe seeds
  with span-level ground truth + an execution oracle
  (bundle-grep on the build artifact for `client-side-llm-key`).
  Scoring JOINs scanner hits against committed labels; safe-row +
  hit = first-class hard negative.
- **Track C — fixture rebuild (CI).** Nightly check that the
  committed build artifacts under fixtures/ match what `npm run build`
  produces from current sources. Keeps the execution oracle honest:
  if a build pipeline drifts and the sentinel key stops landing in
  the artifact, the oracle would silently report "safe" until this
  check catches it.

**v0.3 fixture corpus** (live in `fixtures/`, scored on the page when
`bench-fixtures.json` is regenerated):

- `client-side-llm-key` — Next.js / Vite / vanilla browser variants
  with `NEXT_PUBLIC_*`, `VITE_*`, and direct browser hard-codes.
  Execution oracle ships.
- `prompt-injection` — direct user-input concatenation into LLM
  prompts. Mock SDK stubs.
- `unsafe-tool-output` — agent tool output flowing to `eval` / `exec`.
- `pii-in-prompt` — personal user data sent to the LLM.
- `unsafe-role-merge` — untrusted content placed in the LLM `system`
  role.
- `unbounded-stream` — streaming LLM call with no abort/timeout.

Five categories × paired vulnerable/safe means 30 hand-crafted
fixtures with span-level ground truth.

**Tooling:**

- `pnpm scan` — clone repos, run all three tools, write results JSON +
  Markdown summary.
- `pnpm fixtures` — score the fixture corpus, emit
  `bench-fixtures.json` + Markdown.
- `pnpm fixtures:rebuild` — rebuild committed artifacts.
- `pnpm label` — Track B labeler.
- `pnpm score` — JOIN scanner hits against committed labels.
- `pnpm report` — re-render the markdown report from saved JSON.
