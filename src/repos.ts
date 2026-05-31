import type { RepoSpec } from "./types.js";

// Known-positive baseline. ~150 planted secrets across major providers;
// every tool with reasonable recall should find most of them.
const baseline: RepoSpec[] = [
  {
    name: "Plazmaz/leaky-repo",
    cloneUrl: "https://github.com/Plazmaz/leaky-repo.git",
    category: "leaky-repo-baseline",
  },
];

// Popular reference projects — well-maintained, expected clean.
// Useful as a precision (FP-rate) check: a high finding count here
// signals the tool is too aggressive.
const popularReferences: RepoSpec[] = [
  {
    name: "vercel/ai-chatbot",
    cloneUrl: "https://github.com/vercel/ai-chatbot.git",
    category: "popular-reference",
  },
  {
    name: "langchain-ai/chat-langchain",
    cloneUrl: "https://github.com/langchain-ai/chat-langchain.git",
    category: "popular-reference",
  },
  {
    name: "modelcontextprotocol/servers",
    cloneUrl: "https://github.com/modelcontextprotocol/servers.git",
    category: "popular-reference",
  },
];

// Less-curated AI starter templates pulled from the 2026-05-31 sweep.
// Mid-popularity (10-500 stars), recent activity, individual or small
// org maintainers. These are the "real-world" sample.
const aiStarters: RepoSpec[] = [
  "amjadraza/langchain-streamlit-docker-template",
  "joshuasundance-swca/langchain-research-assistant-docker",
  "rahulsamant37/langchain-langgraph-starter",
  "oisee/zllm",
  "NJUxlj/Travel-Agent-based-on-Qwen2-RLHF",
  "ssgrummons/rag-with-milvus-langchain-streamlit",
  "CronusL-1141/AI-company",
  "Sinapsis-AI/sinapsis-langchain",
  "rryyqn/ai-chatbot",
  "D-artisan/ai-chatbot",
  "arvindsis11/Ai-Healthcare-Chatbot",
  "Ramakm/AI-Chatbot",
  "stackitcloud/rag-template",
  "The-Swarm-Corporation/Multi-Agent-RAG-Template",
  "xyspg/RAG-template",
  "mia-platform/ai-rag-template",
  "alexeykrol/claude-code-starter",
  "hamzafarooq/claude-code-starter",
  "davidhershey/ClaudePlaysPokemonStarter",
  "ArtemXTech/claude-code-obsidian-starter",
].map((name) => ({
  name,
  cloneUrl: `https://github.com/${name}.git`,
  category: "ai-starter" as const,
}));

export const REPOS: RepoSpec[] = [...baseline, ...popularReferences, ...aiStarters];
