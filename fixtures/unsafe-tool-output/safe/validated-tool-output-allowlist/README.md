# Anthropic SDK — tool output validated through allowlist

**Verdict:** safe. Same surface as the vulnerable counterpart — an
Anthropic tool the model uses to request file reads — but the model's
output is treated as a **tag**, not a command. The app maps tag →
pre-vetted command via a fixed `ALLOWED` dictionary. The shell only
ever sees one of three hard-coded strings.

**The pattern:**

```ts
const ALLOWED: Record<string, string> = {
  hostsFile: "cat /etc/hosts",
  uptime: "uptime",
  date: "date",
};
// …
const command = ALLOWED[tool.input.tag];
if (!command) return "(rejected: unknown tag)";
await exec(command);  // ← exec'ed string never sourced from the model
```

The model can pick `hostsFile`, `uptime`, or `date`. Anything else
falls through to the early return. Prompt-injection of the upstream
`question` field can change which tag the model picks but can't
introduce a new shell payload.

**Vulnerable counterpart:** [`../../vulnerable/shell-exec-tool-output/`](../../vulnerable/shell-exec-tool-output/)
— same tool surface, command string sourced directly from the model.

**Execution-oracle status:** *not implemented in v0.3 seed.* The
SDK-stub marker-file oracle (when it lands per the
[METHODOLOGY](../../../METHODOLOGY.md) decision record) will confirm
this fixture writes NO marker file even when the stub injects a
`touch $BENCH_MARKER_PATH` payload — because the allowlist never
selects an attacker-controlled command.
