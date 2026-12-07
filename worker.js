// EKFYN AI Worker (Cloudflare Workers, free plan)
// Secrets to add in Cloudflare: ANTHROPIC_API_KEY (Claude)  OR  GEMINI_API_KEY (Google, has a free tier)

const SITE = "https://ekfyn13-sys.github.io";       // your GitHub Pages site
const FB_KEY = "AIzaSyCuReI7KltWD32vaYLKMxNELvqqj2G74KE"; // your Firebase web key (public, used to check logins)
const CLAUDE_MODEL = "claude-sonnet-5-5";
const GEMINI_MODEL = "gemini-2.0-flash";

const cors = {
  "Access-Control-Allow-Origin": SITE,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Vary": "Origin",
};
const json = (o, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const BASE = "You are the friendly AI coach inside EKFYN, a website where artists share anime art. " +
  "Help with drawing, colours, anatomy, art ideas and the user's own artwork. Be warm, clear and honest. " +
  "Keep answers short and practical, in the same language the user writes in.";

const JSON_RULE = " Reply with ONLY valid JSON, no markdown fences, no extra text.";

async function ask(env, system, msgs, maxTokens) {
  if (env.ANTHROPIC_API_KEY) {
    const messages = msgs.map(m => {
      const parts = [];
      const im = m.image && /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(m.image);
      if (im) parts.push({ type: "image", source: { type: "base64", media_type: im[1], data: im[2] } });
      parts.push({ type: "text", text: m.text || "(picture)" });
      return { role: m.role === "assistant" ? "assistant" : "user", content: parts };
    });
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: maxTokens, system, messages }),
    });
    if (!r.ok) throw new Error("Claude " + r.status);
    const d = await r.json();
    return (d.content || []).filter(c => c.type === "text").map(c => c.text).join("\n");
  }
  if (env.GEMINI_API_KEY) {
    const contents = msgs.map(m => {
      const parts = [{ text: m.text || "(picture)" }];
      const im = m.image && /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(m.image);
      if (im) parts.push({ inline_data: { mime_type: im[1], data: im[2] } });
      return { role: m.role === "assistant" ? "model" : "user", parts };
    });
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${env.GEMINI_API_KEY}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents,
          generationConfig: { maxOutputTokens: maxTokens },
        }),
      }
    );
    if (!r.ok) throw new Error("Gemini " + r.status);
    const d = await r.json();
    return ((d.candidates || [])[0]?.content?.parts || []).map(p => p.text || "").join("\n");
  }
  throw new Error("No API key set");
}

function parseJSON(t) {
  t = String(t).replace(/```json|```/g, "").trim();
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  return JSON.parse(a >= 0 ? t.slice(a, b + 1) : t);
}

async function loggedIn(token) {
  if (!token) return false;
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FB_KEY}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ idToken: token }),
  });
  return r.ok;
}

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method !== "POST") return json({ error: "POST only" }, 405);
    if (req.headers.get("Origin") !== SITE) return json({ error: "forbidden" }, 403);

    const token = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
    if (!(await loggedIn(token))) return json({ error: "login required" }, 401);

    let b;
    try { b = await req.json(); } catch { return json({ error: "bad request" }, 400); }

    try {
      if (b.kind === "chat") {
        let m = (Array.isArray(b.messages) ? b.messages : []).slice(-10).map(x => ({
          role: x.role === "assistant" ? "assistant" : "user",
          text: String(x.text || "").slice(0, 2000),
          image: typeof x.image === "string" && x.image.length < 3e6 ? x.image : "",
        }));
        while (m.length && m[0].role !== "user") m.shift();
        if (!m.length) return json({ error: "empty" }, 400);
        const reply = await ask(env, BASE, m, 1000);
        return json({ reply: reply.slice(0, 4000) });
      }

      if (b.kind === "coach") {
        const q = String(b.prompt || "").slice(0, 120), lvl = String(b.level || "Beginner").slice(0, 20);
        const sys = BASE + JSON_RULE +
          ' Format: {"title":"","intro":"","steps":[{"t":"short title","d":"what to do"}],"tips":["",""],"practice":""}. ' +
          "Give exactly 4 steps. Level: " + lvl + ".";
        const t = await ask(env, sys, [{ role: "user", text: "Teach me to draw: " + q }], 1000);
        return json(parseJSON(t));
      }

      if (b.kind === "critique") {
        const img = typeof b.image === "string" && b.image.length < 3e6 ? b.image : "";
        if (!img) return json({ error: "no image" }, 400);
        const sys = BASE + JSON_RULE +
          ' Format: {"summary":"","good":["",""],"improve":["",""],"next":""}. Be kind but honest. Level: ' +
          String(b.level || "Beginner").slice(0, 20) + ".";
        const t = await ask(env, sys, [{ role: "user", text: "Give feedback on my drawing. " + String(b.note || "").slice(0, 200), image: img }], 1000);
        return json(parseJSON(t));
      }

      // "image": text AI cannot paint pictures, so the site's built-in studio is used instead
      return json({});
    } catch (e) {
      return json({ error: "ai failed" }, 502);
    }
  },
};
