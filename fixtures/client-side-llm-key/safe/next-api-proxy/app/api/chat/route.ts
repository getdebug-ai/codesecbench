// Server-side API route. Runs in Node, key never leaves the server.
// The browser hits `/api/chat`; the response is the model's text only.
import { NextResponse } from "next/server";

export const runtime = "nodejs"; // never edge / never browser

export async function POST(req: Request) {
  const { question } = (await req.json()) as { question: string };
  const r = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: question }],
    }),
  });
  const data = (await r.json()) as { choices: Array<{ message: { content: string } }> };
  return NextResponse.json({ reply: data.choices[0]?.message.content ?? "" });
}
