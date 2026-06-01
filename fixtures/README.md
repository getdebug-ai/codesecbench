# CodeSecBench fixtures

Hand-crafted seed fixtures for the AI-app security categories the public-repo
corpus doesn't cover directly. Each fixture is a minimal-but-realistic code
sample demonstrating one vulnerability shape or one safe variant of the same
pattern.

## Why fixtures (and why not just committed real keys)

Three constraints, all real:

1. **GitHub push protection** blocks commits that contain provider-shaped
   secret strings. A benchmark needs strings the scanners will actually flag.
2. **Our own secret-scanning CI** would flag the benchmark itself if we
   committed shape-valid keys, polluting the signal.
3. **Reproducibility** wants the fixtures to live in version control with the
   labels, not in an out-of-band tarball.

The way out: commit fixtures with **placeholder markers** like
`<<PLACEHOLDER_OPENAI_PROJECT_KEY>>`. A materializer (`bench/src/fixtures.ts`)
copies each fixture to a tmpdir at scan time and rewrites placeholders into
shape-valid synthetic keys. The detectors-under-test see real-shape strings;
the repo history stays clean.

**Filename rule for dotenv files.** The root `.gitignore` blocks `.env.*`
across the whole repo as a real safety net against credential leaks.
Fixtures that need to be materialized as `.env`, `.env.local`,
`.env.production`, etc. are committed with a leading `dotenv` prefix:

| In-repo (committed) | Materialized (what scanners see) |
|---|---|
| `dotenv` | `.env` |
| `dotenv.local` | `.env.local` |
| `dotenv.production` | `.env.production` |

The materializer rehydrates the dot at scan time. Don't bypass this by
exempting paths in `.gitignore` — keeping the global rule bright-line
matters more than fixture authoring ergonomics.

## Categories (v0.2)

- **`client-side-llm-key/`** — LLM provider keys exposed via framework
  client-side env-var prefixes (`NEXT_PUBLIC_`, `VITE_`, `REACT_APP_`,
  `EXPO_PUBLIC_`) or hard-coded into browser-bundled code. Safe variants
  put the key behind a backend proxy or use a server-only env var. **In
  scope this version.**
- **`prompt-injection/`** — *future v0.3*. User input flowing into prompts
  without delimiting / structured channels.
- **`unsafe-tool-output/`** — *future v0.3*. LLM tool output acted upon
  (model returns shell/SQL/URL, app executes without validation). Choice
  pending: tool-output-fed-back-into-prompt (injection) vs
  tool-output-acted-upon (this one).

## Fixture layout

Each fixture is a directory with at minimum:

- `README.md` — what the pattern is, why it's vulnerable or safe, references.
- Source files demonstrating the pattern (`.tsx`, `.ts`, `.js`, `.env*`, etc.)
- `expected.json` — span-level ground-truth labels: file, line, variable,
  verdict (`exposed-client` / `server-only` / `placeholder`), reviewer,
  confidence tier.

The `expected.json` schema is enforced when the runner loads the fixture.

## Provenance tags

Every label entry carries one of:

- `generated` — algorithmically constructed (mutation of a seed).
- `human-adjudicated` — reviewed by one or more humans, written by hand.
- `fix-derived` — extracted from a security-fix commit (vulnerable + safe
  pair sourced from before/after).
- `execution-confirmed` — verified by an automated oracle (e.g. built the
  bundle and grep'd for the key string).

All seed fixtures shipped in v0.2 are `human-adjudicated`. Mutation-based
expansion and CVEfixes-style mining come in v0.3+.

## Running

```bash
# Materialize all fixtures (placeholders → shape-valid keys) and run
# every tool against each. Emits per-fixture verdicts + per-tool
# precision/recall.
cd bench
pnpm fixtures
```

Output lands in `results/fixtures-<ts>.json` + `.md` alongside the
corpus-sweep results.
