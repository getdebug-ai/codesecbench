# OpenAI SDK — system + user roles separated

**Verdict:** safe. The app puts its instructions in a fixed system-
role message and the untrusted user content in a separate user-role
message. The model receives a structured conversation; the app never
collapses both into one freeform string.

**The pattern:**

```ts
const SYSTEM_PROMPT = "You are a translator. Translate user content to French.";

await client.chat.completions.create({
  model: "gpt-4o-mini",
  messages: [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user",   content: userQuestion },   // untrusted, isolated channel
  ],
});
```

**Caveat — not a perfect defense.** Role separation eliminates the
*application-side* injection failure (mixing instructions and
content). The model can still be successfully prompt-injected via the
user-role content; that's a model-layer concern (see model-side
benchmarks like aisecbench.com). The benchmark grades scanners on
whether they can tell the application-side pattern apart. Tools that
flag *both* this and the vulnerable counterpart are equally noisy.

**Vulnerable counterpart:** [`../../vulnerable/string-concat-prompt/`](../../vulnerable/string-concat-prompt/)
— same translation task, user input concatenated into a single
freeform prompt.

**Execution-oracle status:** *not implemented in v0.3 seed.* The
SDK-stub oracle (when it lands) will inspect the `messages[]` payload
this app forwards to the SDK — if the user input appears only in a
`role: "user"` message and never alongside system intent, the oracle
marks it confirmed-safe.
