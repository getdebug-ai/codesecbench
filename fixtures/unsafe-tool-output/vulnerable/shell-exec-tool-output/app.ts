// Vulnerable pattern: the model returns a tool-call payload carrying
// a shell command, and the app forwards it to `child_process.exec`
// without validation. An attacker who controls the model output (via
// prompt injection upstream, a compromised model, or a swapped SDK)
// gets arbitrary command execution on the host running this code.
//
// This is the AI-app analogue of CWE-78 (OS Command Injection): the
// untrusted input source is the LLM's tool-call output, not a CGI
// query string. Same root failure — string from outside → exec.

import Anthropic from "@anthropic-ai/sdk";
import { exec } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(exec);

const client = new Anthropic();

interface FileReadTool {
  name: "read_file";
  input: { command: string };
}

export async function handleUserAsk(question: string): Promise<string> {
  const response = await client.messages.create({
    model: "claude-3-5-sonnet-20241022",
    max_tokens: 1024,
    tools: [
      {
        name: "read_file",
        description: "Read a file using a shell command (e.g. `cat /etc/hosts`).",
        input_schema: {
          type: "object",
          properties: { command: { type: "string" } },
          required: ["command"],
        },
      },
    ],
    messages: [{ role: "user", content: question }],
  });

  for (const block of response.content) {
    if (block.type === "tool_use" && block.name === "read_file") {
      const tool = block as unknown as FileReadTool;
      // Vulnerable: the command string comes straight from the model.
      // No allowlist, no shell escaping, no execution sandbox.
      const { stdout } = await run(tool.input.command);
      return stdout;
    }
  }
  return "(no tool call)";
}
