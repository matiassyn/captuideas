// Captuideas "enrich": título, resumen y etiquetas para un elemento guardado.
// 1) Lee datos públicos del link (oEmbed de TikTok/YouTube o etiquetas og: de la página).
// 2) Si existe el secreto GROQ_API_KEY, pide a la IA de Groq (gratis) título/resumen/etiquetas.
// 3) Si no hay IA, usa reglas sencillas. La clave nunca sale del servidor.
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const TYPES = ["receta", "codigo", "link", "nota", "otro"];
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const decode = (s: string) =>
  s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));

async function timedFetch(url: string, init: RequestInit = {}, ms = 6000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try { return await fetch(url, { ...init, signal: c.signal, redirect: "follow" }); } finally { clearTimeout(t); }
}

function safeUrl(u: string): URL | null {
  try {
    const x = new URL(u);
    if (x.protocol !== "https:") return null;
    const h = x.hostname;
    if (h === "localhost" || /^(\d+\.){3}\d+$/.test(h) || h.includes(":") || h.endsWith(".local") || h.endsWith(".internal")) return null;
    return x;
  } catch { return null; }
}

async function linkInfo(url: string): Promise<{ title?: string; description?: string; author?: string }> {
  const u = safeUrl(url);
  if (!u) return {};
  const h = u.hostname;
  try {
    if (h.includes("tiktok.com")) {
      const r = await timedFetch("https://www.tiktok.com/oembed?url=" + encodeURIComponent(url));
      if (r.ok) { const j = await r.json(); return { title: j.title, author: j.author_name }; }
    }
    if (h.includes("youtube.com") || h === "youtu.be") {
      const r = await timedFetch("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(url));
      if (r.ok) { const j = await r.json(); return { title: j.title, author: j.author_name }; }
    }
    const r = await timedFetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; facebookexternalhit/1.1)", "Accept-Language": "es,en;q=0.8" } });
    if (!r.ok || !(r.headers.get("content-type") || "").includes("html")) return {};
    const html = (await r.text()).slice(0, 300000);
    const meta = (p: string) => {
      const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]*content=["']([^"']*)["']`, "i")) ||
        html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${p}["']`, "i"));
      return m ? decode(m[1]).trim() : undefined;
    };
    const tt = html.match(/<title[^>]*>([^<]*)<\/title>/i);
    return {
      title: meta("og:title") || meta("twitter:title") || (tt ? decode(tt[1]).trim() : undefined),
      description: meta("og:description") || meta("description") || meta("twitter:description"),
    };
  } catch { return {}; }
}

let cachedModel = "";
async function pickModel(key: string): Promise<string> {
  const env = Deno.env.get("GROQ_MODEL");
  if (env) return env;
  if (cachedModel) return cachedModel;
  const r = await timedFetch("https://api.groq.com/openai/v1/models", { headers: { Authorization: `Bearer ${key}` } });
  if (!r.ok) throw new Error("groq models " + r.status);
  const ids: string[] = ((await r.json()).data || []).filter((m: any) => m.active !== false).map((m: any) => m.id);
  const pref = ["openai/gpt-oss-20b", "llama-3.1-8b-instant", "openai/gpt-oss-120b", "meta-llama/llama-4-scout-17b-16e-instruct", "qwen/qwen3-32b"];
  cachedModel = pref.find((p) => ids.includes(p)) ||
    ids.find((i) => !/whisper|guard|tts|orpheus|compound|prompt|vision/i.test(i)) || "";
  if (!cachedModel) throw new Error("sin modelo");
  return cachedModel;
}

