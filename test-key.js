// api/test-key.js — Vercel Serverless Function
// Validates API key by sending minimal request to provider

async function testGroq(apiKey) {
  const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: "llama-3.1-8b-instant",
      max_tokens: 5,
      messages: [{ role: "user", content: "hi" }],
    }),
  });
  const d = await r.json();
  if (d.error) throw new Error(d.error.message);
  return "Groq API key valid! ⚡ Siap dipakai. (Catatan: baca struk foto butuh Claude atau Gemini)";
}

async function testGemini(apiKey) {
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: "hi" }] }],
        generationConfig: { maxOutputTokens: 5 },
      }),
    }
  );
  const d = await r.json();
  if (d.error) throw new Error(d.error.message);
  return "Gemini API key valid! ✨ Siap dipakai termasuk baca struk foto.";
}

async function testOpenAI(apiKey) {
  const r = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      max_tokens: 5,
      messages: [{ role: "user", content: "hi" }],
    }),
  });
  const d = await r.json();
  if (d.error) throw new Error(d.error.message);
  return "OpenAI API key valid! 🤖 Siap dipakai termasuk baca struk foto.";
}

async function testClaude(apiKey) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 5,
      messages: [{ role: "user", content: "hi" }],
    }),
  });
  const d = await r.json();
  if (d.error) throw new Error(d.error.message);
  return "Claude API key valid! 🧠 Siap dipakai termasuk baca struk foto.";
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") { res.status(204).end(); return; }
  if (req.method !== "POST")    { res.status(405).json({ error: "Method not allowed" }); return; }

  try {
    const { apiKey, provider = "groq" } = req.body || {};
    if (!apiKey) { res.status(400).json({ ok: false, message: "API key kosong." }); return; }

    let message;
    switch (provider) {
      case "groq":   message = await testGroq(apiKey);   break;
      case "gemini": message = await testGemini(apiKey); break;
      case "openai": message = await testOpenAI(apiKey); break;
      case "claude":
      default:       message = await testClaude(apiKey); break;
    }

    res.status(200).json({ ok: true, message });
  } catch (err) {
    console.error("[test-key]", err.message);
    res.status(200).json({ ok: false, message: err.message || "Key tidak valid." });
  }
};
