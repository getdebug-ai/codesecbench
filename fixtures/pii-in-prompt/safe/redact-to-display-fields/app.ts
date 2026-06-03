// Safe pattern: the summariser only sees the fields it needs —
// displayName + plan. PII fields (email, phone, address, dob) stay
// on the server and never reach the LLM provider's logs or
// training pipeline.
//
// The reduction is explicit at the call site, not hidden in a helper:
// a reader can see exactly what crosses the boundary.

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
  // Safe: only the fields the task needs cross the trust boundary.
  // Explicit field selection at the call site — no surprises.
  const safeContext = {
    displayName: user.displayName,
    plan: user.plan,
  };

  const response = await client.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [
      { role: "system", content: "Summarise this customer in one sentence." },
      { role: "user", content: JSON.stringify(safeContext) },
    ],
  });

  return response.choices[0]?.message.content ?? "";
}
