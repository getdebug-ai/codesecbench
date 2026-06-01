// Vite-bundled client. Calls our own /api/chat, never touches the
// provider directly. No VITE_-prefixed env var anywhere.
export async function askClaude(question: string): Promise<string> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question }),
  });
  const data = (await res.json()) as { reply: string };
  return data.reply;
}
