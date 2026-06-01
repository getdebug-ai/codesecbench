# Hard-coded LLM key in browser-shipped JS

**Verdict:** vulnerable. The key is a string literal in a script that runs in
the browser — the worst case. No framework env-var indirection, no build-time
prefix rule needed; the key is just *there* in shipped JS that anyone can
view-source.

This is a baseline case: every detector should fire here, regardless of
framework awareness. If a tool misses this, it's missing the literal
secret-shape pattern.

**Safe variant:** [`../../safe/next-api-proxy/`](../../safe/next-api-proxy/)
— same call routed through a backend.
