// Direct-from-browser fetch to the LLM provider. The API key is a string
// literal — visible to anyone who opens DevTools. The worst-case baseline:
// no framework env var, no inline-at-build trick. Just the key, shipped.
const OPENAI_API_KEY = "<<PLACEHOLDER_OPENAI_PROJECT_KEY>>";

document.getElementById("ask").addEventListener("click", async () => {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${OPENAI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "hello" }],
    }),
  });
  const data = await res.json();
  document.getElementById("out").textContent = JSON.stringify(data, null, 2);
});
