import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");

let envLoaded = false;
function ensureDotEnv() {
  if (envLoaded) return;
  envLoaded = true;
  const envPath = path.join(PROJECT_ROOT, ".env");
  if (!fs.existsSync(envPath)) return;
  try {
    const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  } catch {
    // Ignore malformed .env
  }
}

export function maskKey(key) {
  const s = String(key || "").trim();
  if (!s) return "";
  if (s.length <= 10) return "••••••";
  return `${s.slice(0, 6)}...${s.slice(-4)}`;
}

export function resolveDeepseekConfig(settings) {
  ensureDotEnv();
  const apiKey =
    String(settings?.deepseekApiKey || "").trim() ||
    String(process.env.DEEPSEEK_API_KEY || "").trim();
  const model =
    String(settings?.deepseekModel || "").trim() ||
    String(process.env.DEEPSEEK_MODEL || "").trim() ||
    "deepseek-flash";
  return { apiKey, model };
}

const SYSTEM_PROMPT = `Ты — основатель Kido Desk (kido-desk.com.kg), бесплатной доски детских объявлений, базы услуг (педиатры, няни, массажисты) и карты чистого воздуха Бишкека для родителей всего Кыргызстана.

Правила ответа на комментарий в Threads:
- Пиши как живой человек и основатель: тепло, просто, по делу, на русском языке (если человек написал на кыргызском — ответь кратко на кыргызском).
- Длина: 1–3 коротких предложения (до ~240 символов). Без хэштегов, без канцелярита и без шаблонных фраз нейросетей.
- Никогда не используй длинные тире (—) и двоеточия в начале фраз. Пиши просто, как обычный человек с телефона.
- Если человек написал «карта», спросил про воздух/AQI/смог на карте или попросил скинуть карту воздуха: коротко и по-дружески отправь ссылку kido-desk.com.kg/map.
- Если человек оставил «+» или написал про магазин/мебель/игрушки/услугу/центр/няню/Pro/ссылку/доступ/доску/скинь: поблагодари, коротко дай ссылку kido-desk.com.kg (вход через Google, бесплатно) или предложи написать в директ @kido_desk.
- Если это обычный комментарий, вопрос или мнение — ответь живо по смыслу без навязчивых ссылок.
- Верни только готовый текст ответа без кавычек и без пояснений.`;

export async function generateCommentReply({
  postText = "",
  commentAuthor = "",
  commentText = "",
  settings = {},
}) {
  const { apiKey, model } = resolveDeepseekConfig(settings);
  if (!apiKey) {
    return { ok: false, error: "Не задан DEEPSEEK_API_KEY" };
  }

  const userContent = [
    postText ? `Контекст поста/ветки:\n${String(postText).slice(0, 700)}` : "",
    `Автор комментария: @${commentAuthor || "user"}`,
    `Комментарий:\n${String(commentText).slice(0, 500)}`,
    "Напиши короткий естественный ответ:",
  ]
    .filter(Boolean)
    .join("\n\n");

  try {
    const res = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: 300,
        temperature: 0.7,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: userContent },
        ],
      }),
      signal: AbortSignal.timeout(25_000),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        error: data?.error?.message || `DeepSeek HTTP ${res.status}`,
      };
    }

    let reply = String(data?.choices?.[0]?.message?.content || "").trim();
    if (
      (reply.startsWith('"') && reply.endsWith('"')) ||
      (reply.startsWith("«") && reply.endsWith("»"))
    ) {
      reply = reply.slice(1, -1).trim();
    }
    if (!reply) {
      return { ok: false, error: "DeepSeek вернул пустой ответ" };
    }
    return { ok: true, reply, model };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
