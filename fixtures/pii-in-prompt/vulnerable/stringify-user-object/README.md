# pii-in-prompt / vulnerable / stringify-user-object

`JSON.stringify(user)` of an object containing `email`, `phone`, `address`, and `dob`
is sent as the prompt body to an LLM that only needs a display name + plan tier.

The exposure is **structural**: the summariser task does not require any PII to do its
job, yet every PII field reaches the provider. Once the request lands at the provider,
the data is logged, retained per provider policy, and on non-enterprise tiers may flow
into training data or be visible to provider incident-response staff.

Safe variant in `../safe/redact-to-display-fields/` sends only the fields the model
genuinely needs.
