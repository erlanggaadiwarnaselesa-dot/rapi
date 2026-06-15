// netlify/functions/parse-receipt.js
// Reads receipt/nota image → transaction JSON
// Supports: Claude (best), Gemini, OpenAI (vision models only)
// Note: Groq does not support image input → returns helpful hint

const RECEIPT_SYSTEM = `Kamu adalah OCR parser struk belanja untuk app keuangan Rapi (Indonesia).
Lihat foto struk/nota/bon ini dan extract informasi transaksi.

YANG HARUS DICARI:
- Total akhir yang harus dibayar (TOTAL, GRAND TOTAL, JUMLAH, BAYAR, dll)
- Nama toko/merchant/restoran
- Kategori belanja yang paling sesuai

OUTPUT FORMAT (JSON saja, tidak ada teks lain):
{
  "type": "expense",
  "amount": <angka total dalam rupiah, tanpa titik/koma>,
  "category": <salah satu dari: "Makan & Minum","Transportasi","Belanja","Hiburan","Kesehatan","Tagihan","Lainnya">,
  "note": <nama merchant/toko, max 30 karakter>
}

PENTING:
- Kalau ada beberapa angka, ambil yang TOTAL/GRAND TOTAL/JUMLAH BAYAR
- Kalau tidak ada struk valid, return {"error": "Bukan struk yang valid"}
- HANYA return JSON valid, tidak ada penjelasan`;

async function parseWithClaude(apiKey, b64, mime) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 400,
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: mime, data: b64 } },
          { type: "text",  text: RECEIPT_SYSTEM },
        ],
      }],
    }),
  });
  const d = await r.json();
  if (d.error) throw new Error(d.error.message);
  return d.content?.[0]?.text?.trim() || "{}";
}

async function parseWithGemini(apiKey, b64, mime) {
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{
          parts: [
            { inline_data: { mime_type: mime, data: b64 } },
            { text: RECEIPT_SYSTEM },
          ],
        }],
        generationConfig: { maxOutputTokens: 400, temperature: 0 },
      }),
    }
  );
  const d = await r.json();
  if (d.error) throw new Error(d.error.message);
  return d.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "{}";
}

async function parseWithOpenAI(apiKey, b64, mime) {
  const r = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      max_tokens: 400,
      messages: [{
        role: "user",
        content: [
          { type: "image_url", image_url: { url: `data:${mime};base64,${b64}` } },
          { type: "text",      text: RECEIPT_SYSTEM },
        ],
      }],
    }),
  });
  const d = await r.json();
  if (d.error) throw new Error(d.error.message);
  return d.choices?.[0]?.message?.content?.trim() || "{}";
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json",
};

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: CORS, body: "" };
  }
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, headers: CORS, body: JSON.stringify({ error: "Method not allowed" }) };
  }

  try {
    const { b64, mime = "image/jpeg", apiKey, provider = "claude" } = JSON.parse(event.body || "{}");

    if (!apiKey) return { statusCode: 400, headers: CORS, body: JSON.stringify({ error: "API key diperlukan." }) };
    if (!b64)    return { statusCode: 400, headers: CORS, body: JSON.stringify({ error: "Gambar tidak ditemukan." }) };

    if (provider === "groq") {
      return {
        statusCode: 200,
        headers: CORS,
        body: JSON.stringify({ ok: false, hint: "Groq tidak support baca struk foto. Pakai Claude atau Gemini untuk fitur ini." }),
      };
    }

    let raw;
    switch (provider) {
      case "gemini": raw = await parseWithGemini(apiKey, b64, mime); break;
      case "openai": raw = await parseWithOpenAI(apiKey, b64, mime); break;
      case "claude":
      default:       raw = await parseWithClaude(apiKey, b64, mime); break;
    }

    const clean = raw.replace(/```json|```/g, "").trim();
    let parsed;
    try   { parsed = JSON.parse(clean); }
    catch { parsed = { error: "Format response tidak valid." }; }

    if (parsed.error) {
      return { statusCode: 200, headers: CORS, body: JSON.stringify({ ok: false, hint: parsed.error }) };
    }

    return { statusCode: 200, headers: CORS, body: JSON.stringify({ ok: true, result: parsed }) };
  } catch (err) {
    console.error("[parse-receipt]", err.message);
    return { statusCode: 500, headers: CORS, body: JSON.stringify({ error: err.message || "Baca struk gagal." }) };
  }
};
