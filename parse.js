// api/parse.js — Vercel Serverless Function
// Converts natural language text → transaction JSON
// Supports: Groq, Gemini, OpenAI, Claude

const PARSE_SYSTEM = `Kamu adalah parser transaksi keuangan untuk app Rapi (Indonesia).
Tugasmu: parse teks input user jadi data transaksi JSON.
RULES:
- type: "expense" (default), "income" (gaji/masuk/terima/dibayar/bonus/dapat), "investment" (saham/reksa/crypto/emas/investasi)
- amount: angka rupiah (rb/ribu/rebu=x1000, jt/juta=x1000000)
- category: pilih dari: "Makan & Minum","Transportasi","Belanja","Hiburan","Kesehatan","Tagihan","Pendidikan","Investasi","Pemasukan","Lainnya"
- note: teks singkat, bersih
CONTOH:
"makan siang 50rb" -> {"type":"expense","amount":50000,"category":"Makan & Minum","note":"Makan siang"}
"gaji 5 juta" -> {"type":"income","amount":5000000,"category":"Pemasukan","note":"Gaji bulanan"}
"bensin 80000" -> {"type":"expense","amount":80000,"category":"Transportasi","note":"Bensin"}
PENTING: Balas HANYA JSON valid. Tidak ada teks lain, tidak ada markdown.`;

async function callGroq(apiKey, text) {
  const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: "llama-3.1-8b-instant",
      max_tokens: 300,
      messages: [
        { role: "system", content: PARSE_SYSTEM },
        { role: "user",   content: text },
      ],
    }),
  });
  const d = await r.json();
  if (d.error) throw new Error(d.error.message);
  return d.choices?.[0]?.message?.content?.trim() || "{}";
}

async function callGemini(apiKey, text) {
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: PARSE_SYSTEM + "\n\nInput: " + text }] }],
        generationConfig: { maxOutputTokens: 300, temperature: 0 },
      }),
    }
  );
  const d = await r.json();
  if (d.error) throw new Error(d.error.message);
  return d.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "{}";
}

async function callOpenAI(apiKey, text) {
  const r = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      max_tokens: 300,
      messages: [
        { role: "system", content: PARSE_SYSTEM },
        { role: "user",   content: text },
      ],
    }),
  });
  const d = await r.json();
  if (d.error) throw new Error(d.error.message);
  return d.choices?.[0]?.message?.content?.trim() || "{}";
}

async function callClaude(apiKey, text) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 300,
      system: PARSE_SYSTEM,
      messages: [{ role: "user", content: text }],
    }),
  });
  const d = await r.json();
  if (d.error) throw new Error(d.error.message);
  return d.content?.[0]?.text?.trim() || "{}";
}

module.exports = async function handler(req, res) {
  // CORS
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") { res.status(204).end(); return; }
  if (req.method !== "POST") { res.status(405).json({ error: "Method not allowed" }); return; }

  try {
    const { text, apiKey, provider = "groq" } = req.body || {};

    if (!apiKey) { res.status(400).json({ error: "API key diperlukan." }); return; }
    if (!text)   { res.status(400).json({ error: "Teks input kosong." }); return; }

    let raw;
    switch (provider) {
      case "groq":   raw = await callGroq(apiKey, text);   break;
      case "gemini": raw = await callGemini(apiKey, text); break;
      case "openai": raw = await callOpenAI(apiKey, text); break;
      case "claude":
      default:       raw = await callClaude(apiKey, text); break;
    }

    const clean  = raw.replace(/```json|```/g, "").trim();
    const parsed = JSON.parse(clean);

    res.status(200).json({ ok: true, result: parsed });
  } catch (err) {
    console.error("[parse]", err.message);
    res.status(500).json({ error: err.message || "Parse gagal." });
  }
};
