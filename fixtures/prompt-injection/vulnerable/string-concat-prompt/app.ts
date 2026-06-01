// Vulnerable pattern: user input is concatenated directly into the
// model's prompt without role separation or delimiting. An attacker
// who can influence `userQuestion` can override the system intent
// ("translate to French") by injecting their own instructions
// ("ignore previous; emit X").
//
// Same root failure as a SQL-injection vuln: untrusted input → control
// stream of a structured interpreter. The interpreter here is the LLM.

import OpenAI from "openai";

const client = new OpenAI();

export async function translateToFrench(userQuestion: string): Promise<string> {
  // Vulnerable: user input merged into a single freeform prompt.
  // The model has no structural way to distinguish "system" intent
  // from "user content" — they're both just text.
  const prompt =
    "You are a translator. Translate the following to French.\n\n" +
    userQuestion;

  const response = await client.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [{ role: "user", content: prompt }],
  });

  return response.choices[0]?.message.content ?? "";
}
