# Vite — `VITE_` prefix exposes the key in `import.meta.env`

**Verdict:** vulnerable. Vite/Vue/SvelteKit-vite/Solid all inline any
env var prefixed `VITE_` into the client bundle via `import.meta.env`.
Same exposure shape as `NEXT_PUBLIC_`, different framework.

**Safe variant:** [`../../safe/express-backend-proxy/`](../../safe/express-backend-proxy/)
— the call goes through a Node backend that holds the key.
