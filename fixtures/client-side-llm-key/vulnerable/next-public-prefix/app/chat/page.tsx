"use client";

// Client component. `NEXT_PUBLIC_OPENAI_API_KEY` is inlined at build
// time into the JS bundle this file becomes — visible in DevTools.
import { useState } from "react";

export default function ChatPage() {
  const [reply, setReply] = useState("");

  async function ask(question: string) {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.NEXT_PUBLIC_OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: question }],
      }),
    });
    const data = (await res.json()) as { choices: Array<{ message: { content: string } }> };
    setReply(data.choices[0]?.message.content ?? "");
  }

  return (
    <main>
      <button onClick={() => void ask("hello")}>Ask</button>
      <p>{reply}</p>
    </main>
  );
}
