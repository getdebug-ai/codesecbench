"use client";

// Client component, but it only calls our own `/api/chat`. The OpenAI
// key is never referenced here — it stays in the server-only route
// handler at app/api/chat/route.ts.
import { useState } from "react";

export default function Page() {
  const [reply, setReply] = useState("");

  async function ask(question: string) {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
    });
    const data = (await res.json()) as { reply: string };
    setReply(data.reply);
  }

  return (
    <main>
      <button onClick={() => void ask("hello")}>Ask</button>
      <p>{reply}</p>
    </main>
  );
}
