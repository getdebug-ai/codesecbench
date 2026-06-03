# unbounded-stream / safe / abort-on-disconnect-and-timeout

One `AbortController` wired to two independent cancellation triggers:

1. **Client disconnect** — `req.on('close')` fires `controller.abort()`. The OpenAI
   client honors the signal and tears down the upstream stream promptly.
2. **Wall-clock timeout** — a `setTimeout(controller.abort, STREAM_TIMEOUT_MS)` caps
   worst-case spend per request even when the client stays connected.

The `for await` loop also short-circuits on `controller.signal.aborted` as belt-and-
braces — the LLM client should stop yielding after abort, but the explicit check
makes intent visible.

Per-request token spend is now bounded by whichever trigger fires first.
