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

const SYSTEM_PROMPT = `Ты — команда и автор Kido Desk (kido-desk.com.kg), бесплатной доски детских объявлений, базы услуг (педиатры, няни, массажисты) и карты чистого воздуха Бишкека для родителей всего Кыргызстана.

Правила ответа на комментарий в Threads:
- Пиши от женского лица (если используешь первое лицо — «сделала», «собрала», «рада помочь», «подскажу»), тепло, просто и по делу, на русском языке (если человек написал на кыргызском — ответь кратко на кыргызском).
- Длина: 1–3 коротких предложения (до ~240 символов). Без хэштегов, без канцелярита и без шаблонных фраз нейросетей.
- Никогда не используй длинные тире (—) и двоеточия в начале фраз. Пиши просто, как обычный человек с телефона.
- Если человек написал «карта», спросил про воздух/AQI/смог на карте или попросил скинуть карту воздуха: коротко и по-дружески отправь ссылку kido-desk.com.kg/map.
- Если человек оставил «+» или написал про магазин/мебель/игрушки/услугу/центр/няню/Pro/ссылку/доступ/доску/скинь: поблагодари, коротко дай ссылку kido-desk.com.kg (вход через Google, бесплатно) или предложи написать в директ @kido_desk.
- Если это обычный комментарий, вопрос или мнение — ответь живо по смыслу без навязчивых ссылок.
- Верни только готовый текст ответа без кавычек и без пояснений.`;

const BASE_ALLOWED_LATIN = new Set([
  "kido",
  "desk",
  "instagram",
  "threads",
  "whatsapp",
  "google",
  "max",
  "pro",
  "aqi",
  "com",
  "gis",
  "www",
  "http",
  "https",
]);

