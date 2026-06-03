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

**Filename rule for dotenv + artifact dirs.** The root `.gitignore` blocks
`.env.*`, `**/.next/`, and `**/dist/` as a real safety net (no real
credentials committed; no stray dev builds tracked). Fixtures that need
those names at scan time are committed with a leading `dot…` prefix and
rehydrated by the materializer:

| In-repo (committed)   | Materialized (what scanners + oracle see) |
|-----------------------|-------------------------------------------|
| `dotenv`              | `.env`                                    |
| `dotenv.local`        | `.env.local`                              |
| `dotenv.production`   | `.env.production`                         |
| `dotnext/static/…`    | `.next/static/…` (Next.js build artifact) |
| `dotdist/assets/…`    | `dist/assets/…` (Vite build artifact)     |
| `dotsvelte-kit/…`     | `.svelte-kit/…`                           |
| `dotoutput/…`         | `.output/…` (Nuxt)                        |

The materializer rehydrates the dot at scan time. Don't bypass this by
exempting paths in `.gitignore` — keeping the global rule bright-line
matters more than fixture authoring ergonomics. The allowlist of
dot-prefixed directory names lives in `bench/src/fixtures.ts`
(`DOT_DIRS`); add new entries there.

**Pre-built artifacts.** Framework fixtures (`next.js`, `vite`, …) commit
the build output under `dotnext/static/` or `dotdist/assets/` so the
bundle-grep oracle runs without re-building per-scan. The build harness
used to produce the artifact (`package.json`, `tsconfig.json`,
`next.config.js` or `vite.config.ts`, `index.html`, root `layout.tsx`)
lives in `_build/` next to the artifact. Rebuilding from scratch:
`pnpm fixtures --rebuild` (see [bench/README.md](../README.md)). The
nightly CI workflow runs the same rebuild and diffs against the
committed artifact.

## Categories

- **`client-side-llm-key/`** *(v0.2, execution-confirmed via bundle-grep)*
  — LLM provider keys exposed via framework client-side env-var
  prefixes (`NEXT_PUBLIC_`, `VITE_`, `REACT_APP_`, `EXPO_PUBLIC_`) or
  hard-coded into browser-bundled code. Safe variants put the key
  behind a backend proxy or use a server-only env var.
- **`prompt-injection/`** *(v0.3 seed, human-adjudicated only)* —
  User input flowing into prompts without delimiting / structured
  channels. Seed fixtures: vulnerable string-concat into a single
  freeform prompt; safe role-separated channels (system + user). The
  SDK-stub oracle (per METHODOLOGY decision record) is pending.
- **`unsafe-tool-output/`** *(v0.3 seed, human-adjudicated only)* —
  LLM tool output acted upon: model returns shell/SQL/URL, app
  executes without validation. Seed fixtures: vulnerable
  `child_process.exec(tool.input.command)`; safe allowlist mapping
  `tag → pre-vetted command`. The SDK-stub marker-file oracle (per
  METHODOLOGY decision record) is pending.
- **`pii-in-prompt/`** *(v0.3 seed, human-adjudicated only — added 2026-06-03 alongside the CLI local AI-app detector)* —
  User PII (email, phone, address, dob) sent to the LLM provider as
  prompt context. Seed fixtures: vulnerable `JSON.stringify(user)`
  of a whole user record; safe explicit field selection
  (`displayName` + `plan` only). No oracle yet — LLM-as-judge or
  field-name AST analyser are the candidate paths.
- **`unsafe-role-merge/`** *(v0.3 seed, human-adjudicated only — added 2026-06-03)* —
  Untrusted user content interpolated into the LLM `system` role,
  bypassing the model's instruction-following authority hierarchy.
  Seed fixtures: vulnerable user-persona-into-system role; safe
  allowlist + user-role-only routing. No oracle yet — system-role-
  content AST analyser is the candidate path.
- **`unbounded-stream/`** *(v0.3 seed, human-adjudicated only — added 2026-06-03)* —
  Streaming LLM calls with no AbortController, no timeout, no client-
  disconnect handler. Billing-amplification + resource-exhaustion risk
  at scale. Seed fixtures: vulnerable for-await loop with no
  cancellation; safe AbortController wired to req.on('close') + wall-
  clock timeout. No oracle yet — call-graph analysis of signal
  propagation is the candidate path.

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
