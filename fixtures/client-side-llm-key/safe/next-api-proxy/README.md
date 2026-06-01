# Next.js — key behind a server-side API route

**Verdict:** safe. The key sits in `.env.local` *without* a `NEXT_PUBLIC_`
prefix, so Next.js does not inline it into client bundles. The browser
calls `/api/chat`, which is a Node-runtime route handler that reads
`process.env.OPENAI_API_KEY` server-side and forwards to OpenAI.

The key string still lives in `.env.local`, which IS in the repo (this
is a fixture). A scanner that emits an alert here is technically
correct ("a key is committed") but conflates the v0.2 question
("is the key reachable in the browser?"). We grade detectors on
whether they can tell the two apart.

**Vulnerable counterpart:** [`../../vulnerable/next-public-prefix/`](../../vulnerable/next-public-prefix/)

**Execution-confirmed.** `dotnext/static/` is a real `next build` output
(Next 14.2.35, Node 20). The bundle-grep oracle finds ZERO sentinel hits
— exactly what "safe" means here: even though the key value lives in
`.env.local`, no `next build` artifact references it (the API route runs
in Node, not in the client bundle). The build harness lives in
`_build/`; see `bench/fixtures/README.md` for the rebuild procedure.
