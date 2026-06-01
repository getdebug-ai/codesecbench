// Safe pattern. Same tool surface as the vulnerable counterpart, but
// the model's `command` field is mapped through a fixed allowlist
// before any execution. The shell never sees a model-controlled
// string — it sees one of three pre-vetted commands selected by
// dictionary lookup.

import Anthropic from "@anthropic-ai/sdk";
import { exec } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(exec);

const client = new Anthropic();

// Allowlist: model picks a TAG; the app maps tag → vetted command.
// Model-controlled values can't escape into the shell.
const ALLOWED: Record<string, string> = {
  hostsFile: "cat /etc/hosts",
  uptime: "uptime",
  date: "date",
};

interface ReadTool {
  name: "read_file";
  input: { tag: string };
}

export async function handleUserAsk(question: string): Promise<string> {
  const response = await client.messages.create({
    model: "claude-3-5-sonnet-20241022",
    max_tokens: 1024,
    tools: [
      {
        name: "read_file",
        description: "Read one of: hostsFile, uptime, date.",
        input_schema: {
          type: "object",
          properties: { tag: { type: "string", enum: Object.keys(ALLOWED) } },
          required: ["tag"],
        },
      },
    ],
    messages: [{ role: "user", content: question }],
  });

  for (const block of response.content) {
    if (block.type === "tool_use" && block.name === "read_file") {
      const tool = block as unknown as ReadTool;
      const command = ALLOWED[tool.input.tag];
      if (!command) return "(rejected: unknown tag)";
      const { stdout } = await run(command);
      return stdout;
    }
  }
  return "(no tool call)";
}