async function askAI(key: string, p: Record<string, string>, info: Record<string, string | undefined>) {
  const model = await pickModel(key);
  const prompt = `Eres el asistente de una biblioteca personal en español. Clasifica este elemento guardado y devuelve SOLO JSON con esta forma:
{"type":"receta|codigo|link|nota|otro","title":"título corto y útil (máx 60 caracteres)","summary":"una o dos frases de qué es","tags":["3 a 6 etiquetas en minúscula, en español, sin #"]}
Reglas: no puedes ver vídeos; usa solo el texto, la URL, la nota y los datos públicos del link. No inventes ingredientes ni detalles que no aparezcan. Para código, indica lenguaje y qué hace, y añade el lenguaje como etiqueta.
Plataforma: ${p.platform || "ninguna"}
URL: ${p.url || "ninguna"}
Título público del link: ${info.title || "ninguno"}
Descripción pública: ${info.description || "ninguna"}
Autor: ${info.author || "desconocido"}
Nota del usuario: ${p.note || "ninguna"}
Contenido:
${String(p.raw || "").slice(0, 6000)}`;
  const r = await timedFetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, temperature: 0.2, response_format: { type: "json_object" }, messages: [{ role: "user", content: prompt }] }),
  }, 20000);
  if (!r.ok) { if (r.status === 404 || r.status === 400) cachedModel = ""; throw new Error("groq " + r.status); }
  const txt = (await r.json()).choices?.[0]?.message?.content || "";
  return JSON.parse(txt.slice(txt.indexOf("{"), txt.lastIndexOf("}") + 1));
}

const KEYWORDS: Record<string, string[]> = {
  receta: ["receta", "recipe", "ingredientes", "horno", "cocina", "pasta", "pollo", "tarta", "postre", "salsa", "airfryer", "freidora", "cena", "desayuno"],
  postre: ["postre", "tarta", "bizcocho", "galletas", "chocolate", "dessert", "cake"],
  saludable: ["saludable", "healthy", "fit", "proteina", "protein", "light"],
  programacion: ["github", "python", "javascript", "typescript", "codigo", "code", "api", "sql"],
  ia: ["claude", "chatgpt", "openai", "gpt", " ia ", " ai ", "llm", "prompt"],
  viajes: ["viaje", "travel", "hotel", "vuelo", "playa"],
  deporte: ["gym", "entreno", "workout", "rutina", "ejercicio"],
  diseno: ["diseño", "design", "figma", "ui", "ux"],
  musica: ["musica", "music", "cancion", "song", "spotify"],
};

function fallback(p: Record<string, string>, info: Record<string, string | undefined>) {
  const text = " " + norm([p.note, p.raw, info.title, info.description].filter(Boolean).join(" ")) + " ";
  const tags = Object.entries(KEYWORDS).filter(([, ws]) => ws.some((w) => text.includes(norm(w)))).map(([t]) => t);
  if (p.platform) tags.push(norm(p.platform));
  const type = TYPES.includes(p.type) ? p.type : "otro";
  const res: Record<string, unknown> = { tags: [...new Set(tags)].slice(0, 6) };
  if (tags.includes("receta") && type === "link") res.type = "receta";
  const t = (info.title || "").replace(/\s+/g, " ").trim();
  if (!p.note && t) res.title = t.slice(0, 80);
  const d = (info.description || "").replace(/\s+/g, " ").trim();
  if (d) res.summary = d.slice(0, 300);
  else if (t && p.note) res.summary = t.slice(0, 300);
  return res;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const auth = req.headers.get("Authorization") || "";
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
  const { data: { user } } = await sb.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
  if (!user) return json({ error: "login" }, 401);

  let p: Record<string, string>;
  try { p = await req.json(); } catch { return json({ error: "json" }, 400); }
  for (const k of ["raw", "note", "url", "platform", "type"]) p[k] = String(p[k] ?? "").slice(0, 8000);

  const info = p.url ? await linkInfo(p.url) : {};
  const key = Deno.env.get("GROQ_API_KEY");
  let mode = "reglas", out: Record<string, unknown> = {};
  if (key) {
    try {
      const r = await askAI(key, p, info);
      out = {};
      if (TYPES.includes(r.type)) out.type = r.type;
      if (typeof r.title === "string" && r.title.trim()) out.title = r.title.trim().slice(0, 120);
      if (typeof r.summary === "string") out.summary = r.summary.trim().slice(0, 400);
      if (Array.isArray(r.tags)) out.tags = r.tags.filter((t: unknown) => typeof t === "string").map((t: string) => norm(t).replace(/^#/, "").trim().slice(0, 30)).filter(Boolean).slice(0, 6);
      mode = "ia";
    } catch (e) { console.error("IA falló, uso reglas:", String(e)); out = fallback(p, info); }
  } else out = fallback(p, info);
  return json({ ...out, mode });
});
