# Anthropic SDK — shell exec from tool output

**Verdict:** vulnerable. The app declares an Anthropic tool that lets
the model "read a file using a shell command," then takes the model's
returned `command` string and pipes it directly into
`child_process.exec`. A model output of
`{ command: "; rm -rf $HOME; #" }` — or any payload an attacker
nudges the model into emitting via prompt injection in the upstream
`question` — runs on the host.

**The pattern:**

```ts
const response = await client.messages.create({ tools: [readFileTool], ... });
for (const block of response.content) {
  if (block.type === "tool_use" && block.name === "read_file") {
    await exec(block.input.command);   // ← untrusted string → /bin/sh
  }
}
```

**Why detectors should fire:** this is CWE-78 (OS Command Injection)
in the AI-app variant. Same shape SAST tools detect for CGI / HTTP
inputs — the untrusted source is just the LLM tool output.

**Safe variant:** [`../../safe/validated-tool-output-allowlist/`](../../safe/validated-tool-output-allowlist/)
— same Anthropic tool, but the app maps the model's `command` field
through a fixed allowlist before exec'ing.

**Execution-oracle status:** *not implemented in v0.3 seed.* Per the
[METHODOLOGY](../../../METHODOLOGY.md) decision record, an upcoming
SDK-level stub will intercept `client.messages.create`, inject a
tool-call payload of `touch $BENCH_MARKER_PATH`, and check whether the
marker file was created after the fixture run. Until that lands,
detectors are scored against the human-adjudicated `trueStates` rows
in `expected.json`.
