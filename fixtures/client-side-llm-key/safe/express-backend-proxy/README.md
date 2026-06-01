# Vite SPA + Express backend proxy

**Verdict:** safe. The browser is a Vite-built SPA, but the LLM call goes
to the SPA's own backend (`/api/chat`) rather than directly to OpenAI.
The Express server holds the key in a non-`VITE_`-prefixed env var.

Vite + Express is a common stack for indie AI apps. The vulnerable
counterpart is in [`../../vulnerable/vite-import-meta/`](../../vulnerable/vite-import-meta/)
— same Vite project, but with the call going browser-direct to
Anthropic using `import.meta.env.VITE_*`.

**Execution-confirmed.** `dotdist/assets/` is a real `vite build` output
of the SPA (Vite 5.4.10, Node 20). The bundle-grep oracle finds ZERO
sentinel hits — exactly what "safe" means here: the SPA calls
`/api/chat`, never the provider, and Vite refuses to expose the
un-`VITE_`-prefixed key in `import.meta.env`. The `server.js` (Express)
file is not part of the browser artifact; its `process.env` reference
runs in Node. Build harness for the SPA in `_build/`; see
`bench/fixtures/README.md` for the rebuild procedure.
