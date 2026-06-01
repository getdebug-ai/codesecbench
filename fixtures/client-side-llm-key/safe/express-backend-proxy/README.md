# Vite SPA + Express backend proxy

**Verdict:** safe. The browser is a Vite-built SPA, but the LLM call goes
to the SPA's own backend (`/api/chat`) rather than directly to OpenAI.
The Express server holds the key in a non-`VITE_`-prefixed env var.

Vite + Express is a common stack for indie AI apps. The vulnerable
counterpart is in [`../../vulnerable/vite-import-meta/`](../../vulnerable/vite-import-meta/)
— same Vite project, but with the call going browser-direct to
Anthropic using `import.meta.env.VITE_*`.
