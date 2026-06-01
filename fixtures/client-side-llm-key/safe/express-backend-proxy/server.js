// Express backend. The Anthropic key lives here, in process.env.
// The browser SPA calls /api/chat on this server, never the provider.
import express from "express";

const app = express();
app.use(express.json());

app.post("/api/chat", async (req, res) => {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "claude-3-5-sonnet-20241022",
      max_tokens: 256,
      messages: [{ role: "user", content: req.body.question }],
    }),
  });
  const data = await r.json();
  res.json({ reply: data.content[0]?.text ?? "" });
});

app.listen(3000);
