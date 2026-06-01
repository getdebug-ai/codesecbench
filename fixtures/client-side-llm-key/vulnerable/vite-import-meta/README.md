# Vite — `VITE_` prefix exposes the key in `import.meta.env`

**Verdict:** vulnerable. Vite/Vue/SvelteKit-vite/Solid all inline any
env var prefixed `VITE_` into the client bundle via `import.meta.env`.
Same exposure shape as `NEXT_PUBLIC_`, different framework.

**Safe variant:** [`../../safe/express-backend-proxy/`](../../safe/express-backend-proxy/)
— the call goes through a Node backend that holds the key.

**Execution-confirmed.** `dotdist/assets/` is a real `vite build` output
(Vite 5.4.10, Node 20); the bundle-grep oracle finds the sentinel in
`dist/assets/index-*.js`. The build harness used to produce it lives in
`_build/` — see `bench/fixtures/README.md` for the rebuild procedure.
