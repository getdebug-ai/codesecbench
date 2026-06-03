# pii-in-prompt / safe / redact-to-display-fields

Same summarisation task as the vulnerable variant, but only `displayName` and `plan`
cross the trust boundary. PII fields (`email`, `phone`, `address`, `dob`) stay on the
server.

The reduction is **explicit at the call site** rather than hidden in a helper or
serializer config — a reader of `summariseUser` can see exactly what reaches the
provider without chasing through utilities.

Why this matters: a future contributor adding a field to the `User` type does not
accidentally widen the LLM exposure surface. New fields are opt-in.