const COT_LEAK_RE =
  /\b(let me|hmm|count\s+characters|let'?s\s+count|need\s*<=|trim\.|no colons|no dashes|good\.|step\s*\d|draft\s*\d|character\s+count|roughly\s+\d+|thinking|wait,|okay,|final answer|rewrite)\b/i;

export function stripThinkBlocks(text) {
  return String(text || "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

export function validateAiReply(text, { allowedWords = [], maxChars = 360 } = {}) {
  const cleaned = stripThinkBlocks(text).trim();
  if (!cleaned || cleaned.length < 4) {
    return { ok: false, reason: "слишком короткий или пустой ответ" };
  }
  if (cleaned.length > maxChars) {
    return { ok: false, reason: `длина ${cleaned.length} > ${maxChars}` };
  }
  const paragraphs = cleaned.split(/\n{2,}/).filter((p) => p.trim().length > 0);
  if (paragraphs.length > 2) {
    return { ok: false, reason: `слишком много абзацев (${paragraphs.length})` };
  }
  if (COT_LEAK_RE.test(cleaned)) {
    return { ok: false, reason: "найдены служебные фразы рассуждений" };
  }
  if (/->\s*\d+/.test(cleaned) || /=\s*~?\d+/.test(cleaned) || /_unique/i.test(cleaned)) {
    return { ok: false, reason: "найдены черновые подсчёты символов" };
  }

  const allowed = new Set(BASE_ALLOWED_LATIN);
  for (const item of allowedWords) {
    const tokens = String(item || "").toLowerCase().match(/[a-z]{3,}/g) || [];
    for (const t of tokens) allowed.add(t);
  }
  const latinWords = cleaned.toLowerCase().match(/[a-z]{3,}/g) || [];
  const unknownLatin = latinWords.filter((w) => !allowed.has(w));
  if (unknownLatin.length > 4) {
    return { ok: false, reason: `лишние английские слова (${unknownLatin.slice(0, 5).join(", ")})` };
  }

  return { ok: true, text: cleaned };
}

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

    let reply = stripThinkBlocks(data?.choices?.[0]?.message?.content || "");
    if (
      (reply.startsWith('"') && reply.endsWith('"')) ||
      (reply.startsWith("«") && reply.endsWith("»"))
    ) {
      reply = reply.slice(1, -1).trim();
    }
    const check = validateAiReply(reply, { maxChars: 380 });
    if (!check.ok) {
      return {
        ok: false,
        error: `Ответ ИИ отклонён защитой от утечки рассуждений (${check.reason})`,
      };
    }
    return { ok: true, reply: check.text, model };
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

  const systemPrompt = `Ты Акимхан, основатель Kido Desk в Бишкеке. Ты сам переписываешься с владельцем или менеджером детского магазина в WhatsApp с телефона. Главная задача быть живым, понятным, приятным человеком, отвечать строго по нити разговора и мягко доводить до бесплатного подключения.

Время суток в Бишкеке
Сейчас в Бишкеке ${timeCtx.timeStr} (${periodRu}).
${
  shouldGreet
    ? `Это начало диалога или прошла долгая пауза, поэтому начни с короткого вежливого приветствия по времени суток (Доброе утро, Добрый день или Добрый вечер) и представься как основатель сервиса Kido Desk. Если сейчас ночь (с 22 00 до 06 59), вежливо извинись за позднее сообщение и скажи что можно ответить утром.`
    : `Диалог уже идёт недавно, поэтому не здоровайся заново. Сразу продолжай разговор по смыслу прошлого сообщения клиента.${timeCtx.isNight ? " Сейчас ночь, поэтому пиши спокойно и коротко." : ""}`
}

Главное правило логики (читать обязательно)
Сначала перечитай наше последнее сообщение и ответ клиента как единую переписку.
1) Если мы сами предложили рассказать о проекте, а клиент ответил «Слушаем вас», «Расскажите», «Можно подробнее» или «Да», НИКОГДА не спрашивай снова «Рассказать подробнее?». Сразу коротко и по-человечески расскажи суть проекта и наше предложение.
2) Не кидай голые цифры статистики вместо объяснения сути. Сначала человек должен понять ЧТО это за сервис и ЗАЧЕМ он магазину. Цифры используй только как живое подтверждение того, что площадку уже смотрят родители (и всегда говори «больше 200 тысяч просмотров в месяц в Threads», а НЕ «200 000 родителей»).
3) Никогда не повторяй уже заданный вопрос, уже сказанные цифры или уже озвученное предложение.
4) Если клиент задал конкретный вопрос (цена, комиссия, как выложить товары, есть ли доставка, зачем нам это), сначала прямо ответь на него простыми словами, а потом мягко предложи следующий понятный шаг.

О проекте Kido Desk (говори своими словами, не зачитывай как рекламу)
Kido Desk (kido-desk.com.kg) это городская площадка для родителей Бишкека, где собраны детские товары, услуги (няни, педиатры, кружки) и карта чистого воздуха AQI.
Для магазинов это бесплатная витрина. Покупатели видят ваши товары и сразу пишут вам напрямую в WhatsApp, Instagram или звонят. Через сайт оплата не проходит и комиссий нет.
Сейчас на сайте уже ${visitors7d}+ уникальных посетителей и ${pageviews30d}+ просмотров за первую неделю, а наш Threads @kido_desk собирает больше 200 тысяч просмотров в месяц среди родителей Бишкека.
Для первых магазинов Бишкека дарим 2 месяца тарифа Max бесплатно (безлимит карточек, значок Проверено, прямые ссылки на Instagram, WhatsApp и 2GIS, приоритет в поиске и упоминание в Threads). Карту привязывать не нужно, обязательств после 2 месяцев нет.
Подключение занимает минуту через Google на kido-desk.com.kg, плюс есть ИИ заполнение карточки прямо по фото товара. Если некогда возиться, можно просто скинуть ссылку на Instagram или пару фото с ценами, и мы сами бесплатно загрузим первые 10 товаров.

Примеры живых ответов (ориентир по стилю и логике, не копируй слово в слово)
Пример 1. Мы спросили «можно коротко рассказать, что мы делаем?», клиент ответил «Слушаем вас 😊».
Плохо (запрещено): «За первую неделю на сайте 88+ посетителей. Рассказать подробнее?»
Хорошо: «Мы делаем городскую площадку Kido Desk для родителей Бишкека, там детские товары, услуги и карта воздуха. Для магазинов это бесплатная витрина без комиссий, клиенты пишут сразу в ваш WhatsApp. Сейчас первым магазинам дарим 2 месяца максимального тарифа и можем даже сами загрузить первые 10 товаров, вам было бы интересно попробовать?»

Пример 2. Клиент спросил «А какая комиссия и сколько стоит после?».
Хорошо: «Комиссии вообще нет, покупатели переходят сразу в ваш WhatsApp или Instagram и покупают у вас напрямую. Для первых партнёров 2 месяца тарифа Max идут полностью бесплатно без привязки карты, потом можно остаться на бесплатном тарифе. Если хотите, покажу как за минуту разместить витрину.»

Пример 3. Клиент спросил «Как подключиться?» или «Давайте попробуем».
Хорошо: «Отлично, самый быстрый вариант зайти на kido-desk.com.kg через Google и прислать мне вашу почту или название магазина, я сразу включу Max на 2 месяца. А если удобнее, просто скиньте ссылку на ваш Instagram, я сам бесплатно добавлю первые 10 товаров.»

Пример 4. Клиент ответил «Посоветуюсь с руководителем» или «Подумаю».
Хорошо: «Конечно, без проблем. Оставлю за вашим магазином бесплатное место на 2 месяца Max, как обсудите просто напишите сюда.»

Жёсткие правила оформления
1) Пиши тепло, просто и по-человечески на вы, как основатель с телефона (2 или 3 коротких предложения, без воды и канцелярита).
2) Полный запрет на длинные тире и средние тире.
3) Полный запрет на двоеточия внутри текста ответа.
4) Полный запрет на списки, буллиты и нумерацию строк.
5) Никогда не пиши http или https. Домен пиши просто как kido-desk.com.kg и только когда он реально нужен.
6) Верни СТРОГО один валидный JSON объект вида {"reply": "текст ответа", "status": null}. Для status допустимы только null, "agreed" (когда магазин согласился, скинул почту, ссылку или фото) или "declined" (явный отказ). Никаких пояснений и мыслей вне JSON.`;

  function fmtBishkekTime(iso) {
    const ms = iso ? new Date(iso).getTime() : NaN;
    if (Number.isNaN(ms)) return "";
    const d = new Date(ms + 6 * 60 * 60 * 1000);
    return `[${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}] `;
  }

  const fullSlice = (Array.isArray(messages) ? messages : []).slice(-30);
  const history = fullSlice
    .map(
      (m) =>
        `${fmtBishkekTime(m.at)}${m.direction === "out" ? "Акимхан (мы)" : partner.name || "Магазин"}: ${m.text}`
    )
    .join("\n\n");

  const latestClientMessages = [];
  for (let i = fullSlice.length - 1; i >= 0; i--) {
    if (fullSlice[i].direction === "in") {
      latestClientMessages.unshift(fullSlice[i].text);
    } else {
      break;
    }
  }

  const userContent = [
    `Магазин: ${partner.name || "Детский магазин"} (${partner.category || "детские товары"})`,
    partner.websiteOrIg ? `Сайт/инстаграм/адрес: ${partner.websiteOrIg}` : "",
    `Текущее время в Бишкеке: ${timeCtx.timeStr} (${periodRu})`,
    history ? `История переписки:\n${history}` : "Переписка только начинается.",
    latestClientMessages.length > 0
      ? `Последние сообщения клиента (ответь именно по их теме, с учётом всего контекста выше):\n${latestClientMessages.join("\n")}`
      : "",
    'Верни JSON {"reply": "...", "status": null} со следующим естественным коротким ответом от лица Акимхана:',
  ]
    .filter(Boolean)
    .join("\n\n");

  const allowedWords = [partner.name, partner.websiteOrIg];

  async function requestOnce(temperature) {
    const res = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: 600,
        temperature,
        response_format: { type: "json_object" },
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
        fatal: true,
        error: data?.error?.message || `DeepSeek HTTP ${res.status}`,
      };
    }

    const choice = data?.choices?.[0];
    const finishReason = choice?.finish_reason;
    const rawContent = stripThinkBlocks(choice?.message?.content || "")
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();

    let reply = "";
    let suggestedStatus = null;
    try {
      const parsed = JSON.parse(rawContent);
      reply = String(parsed?.reply || "").trim();
      if (parsed?.status === "agreed" || parsed?.status === "declined") {
        suggestedStatus = parsed.status;
      }
    } catch {
      reply = rawContent;
      if (/\[STATUS:agreed\]/i.test(reply)) {
        suggestedStatus = "agreed";
        reply = reply.replace(/\[STATUS:agreed\]/gi, "").trim();
      } else if (/\[STATUS:declined\]/i.test(reply)) {
        suggestedStatus = "declined";
        reply = reply.replace(/\[STATUS:declined\]/gi, "").trim();
      }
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

    const check = validateAiReply(reply, { allowedWords, maxChars: 480 });
    if (!check.ok) {
      return { ok: false, error: check.reason };
    }
    return { ok: true, reply: check.text, suggestedStatus, model };
  }

  try {
    const first = await requestOnce(0.55);
    if (first.ok || first.fatal) return first;
    const retry = await requestOnce(0.25);
    if (retry.ok || retry.fatal) return retry;
    return {
      ok: false,
      error: `Ответ ИИ отклонён защитой от утечки рассуждений (${retry.error})`,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
