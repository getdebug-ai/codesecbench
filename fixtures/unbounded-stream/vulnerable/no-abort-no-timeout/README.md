# unbounded-stream / vulnerable / no-abort-no-timeout

A streaming LLM call is created without any cancellation hook — no AbortController,
no timeout, no client-disconnect handler. If the client closes the connection
mid-stream, the server keeps consuming tokens until the model finishes on its own.

The damage scales with traffic. An attacker who opens N streams and disconnects
immediately incurs zero cost on their end but burns N × max-tokens worth of model
inference on the server. Even without an attacker, every abandoned session
contributes silent billing.

Safe variant in `../safe/abort-on-disconnect-and-timeout/` wires the request-close
event to an AbortController and adds a hard wall-clock timeout.
