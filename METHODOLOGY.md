# AI-App Security Benchmark — methodology

> Version 0.1. Run by getdebug. The harness, corpus, and labels are open source — anyone can reproduce, anyone can dispute.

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
