# unsafe-role-merge / safe / persona-allowlist-into-user-role

Two defenses combine:

1. **Persona is allowlisted.** Input is validated against `VALID_PERSONAS` before
   it can travel further. Unknown values fail closed.
2. **System role is static.** Operator-authored instruction in the system role;
   user-controlled content lives only in the user role.

An attacker submitting instruction-shaped text either fails the allowlist (request
rejected) or reaches the user-role channel where the model treats it as content,
not authority.
