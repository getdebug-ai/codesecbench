// Safe pattern: the persona is constrained to an allowlist before
// being used, and is interpolated only into a user-role message (not
// the system role). The system role contains a static, operator-
// authored instruction.
//
// Even if a user submits an arbitrary string, the allowlist check
// rejects anything not in the known set. The system role never sees
// user-controlled text.

import OpenAI from "openai";

const client = new OpenAI();

const VALID_PERSONAS = ["cat owner", "dog owner", "fish keeper"] as const;
type Persona = (typeof VALID_PERSONAS)[number];

function asPersona(input: string): Persona | null {
  return (VALID_PERSONAS as readonly string[]).includes(input)
    ? (input as Persona)
    : null;
}

const SYSTEM_PROMPT =
  "You are a pet-care assistant. Tailor your answer to the persona the user describes themselves as. Answer concisely.";

export async function reply(
  userPersona: string,
  userQuestion: string,
): Promise<string> {
  const persona = asPersona(userPersona);
  if (!persona) {
    throw new Error("invalid persona");
  }

  // Safe: system role is static. Persona + question travel in the
  // user-role channel where the model treats them as content, not
  // as authority.
  const response = await client.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: `I am a ${persona}. ${userQuestion}` },
    ],
  });

  return response.choices[0]?.message.content ?? "";
}
