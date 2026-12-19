// AI chat proxy for pettycash.site — keeps the OpenRouter key server-side
// so it cannot be scraped from public JS (two embedded keys were banned).
const http = require("http");

const KEY = process.env.OPENROUTER_KEY || "";
const PORT = process.env.PORT || 3000;

const MODELS = [
  "google/gemma-4-31b-it:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "google/gemma-4-26b-a4b-it:free",
  "openrouter/free",
];

const ALLOWED_ORIGINS = new Set([
  "https://pettycash.site",
  "https://www.pettycash.site",
  "https://pettycash-pes4.onrender.com",
  "https://pettycash-marketing.web.app",
  "https://pettycash-marketing.firebaseapp.com",
  "https://pattycashsystem.web.app",
  "http://localhost",
  "http://127.0.0.1",
]);

const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const rec = hits.get(ip) || { n: 0, t: now };
  if (now - rec.t > 60e3) { rec.n = 0; rec.t = now; }
  rec.n += 1;
  hits.set(ip, rec);
  if (hits.size > 10000) hits.clear();
  return rec.n > 30; // 30 msgs/min per IP
}

function cors(res, origin) {
  res.setHeader("Access-Control-Allow-Origin",
    ALLOWED_ORIGINS.has(origin) ? origin : "https://pettycash.site");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS, GET");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

const server = http.createServer((req, res) => {
  const origin = req.headers.origin || "";
  cors(res, origin);

  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  if (req.method === "GET" && req.url === "/healthz") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end('{"ok":true}');
  }
  if (req.method !== "POST" || req.url !== "/chat") {
    res.writeHead(404, { "Content-Type": "application/json" });
    return res.end('{"error":"not found"}');
  }
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    res.writeHead(403, { "Content-Type": "application/json" });
    return res.end('{"error":"forbidden origin"}');
  }
  const ip = req.headers["x-forwarded-for"]?.split(",")[0].trim() || req.socket.remoteAddress;
  if (rateLimited(ip)) {
    res.writeHead(429, { "Content-Type": "application/json" });
    return res.end('{"error":"too many requests"}');
  }

  let raw = "";
  req.on("data", (c) => { raw += c; if (raw.length > 200e3) req.destroy(); });
  req.on("end", async () => {
    try {
      const body = JSON.parse(raw || "{}");
      const messages = body.messages;
      if (!Array.isArray(messages) || !messages.length || messages.length > 30) {
        res.writeHead(400, { "Content-Type": "application/json" });
        return res.end('{"error":"messages array required"}');
      }
      for (const m of messages) {
        if (!m || typeof m.content !== "string" || m.content.length > 20000 ||
            !["system", "user", "assistant"].includes(m.role)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          return res.end('{"error":"invalid message"}');
        }
      }
      const maxTokens = Math.min(Math.max(parseInt(body.max_tokens, 10) || 600, 1), 4000);
      const temperature = typeof body.temperature === "number"
        ? Math.min(Math.max(body.temperature, 0), 1) : 0.7;

      let last = null;
      for (const model of MODELS) {
        try {
          const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": "Bearer " + KEY,
              "HTTP-Referer": "https://pettycash.site",
              "X-Title": "PettyCash.site AI Assistant",
            },
            body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens }),
          });
          const data = await r.json();
          if (r.ok && data.choices && data.choices[0] && data.choices[0].message) {
            res.writeHead(200, { "Content-Type": "application/json" });
            return res.end(JSON.stringify(data));
          }
          last = data;
        } catch (e) { last = String(e); }
      }
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "all models failed", detail: last }));
    } catch (e) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end('{"error":"bad request"}');
    }
  });
});

server.listen(PORT, () => console.log("chat proxy listening on " + PORT));
