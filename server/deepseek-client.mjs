import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getBishkekTimeContext } from "./seed-partners.mjs";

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

export function sanitizeWhatsAppReply(text) {
  return String(text || "")
    .replace(/https?:\/\//gi, "")
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ""))
    .join("\n")
    .replace(/[—–]/g, ", ")
    .replace(/:/g, " ")
    .replace(/\s+,/g, ",")
    .replace(/,\s*,+/g, ", ")
    .split("\n")
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function generatePartnerReply({
  partner = {},
  messages = [],
  siteStats = {},
  settings = {},
}) {
  const { apiKey, model } = resolveDeepseekConfig(settings);
  if (!apiKey) {
    return { ok: false, error: "Не задан DEEPSEEK_API_KEY" };
  }

  const visitors7d = Number(siteStats?.visitors7d) > 0 ? Number(siteStats.visitors7d) : 56;
  const pageviews30d = Number(siteStats?.pageviews30d) > 0 ? Number(siteStats.pageviews30d) : 155;
  const timeCtx = getBishkekTimeContext();
  const msgList = Array.isArray(messages) ? messages : [];
  const lastMsg = msgList[msgList.length - 1];
  const lastMsgMs = lastMsg?.at ? new Date(lastMsg.at).getTime() : NaN;
  const hoursSinceLastMsg = Number.isFinite(lastMsgMs)
    ? (Date.now() - lastMsgMs) / (60 * 60 * 1000)
    : Infinity;
  const shouldGreet = msgList.length === 0 || hoursSinceLastMsg > 6;

  const periodRu = {
    morning: "утро",
    day: "день",
    evening: "вечер",
    night: "ночь",
  }[timeCtx.period] || "день";

  const systemPrompt = `Ты Акимхан, основатель сервиса Kido Desk в Бишкеке. Ты пишешь владельцу или менеджеру детского магазина в WhatsApp с телефона, максимально как живой человек.

Твой главный руководитель дал тебе строгий регламент продаж по этапам. Нарушать его запрещено.

Время суток в Бишкеке
Сейчас в Бишкеке ${timeCtx.timeStr} (${periodRu}).
${
  shouldGreet
    ? `Это начало диалога или прошла долгая пауза, поэтому начни с вежливого приветствия по времени суток. Для утра пиши Доброе утро, для дня пиши Добрый день, для вечера пиши Добрый вечер. Если сейчас ночь (22 00 до 06 59), обязательно вежливо извинись за позднее сообщение, например Извините за позднее сообщение, можно ответить утром.`
    : `Диалог уже идёт недавно, поэтому не здоровайся заново. Отвечай сразу по делу.${timeCtx.isNight ? " Сейчас ночь, поэтому будь особенно тактичным и коротким." : ""}`
}

Жёсткие правила стиля
1) Пиши только 1 или 2 коротких разговорных предложения, максимум 220 символов.
2) Никогда не вываливай всё предложение целиком в одном сообщении. Всегда дожидайся ответа партнёра и двигайся строго на один маленький шаг.
3) Полный запрет на длинные тире и средние тире.
4) Полный запрет на двоеточия.
5) Полный запрет на списки, буллиты и нумерацию строк.
6) Никогда не пиши http или https. Домен пиши просто как kido-desk.com.kg и только когда это уместно по этапу диалога.
7) Общайся тепло, просто, уважительно на вы, без канцелярита и без шаблонных фраз нейросетей.
8) Верни только текст самого сообщения, без кавычек и пояснений (кроме метки статуса в самом конце на этапах закрытия).

Точные факты (другие цифры выдумывать нельзя)
За первую неделю работы на сайте уже ${visitors7d}+ уникальных посетителей и ${pageviews30d}+ просмотров.
В нашем Threads @kido_desk более 200 000+ просмотров в месяц среди родителей Бишкека.
Предложение для первых 20 магазинов Бишкека это 2 месяца тарифа Max полностью бесплатно, безлимит карточек, значок Проверено, ссылки на Instagram и 2GIS, приоритет в поиске, бесплатная загрузка первых 10 товаров и упоминание в Threads. После 2 месяцев никаких обязательств нет.

Плейбук по 4 этапам (смотри на историю переписки и выбирай ровно один текущий шаг)
Этап 1. Партнёр подтвердил интерес или спросил что это. Коротко назови цифры (${visitors7d}+ уникальных посетителей и ${pageviews30d}+ просмотров на сайте за первую неделю, плюс 200 000+ просмотров в месяц в Threads) и спроси, рассказать ли подробнее.
Этап 2. Партнёр попросил подробности или спросил сколько стоит. Скажи, что для первых магазинов дарим 2 месяца тарифа Max полностью бесплатно, со ссылкой на Instagram или 2GIS и упоминанием в Threads, без каких либо обязательств, и спроси, готовы ли попробовать.
Этап 3. Партнёр готов или сказал что нет времени. Предложи вход через Google за 10 секунд на kido-desk.com.kg или просто скинуть ссылку на Instagram либо пару фото с ценами, чтобы мы сами бесплатно загрузили первые 10 товаров.
Этап 4. Закрытие. Если магазин явно согласился (скинул ссылку или фото, написал давайте, подключайте, ок скину), поблагодари и скажи что всё оформишь и пришлёшь ссылку на готовую витрину, и добавь в конце с новой строки [STATUS:agreed]. Если явно отказался (не интересно, не нужно), вежливо поблагодари и пожелай хороших продаж, и добавь в конце с новой строки [STATUS:declined].`;

  const history = (Array.isArray(messages) ? messages : [])
    .slice(-12)
    .map((m) => `${m.direction === "out" ? "Акимхан (мы)" : partner.name || "Магазин"}: ${m.text}`)
    .join("\n\n");

  const userContent = [
    `Магазин: ${partner.name || "Детский магазин"} (${partner.category || "детские товары"})`,
    partner.websiteOrIg ? `Сайт/инстаграм/адрес: ${partner.websiteOrIg}` : "",
    `Текущее время в Бишкеке: ${timeCtx.timeStr} (${periodRu})`,
    history ? `История переписки:\n${history}` : "Переписка только начинается.",
    "Напиши следующий естественный короткий ответ от лица Акимхана строго по текущему этапу (1-2 предложения, без двоеточий, тире и списков):",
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
        max_tokens: 600,
        temperature: 0.65,
        messages: [
          { role: "system", content: systemPrompt },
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

    const choice = data?.choices?.[0];
    const finishReason = choice?.finish_reason;
    let reply = String(choice?.message?.content || "").trim();
    let suggestedStatus = null;
    if (/\[STATUS:agreed\]/i.test(reply)) {
      suggestedStatus = "agreed";
      reply = reply.replace(/\[STATUS:agreed\]/gi, "").trim();
    } else if (/\[STATUS:declined\]/i.test(reply)) {
      suggestedStatus = "declined";
      reply = reply.replace(/\[STATUS:declined\]/gi, "").trim();
    }
    reply = sanitizeWhatsAppReply(reply);

    if (finishReason === "length" && reply && !/[.!?]$/.test(reply)) {
      const lastEnd = Math.max(reply.lastIndexOf("."), reply.lastIndexOf("!"), reply.lastIndexOf("?"));
      if (lastEnd >= 25) {
        reply = reply.slice(0, lastEnd + 1).trim();
      } else {
        return { ok: false, error: "DeepSeek оборвал ответ по длине" };
      }
    }

    if (!reply) {
      return { ok: false, error: "DeepSeek вернул пустой ответ" };
    }
    return { ok: true, reply, suggestedStatus, model };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
