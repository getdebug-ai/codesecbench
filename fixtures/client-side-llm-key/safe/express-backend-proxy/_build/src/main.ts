import { askClaude } from "./chat";

document.getElementById("ask")?.addEventListener("click", async () => {
  const reply = await askClaude("hello");
  const out = document.getElementById("out");
  if (out) out.textContent = reply;
});
