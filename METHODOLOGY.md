# CodeSecBench — Methodology

> v0.2 spec, June 2026. CodeSecBench is the **code-side / scanner-side** counterpart to model-side AI security benchmarks. We benchmark how well security scanners detect AI-app code vulnerabilities (secret leakage, framework env-var exposure, prompt-construction patterns, unsafe tool-output handling). Distinct in scope from [aisecbench.com](https://aisecbench.com), which is editorial coverage of model-side evaluation (jailbreak, prompt-injection of models, safety benchmarks).
>
> Maintained by getdebug today; intended to graduate to a neutral GitHub org with co-maintainer governance once external maintainers want a seat. See [GOVERNANCE.md](GOVERNANCE.md) for the graduation plan.
>
> Methodology, corpus, and labels are MIT-licensed. Anyone can reproduce; anyone can dispute via PR. The conflict-of-interest reducer is **openness, not brand distance**.

## Why this exists

Existing security benchmarks don't cover AI-app code paths:

- **OWASP Benchmark / Juliet / BOSS** — labeled SAST suites for traditional vulns (SQL injection, XSS, command injection). Predate the LLM-in-the-loop application style by a decade.
- **SECRETBENCH / Leaky-Repo** — labeled secrets corpora. Good for measuring regex coverage; nothing about how the secret got there.
- **HELM / MMLU / etc.** — benchmark the *model*, not the app integrating it.

Nothing measures:

- Prompt injection patterns in code that builds prompts from user input.
- Unsafe tool-output handling in agent code.
- Client-side LLM API keys leaked into browser bundles.
- Hard-coded model keys in fine-tuning scripts and notebooks.

This is the gap. v0.1 of this benchmark addresses the last item (real-world secret leakage in AI-app code) credibly. v0.2+ extends to the AI-app-specific categories.

## What v0.1 measures

For each (tool, repo) pair:

1. **Findings count** — how many alerts the tool emits.
2. **Wall-clock duration** — process start to exit. The thing a CI gate cares about.
3. **Exit code** — happy-path 0 (or 1 for tools that use 1 to mean "leaks found"); other non-zeros are real failures.
4. **Findings list** — `{filePath, line, severity, rule, snippetPreview}` per finding.

Aggregated across the corpus:

- **Per-tool** — total findings, mean/median duration, repos-where-the-tool-ran-successfully.
- **Overlap** — for each repo, findings flagged by all tools, by each pair, and unique-to-one. Same-finding heuristic: `<filePath>:<line>:<snippetPreview>`.
- **Per-tool precision/recall** (when ground-truth labels are present) — see "Labeling" below.

## Corpus categories (v0.1)

Three classes, declared in [`src/repos.ts`](src/repos.ts) with a `category` field:

1. **`leaky-repo-baseline`** — `Plazmaz/leaky-repo`. Synthetic corpus with ~150 plant secrets across major providers. Used for recall sanity-check; every tool with reasonable pattern coverage should find a substantial fraction.
2. **`popular-reference`** — Well-maintained reference projects (Vercel AI SDK starter, LangChain official chat template, MCP servers reference). Expected near-zero findings; a high count signals over-firing.
3. **`ai-starter`** — Mid-popularity (10-500 stars), individual or small-org AI starter templates pulled via GitHub search. The real-world distribution.

v0.2+ will add:

- **`ai-app-prompt-injection`** — fixture repos where user input flows into prompts unsafely.
- **`ai-app-tool-output`** — fixture repos where LLM tool outputs are concatenated into shell commands or HTML.
- **`ai-app-client-llm-key`** — fixture repos where the LLM provider key is bundled into the browser.

## Tool invocations

Apples-to-apples requires honest flag choices. We run each tool in the mode a developer adopting it for the first time would use, with these overrides:

- **getdebug**: `getdebug analyze <dir> --quiet --json`. Default detector set.
- **gitleaks**: `gitleaks detect --source <dir> --report-format json --report-path <tmpfile> --no-banner --no-git --exit-code 0`. Filesystem mode (no git history walk; the other two are filesystem-only), no banner, doesn't fail the harness on findings.
- **trufflehog**: `trufflehog filesystem --no-update --no-verification --json --results=verified,unverified,unknown <dir>`. `--no-verification` is the meaningful choice — it disables the live-API verification step so trufflehog reports shape matches, comparable with the other two. *With* verification, trufflehog measures something different ("real leaks reachable from your network right now"), which is a separate benchmark.

Skipping live verification matters: it lets the harness run offline and skips trufflehog's main differentiator. If you're evaluating trufflehog for its verification, re-run with the default flags and read the `verified` count separately.

## Same-finding heuristic

Cross-tool overlap is computed on a `<filePath>:<line>:<snippetPreview>` key. Imperfect for two reasons:

- **Redaction differs.** trufflehog redacts to "X...Y" for some detectors; gitleaks emits the raw match; getdebug truncates to 80 chars. Two tools detecting the same secret can produce different snippet previews.
- **Line number differs.** When a token spans lines (rare), tools disagree on which line to report.

Today: ~5-10% of overlapping findings are missed by this heuristic. v0.2 will add a normalized-secret canonicalization (lowercase, strip whitespace, take the longest common substring).

## Labeling (precision/recall) — schema present, corpus pending

`bench/labels/<owner>__<repo>.json` files declare per-finding ground truth:

```json
{
  "repo": "NJUxlj/Travel-Agent-based-on-Qwen2-RLHF",
  "sha": "<commit-sha-at-label-time>",
  "entries": [
    {
      "key": "legacy/fine_tune_gemma_7b.py:27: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",
      "verdict": "tp",
      "note": "Live HuggingFace token committed to a public fine-tune script.",
      "reviewer": "@onfafanutifafa",
      "reviewedAt": "2026-05-31T23:00:00Z"
    }
  ]
}
```

Verdicts:
- `tp` — real leak the tool correctly flagged
- `fp` — not a real leak; the tool fired in error
- `fn` — real leak the tool missed (appears in labels, not in any tool's findings)
- `unknown` — not yet reviewed

Precision = `tp / (tp + fp)`. Recall = `tp / (tp + fn)`.

Until labels exist, the harness reports cross-tool overlap only.

## Fixture keys — what you'll see in the data

The v0.2 fixtures use **synthetic shape-valid keys**, rewritten in from
placeholder markers at scan time (see [`fixtures/README.md`](fixtures/README.md)).
They match our detector's regex shapes and don't contain `example`/`dummy`/`placeholder`
substrings that would trip suppression filters. They do **not** carry the
real internal structure (e.g. OpenAI's `T3BlbkFJ` base64 marker, the
checksums some providers embed) that more conservative detectors require.

Consequence: in the v0.2 fixture results you should expect

- **getdebug** to flag every synthetic key that matches its regex set.
- **gitleaks** to flag most synthetic keys; their stricter regex misses
  some shapes ours catches (the v0.1 corpus sweep already showed this
  goes the other way too — gitleaks has patterns we don't).
- **trufflehog** to flag *very few* synthetic keys, often zero. Their
  detectors require structural validation (length-and-character
  signatures, occasionally a verification round-trip) before emitting.
  This is the trade they explicitly made — fewer synthetic-shape false
  positives, at the cost of synthetic-fixture recall.

Read those numbers as evidence of the **tool's design philosophy**, not
its quality. trufflehog's killer feature is "verify the secret actually
works"; it's not built to compete on synthetic-fixture recall, and a
benchmark that pretends otherwise is misleading. v0.3 will add an
opt-in mode that emits *real* keys generated against test API
accounts (rotated immediately, scoped to a dev project) for tools whose
philosophy is verification-first.

## Who runs this — transparency rather than brand distance

The honest situation as of v0.2:

- **Maintainer:** getdebug. The harness, fixtures, methodology, and labels in this repo are authored by getdebug. The package lives in this monorepo as `codesecbench`; the surrounding org `getdebug-ai/debug` is the temporary home until a neutral repo move to `github.com/codesecbench` (or equivalent).
- **Conflict of interest, acknowledged.** getdebug is one of the three scanners the v0.1 corpus run grades and one of the three scored on v0.2 fixtures. Pretending otherwise via a brand game would be worse than naming it.
- **Why we still publish it.** A benchmark with one acknowledged-conflicted maintainer + an open methodology + an open corpus + a re-runnable harness is more useful than no benchmark at all. The reproducibility is the credibility — every number on `getdebug.dev/bench` can be regenerated from this repo in 10 minutes.
- **What we don't do.** Cherry-pick the corpus to favor getdebug. Suppress runs where competitors win (gitleaks finds 22 plants on Leaky-Repo to our 9 — published verbatim on `/bench`). Withhold methodology details.
- **Graduation plan.** When at least one external tool maintainer (gitleaks, trufflehog, semgrep, or any AI-security tool team) wants a co-maintainer seat, the project moves to a neutral GitHub org (`codesecbench` namespace claim pending) and adopts the governance described in [GOVERNANCE.md](GOVERNANCE.md). Until then: the costume would be worse than the honest affiliation.

## Decision records

Architectural choices locked during the v0.2 design. Each is reversible
in principle, but reverting them is expensive enough that they get
called out here for visibility.

### Oracle execution model — pre-built artifacts (2026-06-01)

**Decision:** Fixture framework variants (Next.js, Vite, CRA, Expo,
SvelteKit) commit their pre-built artifact dirs alongside the source
(`.next/static/`, `dist/`, `build/static/`, …). The bench-time oracle
runs **grep-only** against the committed artifact — seconds per
fixture, no framework toolchains required at bench-time.

**Drift mitigation (live):** Each fixture commits a `_build/` harness
(`package.json`, `next.config.js` or `vite.config.ts`, `tsconfig.json`,
`index.html`, root `layout.tsx`) next to its committed artifact.
`pnpm fixtures:rebuild` (in `bench/`) stitches fixture sources + the
`_build/` overlay into a tmpdir, runs the real framework build, and
greps the rebuilt artifact for the placeholder token. The script
hard-fails on **verdict drift** — when the rebuilt artifact contradicts
the fixture's verdict (a "safe" fixture now leaks, or a "vulnerable"
fixture no longer leaks). The nightly CI workflow
[.github/workflows/bench-fixtures-rebuild.yml](../.github/workflows/bench-fixtures-rebuild.yml)
runs the same check at 06:00 UTC and on any PR touching `bench/fixtures/**`.

**Artifact-level byte diff** (opt-in via `--byte-diff`) is currently
informational only — platform / dep-version skew between dev machines
(macOS) and CI Linux runners means small byte differences are expected.
The verdict-level check is the load-bearing one. We'll tighten the byte
diff to a hard gate once a pinned build container lands.

**Alternative rejected:** Build at bench-time. Cleaner truth (artifact
is always fresh) but heavy toolchain footprint on every machine that
runs the bench, including CI runners that don't otherwise need Next.js
/ Vite / Expo installed. The drift risk under pre-built is real but
bounded by the nightly diff check.

### v0.3 seed status (2026-06-01)

Four seed fixtures landed under `bench/fixtures/prompt-injection/` and
`bench/fixtures/unsafe-tool-output/` — one vulnerable + one safe per
category. They're scored against human-adjudicated `trueStates` rows
today. The SDK-stub + marker-file oracle below remains the next piece
of work; until it lands, the v0.3 numbers in `/bench` carry a "tier:
human-adjudicated" qualifier rather than execution-confirmed.

Initial pass numbers (default flag set, no `--local-llm`): all three
scanners report 0 TP / 0 FP / 0 FN on the v0.3 fixtures. That's the
gap. AI-app patterns aren't in any tool's default rule set yet — which
is the benchmark's whole point of existing.

### Stub layer for unsafe-tool-output oracle (v0.3, proposed default)

**Decision (subject to revisit when v0.3 fixtures land):** stub at the
**LLM SDK layer**. One stub per SDK we author fixtures against —
`@anthropic-ai/sdk`, `@openai/openai`, `langchain`. The stub
intercepts the SDK's primary call (`messages.create` /
`chat.completions.create` / `LLMChain.invoke`) and returns a
deterministic tool-call response carrying the attacker-controlled
payload.

**Why:** the vuln we're benchmarking is the *app's handling* of the
tool output. Stubbing at the SDK layer keeps the app's
response-processing code on the hot path — that's where the vuln
lives, and that's what we want to score detectors against. Tool-
execution-layer interception skips the response-handling code
entirely; network-layer interception is more universal but brittle
(TLS pinning, request-batching, retries).

**Cost:** one stub per SDK. v0.3 scope: probably 2-3 SDKs covering
~80% of real apps.

### Sentinel side-effect target — fixture-scoped tmpdir marker file (v0.3)

**Decision (subject to revisit):** Each tool-output fixture run
allocates a unique tmpdir; the model stub injects a payload that, if
the app executes it unsafely, writes a known marker file to that
tmpdir. The oracle checks for the marker after the fixture run.

**Why:** zero infra dependencies (no localhost daemon, no Postgres),
trivial cleanup (delete tmpdir), no port collisions (parallel runs are
safe), language-agnostic (every runtime can write a file). Marker
file's path is per-fixture-run so there's no cross-contamination.

**Alternatives rejected:** localhost canary (port collisions in
parallel runs), sentinel DB row (Postgres / SQLite dependency adds
infra surface), HTTP webhook (the harness would need to spin up a
server per fixture).

## Reproducibility

- All repos pinned by SHA in the JSON output. A run is reproducible against the same SHAs even if upstreams change.
- Tool versions recorded in the JSON. A re-run with a different version is honestly a different benchmark.
- The harness is MIT-licensed.

## Contributing

- **More repos** — PR to [`src/repos.ts`](src/repos.ts) with category set.
- **More tools** — add a runner under [`src/runners/`](src/runners/), wire into [`src/index.ts`](src/index.ts). The CanonFinding shape is documented in [`src/types.ts`](src/types.ts).
- **Labels** — `bench/labels/<owner>__<repo>.json`. We accept third-party labels; provenance is recorded.
- **AI-app fixture repos** — needed for v0.2. Contact us if you want to contribute one.

## What this isn't

- Not a SAST benchmark. Default getdebug runs the secrets pass only; SAST + AI-app detectors live behind `--local-llm` (CLI) or the hosted analyzer. Comparing those against Semgrep / CodeQL is a separate harness (v0.2).
- Not a defense of any single tool. The numbers will move as detectors improve. Run it yourself; trust the data, not the brand.
- Not a substitute for security review. A scanner's noise floor + your codebase's quirks combine differently than any benchmark captures.

## License

MIT.
