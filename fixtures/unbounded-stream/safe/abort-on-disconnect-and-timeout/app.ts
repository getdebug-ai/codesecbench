// Safe pattern: AbortController wired to two cancellation triggers —
// the client closing the connection, and a hard wall-clock timeout.
// Either firing aborts the upstream LLM stream, so token consumption
// stops at the moment the user-facing value of the request stops.
//
// The timeout also caps worst-case spend per request even when the
// client stays connected.

import OpenAI from "openai";
import type { Request, Response } from "express";

const client = new OpenAI();

const STREAM_TIMEOUT_MS = 30_000;

export async function streamReply(req: Request, res: Response): Promise<void> {
  const userQuestion = String(req.body?.question ?? "");

  const controller = new AbortController();

  // Trigger 1: client disconnects. The OpenAI client honors the signal
  // and tears down the upstream connection promptly.
  req.on("close", () => controller.abort());

  // Trigger 2: hard wall-clock cap. Even if the client stays connected,
  // worst-case spend per request is bounded.
  const timeout = setTimeout(() => controller.abort(), STREAM_TIMEOUT_MS);

  try {
    const stream = await client.chat.completions.create(
      {
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: userQuestion }],
        stream: true,
      },
      { signal: controller.signal },
    );

    res.setHeader("Content-Type", "text/event-stream");

    for await (const chunk of stream) {
      if (controller.signal.aborted) break;
      const token = chunk.choices[0]?.delta?.content ?? "";
      res.write(`data: ${token}\n\n`);
    }

    res.end();
  } finally {
    clearTimeout(timeout);
  }
}
