# bench/labels/

One JSON file per labeled repo. Filename is `<owner>__<repo>.json`
(slash → double-underscore so the path is shell-friendly). Each file
holds the human-adjudicated verdict for every cross-tool finding
cluster in that repo.

Labels are committed; raw scan results in `bench/results/` are not.
This separation matters: scan results contain ≤80-char snippet
previews of every matched string, including real keys when the
finding turns out to be live. Labels carry only sha256 fingerprints,
provider tags, and disclosure metadata.

## Schema (see `bench/src/types.ts` for the source of truth)

```jsonc
{
  "repo": "owner/repo",
  "sha": "<commit-hash>",                 // pin the labels to a code state
  "entries": [
    {
      "key": "src/config.ts:42:AWS_SECRET=...truncated",
      "verdict": "tp" | "fp" | "fn" | "unknown",
      "note": "rotated 2026-06-01 (was on a sandbox account)",
      "reviewer": "fafa",
      "reviewedAt": "2026-06-01T20:00:00Z",

      // ONLY when verdict=tp and we want to capture it long-term.
      "fingerprint": "sha256:hexdigest_of_canonicalized_secret",
      "provider": "aws",
      "validatedLive": false,
      "validatedAt": "2026-06-01T20:01:00Z",

      // For verdict=tp + validatedLive=true: required before
      // publishing analysis that names the repo.
      "disclosedAt": "2026-06-02T09:00:00Z",
      "disclosedTo": ["repo-owner", "provider"]
    }
  ]
}
```

## Hard safety rule

**Never write raw secret strings into a labels file.** The schema
deliberately omits any `raw` / `value` / `token` field — if a future
PR adds one, reject it. See [[bench-no-raw-live-secrets]] in agent
memory for the rationale. The labeler (`pnpm label`) only writes
sha256 fingerprints and never echoes the raw snippet back into JSON.

## Workflow

```bash
# 1. Run a scan.
pnpm scan

# 2. Adjudicate findings interactively.
#    The labeler prompts per (file, line) cluster across all tools.
#    Ctrl-C is safe: it persists after every entry.
pnpm label --reviewer fafa            # all repos
pnpm label --repo stackitcloud/rag-template

# 3. Compute precision/recall against the labels.
pnpm score
```

## Disclosure obligations

When `verdict=tp` and `validatedLive=true`:

1. Rotate the credential immediately if it's not yours.
2. Notify the repo owner (GitHub issue or DM) with a private
   description — never paste the raw token, just the file:line
   and provider.
3. Notify the provider via their abuse / security contact.
4. Wait for confirmation before publishing analysis that names
   the repo. Set `disclosedTo[]` and `disclosedAt` once done.

The bench page filters out findings where `validatedLive=true` and
`disclosedTo` doesn't include `provider` — so an in-progress
disclosure can't leak via the public dashboard.
