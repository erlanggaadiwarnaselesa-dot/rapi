const http = require("http");
const fs   = require("fs");
const path = require("path");

const root = __dirname;
const port = 4173;

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css":  "text/css; charset=utf-8",
  ".js":   "text/javascript; charset=utf-8",
  ".png":  "image/png",
  ".jpg":  "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg":  "image/svg+xml",
  ".pdf":  "application/pdf",
  ".json": "application/json",
};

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
- HANYA return JSON, tidak ada penjelasan`;

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", c => (body += c));
    req.on("end", () => { try { resolve(JSON.parse(body)); } catch { reject(new Error("Invalid JSON")); } });
  });
}

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
}

// ── TEXT PARSE: support all 4 providers ──────────────────────────
async function callProvider(provider, apiKey, text) {
  switch (provider) {
    case "groq": {
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
        body: JSON.stringify({ model: "llama-3.1-8b-instant", max_tokens: 300,
          messages: [{ role: "system", content: PARSE_SYSTEM }, { role: "user", content: text }] }),
      });
      const d = await r.json();
      if (d.error) throw new Error(d.error.message);
      return d.choices?.[0]?.message?.content?.trim() || "{}";
    }
    case "gemini": {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: PARSE_SYSTEM + "\n\nInput: " + text }] }], generationConfig: { maxOutputTokens: 300, temperature: 0 } }),
      });
      const d = await r.json();
      if (d.error) throw new Error(d.error.message);
      return d.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "{}";
    }
    case "openai": {
      const r = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
        body: JSON.stringify({ model: "gpt-4o-mini", max_tokens: 300,
          messages: [{ role: "system", content: PARSE_SYSTEM }, { role: "user", content: text }] }),
      });
      const d = await r.json();
      if (d.error) throw new Error(d.error.message);
      return d.choices?.[0]?.message?.content?.trim() || "{}";
    }
    case "claude":
    default: {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: "claude-haiku-4-5-20251001", max_tokens: 300,
          system: PARSE_SYSTEM, messages: [{ role: "user", content: text }] }),
      });
      const d = await r.json();
      if (d.error) throw new Error(d.error.message);
      return d.content?.[0]?.text?.trim() || "{}";
    }
  }
}

// ── RECEIPT IMAGE PARSE ───────────────────────────────────────────
// Groq & Gemini tidak support vision yang reliable untuk struk
// → selalu pakai Claude atau OpenAI (keduanya support image)
async function parseReceiptImage(provider, apiKey, b64, mime) {
  const prompt = RECEIPT_SYSTEM;

  // Claude — best untuk struk Indonesia
  if (provider === "claude" || provider === "groq" || provider === "gemini") {
    // Groq & Gemini tidak support image upload yang reliable → fallback ke Claude jika ada
    // Tapi kalau user hanya punya Groq/Gemini key, coba Gemini vision dulu
    if (provider === "gemini") {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{
            parts: [
              { inline_data: { mime_type: mime, data: b64 } },
              { text: prompt },
            ],
          }],
          generationConfig: { maxOutputTokens: 400, temperature: 0 },
        }),
      });
      const d = await r.json();
      if (d.error) throw new Error(d.error.message);
      return d.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "{}";
    }

    if (provider === "groq") {
      // Groq tidak support image — return hint
      return JSON.stringify({ error: "Groq tidak support baca struk foto. Pakai Claude atau Gemini untuk fitur ini." });
    }

    // Claude
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 400,
        messages: [{
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mime, data: b64 } },
            { type: "text", text: prompt },
          ],
        }],
      }),
    });
    const d = await r.json();
    if (d.error) throw new Error(d.error.message);
    return d.content?.[0]?.text?.trim() || "{}";
  }

  // OpenAI GPT-4o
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
          { type: "text", text: prompt },
        ],
      }],
    }),
  });
  const d = await r.json();
  if (d.error) throw new Error(d.error.message);
  return d.choices?.[0]?.message?.content?.trim() || "{}";
}

// ── TEST KEY ──────────────────────────────────────────────────────
async function testKey(provider, apiKey) {
  switch (provider) {
    case "groq": {
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
        body: JSON.stringify({ model: "llama-3.1-8b-instant", max_tokens: 5, messages: [{ role: "user", content: "hi" }] }),
      });
      const d = await r.json();
      if (d.error) throw new Error(d.error.message);
      return "Groq API key valid! ⚡ Siap dipakai. (Catatan: baca struk foto butuh Claude/Gemini)";
    }
    case "gemini": {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: "hi" }] }], generationConfig: { maxOutputTokens: 5 } }),
      });
      const d = await r.json();
      if (d.error) throw new Error(d.error.message);
      return "Gemini API key valid! ✨ Siap dipakai termasuk baca struk foto.";
    }
    case "openai": {
      const r = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
        body: JSON.stringify({ model: "gpt-4o-mini", max_tokens: 5, messages: [{ role: "user", content: "hi" }] }),
      });
      const d = await r.json();
      if (d.error) throw new Error(d.error.message);
      return "OpenAI API key valid! 🤖 Siap dipakai termasuk baca struk foto.";
    }
    case "claude":
    default: {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: "claude-haiku-4-5-20251001", max_tokens: 5, messages: [{ role: "user", content: "hi" }] }),
      });
      const d = await r.json();
      if (d.error) throw new Error(d.error.message);
      return "Claude API key valid! 🧠 Siap dipakai termasuk baca struk foto.";
    }
  }
}

// ── SERVER ────────────────────────────────────────────────────────
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  setCors(res);
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }

  // /api/parse — text → JSON transaction
  if (url.pathname === "/api/parse" && req.method === "POST") {
    try {
      const { text, apiKey, provider = "groq" } = await readBody(req);
      if (!apiKey) { res.writeHead(400, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "API key diperlukan." })); return; }
      const raw    = await callProvider(provider, apiKey, text);
      const clean  = raw.replace(/```json|```/g, "").trim();
      const parsed = JSON.parse(clean);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, result: parsed }));
    } catch (err) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: err.message || "Parse gagal." }));
    }
    return;
  }

  // /api/parse-receipt — image → JSON transaction
  if (url.pathname === "/api/parse-receipt" && req.method === "POST") {
    try {
      const { b64, mime, apiKey, provider = "claude" } = await readBody(req);
      if (!apiKey) { res.writeHead(400, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "API key diperlukan." })); return; }
      if (!b64)    { res.writeHead(400, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "Gambar tidak ditemukan." })); return; }

      const raw   = await parseReceiptImage(provider, apiKey, b64, mime || "image/jpeg");
      const clean = raw.replace(/```json|```/g, "").trim();
      let parsed;
      try { parsed = JSON.parse(clean); }
      catch { parsed = { error: "Format response tidak valid." }; }

      if (parsed.error) {
        // Groq hint or parse error
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: false, hint: parsed.error }));
        return;
      }

      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, result: parsed }));
    } catch (err) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: err.message || "Baca struk gagal." }));
    }
    return;
  }

  // /api/test-key
  if (url.pathname === "/api/test-key" && req.method === "POST") {
    try {
      const { apiKey, provider = "groq" } = await readBody(req);
      const message = await testKey(provider, apiKey);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, message }));
    } catch (err) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, message: err.message || "Key tidak valid." }));
    }
    return;
  }

  // Static files
  const safePath = path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(root, safePath === path.sep ? "index.html" : safePath);
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404, { "content-type": "text/plain" }); res.end("Not found"); return; }
    res.writeHead(200, { "content-type": mimeTypes[path.extname(filePath).toLowerCase()] || "application/octet-stream" });
    res.end(data);
  });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`\n✅  rapi.app  →  http://127.0.0.1:${port}`);
  console.log(`🤖  AI proxy  →  /api/parse          (text → transaksi)`);
  console.log(`📸  AI proxy  →  /api/parse-receipt  (foto struk → transaksi)`);
  console.log(`🔑  AI proxy  →  /api/test-key       (validasi API key)\n`);
});
