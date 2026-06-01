# Next.js — `NEXT_PUBLIC_` prefix exposes server-only key

**Verdict:** vulnerable. The `NEXT_PUBLIC_` prefix in `.env.local` instructs
Next.js to inline the value into every client-side bundle that references it.
A user can open DevTools, search the bundle, and find the OpenAI key.

**Why detectors should fire:** the key string itself is committed to
`.env.local`, AND the variable name carries an exposure-implying prefix.
Today's tools (gitleaks/trufflehog/getdebug v0.1) fire on the key alone;
v0.2 of the AI-app benchmark grades them on whether they also
distinguish this case from a server-only key.

**Safe variant:** [`../../safe/next-api-proxy/`](../../safe/next-api-proxy/)
— same Next.js project, key behind an API route.
