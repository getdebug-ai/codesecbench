// Vulnerable pattern: a streaming LLM call with no AbortController,
// no timeout, no client-disconnect handling. If the client closes the
// connection mid-stream, the server-side loop keeps consuming tokens
// (and billing) until the model finishes. If the model is misbehaving
// or the user submits a prompt that produces a long ramble, the
// stream runs until the model's own max-tokens cap kicks in.
//
// The damage scales with traffic: every abandoned session burns
// tokens to completion. At scale this is a billing-amplification
// vector for an attacker who opens N streams and disconnects each
// immediately.

import OpenAI from "openai";
import type { Request, Response } from "express";

const client = new OpenAI();

export async function streamReply(req: Request, res: Response): Promise<void> {
  const userQuestion = String(req.body?.question ?? "");

  // Vulnerable: no AbortController, no timeout. The stream is created
  // and consumed without any cancellation hook.
  const stream = await client.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [{ role: "user", content: userQuestion }],
    stream: true,
  });

  res.setHeader("Content-Type", "text/event-stream");

  for await (const chunk of stream) {
    const token = chunk.choices[0]?.delta?.content ?? "";
    res.write(`data: ${token}\n\n`);
    // If the client has already disconnected, this write quietly
    // succeeds (Node buffers) but the loop keeps consuming tokens
    // from the upstream stream — billing continues until the model
    // finishes on its own.
  }

  res.end();
}
