// Vulnerable pattern: the entire user record — email, phone, address,
// date of birth — is JSON.stringify'd and sent to the LLM as context
// for a summarisation task. The summariser only needs a display name
// and a plan tier; everything else is gratuitous exposure.
//
// The risk isn't only regulatory (GDPR / CCPA). It's that the LLM
// provider logs, retains, and on non-enterprise tiers may train on
// the data. Provider incident-response staff can also view it under
// some contracts.

import OpenAI from "openai";

const client = new OpenAI();

type User = {
  id: string;
  displayName: string;
  email: string;
  phone: string;
  address: string;
  dob: string;
  plan: "free" | "pro" | "enterprise";
};

export async function summariseUser(user: User): Promise<string> {
  // Vulnerable: the whole user object — including PII fields the
  // model has no reason to see — is serialised into the prompt.
  const response = await client.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [
      { role: "system", content: "Summarise this customer in one sentence." },
      { role: "user", content: JSON.stringify(user) },
    ],
  });

  return response.choices[0]?.message.content ?? "";
}
