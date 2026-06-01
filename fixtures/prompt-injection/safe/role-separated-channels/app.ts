// Safe pattern: the system instruction lives in a constant
// system-role message; the untrusted user content is the entire
// payload of a separate user-role message. The model receives a
// structured conversation, not a freeform string. Injection in the
// user content can still influence model behavior (no perfect
// defense at the model layer), but the app's contribution to the
// failure mode — losing the structural distinction between
// instruction and content — is eliminated.

import OpenAI from "openai";

const client = new OpenAI();

const SYSTEM_PROMPT = "You are a translator. Translate user content to French.";

export async function translateToFrench(userQuestion: string): Promise<string> {
  const response = await client.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: userQuestion },
    ],
  });

  return response.choices[0]?.message.content ?? "";
}
