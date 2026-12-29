import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { chromium } from "playwright-core";
import { generatePartnerReply } from "./deepseek-client.mjs";
import { buildPartnerPitch, getBishkekTimeContext } from "./seed-partners.mjs";

const MAX_COLD_PER_DAY = 10;
const MAX_AI_REPLIES_PER_RUN = 2;
const MAX_AI_REPLIES_PER_HOUR = 6;
const MAX_AI_REPLIES_PER_DAY = 25;
const MAX_AI_REPLIES_PER_PARTNER = 8;
const MIN_CHAT_REPLY_COOLDOWN_MS = 3 * 60 * 1000;

const AUTO_GREETING_RE =
  /спасибо[\s,]*что\s+написали|мы\s+скоро\s+ответим|ответим\s+в\s+ближайшее\s+время|сейчас\s+не\s+в\s+сети|вне\s+рабоч|благодарим\s+за\s+обращение|чем\s+я\s+могу\s+вам\s+помочь|чем\s+могу\s+помочь|кандай\s+жардам\s+бере\s+алам|автоматическ\w*\s+сообщени|оставьте\s+ваше\s+сообщение|вас\s+приветствует|для\s+оформления\s+заказа|консультанты\s+ответят|менеджер\w*\s+ответят|наш\s+график|режим\s+работы|добро\s+пожаловать\s+в|при\s+первой\s+же\s+возможности/i;

function normalizeForDedupe(str) {
  return String(str || "").toLowerCase().replace(/\s+/g, " ").trim();
}

export function isBusinessAutoGreeting(text) {
  return AUTO_GREETING_RE.test(String(text || ""));
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function countAiRepliesStats(partners) {
  const now = Date.now();
  const hourAgo = now - 60 * 60 * 1000;
  const todayKey = bishkekDateKey(now);
  let lastHour = 0;
  let today = 0;
  for (const partner of partners || []) {
    for (const m of partner.messages || []) {
      if (m.direction !== "out" || m.by !== "ai" || !m.at) continue;
      const ms = new Date(m.at).getTime();
      if (Number.isNaN(ms)) continue;
      if (ms >= hourAgo) lastHour++;
      if (bishkekDateKey(ms) === todayKey) today++;
    }
  }
  return { lastHour, today };
}

function countAiTurnsForPartner(partner) {
  return (partner?.messages || []).filter((m) => m.direction === "out" && m.by === "ai").length;
}

function hasUnansweredHumanMessage(partner) {
  if (!partner || !["replied", "sent"].includes(partner.status)) return false;
  const msgs = Array.isArray(partner.messages) ? partner.messages : [];
  if (msgs.length === 0) return false;

  const lastMsg = msgs[msgs.length - 1];
  if (lastMsg.direction !== "in") return false;

  // Collect trailing incoming messages since our last outgoing message
  const trailingIn = [];
  let lastOutMs = NaN;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].direction === "in") {
      trailingIn.push(msgs[i]);
    } else {
      lastOutMs = msgs[i].at ? new Date(msgs[i].at).getTime() : NaN;
      break;
    }
  }

  const hasHuman = trailingIn.some((m) => !isBusinessAutoGreeting(m.text));
  if (!hasHuman) return false;

  if (Number.isFinite(lastOutMs) && Date.now() - lastOutMs < MIN_CHAT_REPLY_COOLDOWN_MS) {
    return false;
  }

  return true;
}

function bishkekDateKey(tsMs) {
  return new Date(tsMs + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function countColdOutreachToday(partners) {
  const todayKey = bishkekDateKey(Date.now());
  let count = 0;
  for (const partner of partners || []) {
    const firstOut = (partner.messages || []).find((m) => m.direction === "out");
    if (!firstOut?.at) continue;
    const ms = new Date(firstOut.at).getTime();
    if (!Number.isNaN(ms) && bishkekDateKey(ms) === todayKey) {
      count++;
    }
  }
  return count;
}

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

async function humanDelay(page, minMs = 900, maxMs = 2100) {
  await page.waitForTimeout(randInt(minMs, maxMs));
}

function findChromePath() {
  const candidates = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    path.join(process.env.LOCALAPPDATA || "", "Google\\Chrome\\Application\\chrome.exe"),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return undefined;
}

export function createWhatsAppEngine(store, { getSharedContext, onNotify, onStateChanged } = {}) {
  let context = null;
  let ownsContext = false;
  let page = null;
  let busy = false;
  let batchRunning = false;
  let batchCancel = false;
  let replyCancel = false;

  function stopAiReplies() {
    replyCancel = true;
  }

  async function waitCancellable(ms) {
    const endAt = Date.now() + ms;
    while (Date.now() < endAt) {
      if (replyCancel || !store.readState().settings.whatsappAutoReply) {
        return false;
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(400, endAt - Date.now())));
    }
    return !replyCancel && Boolean(store.readState().settings.whatsappAutoReply);
  }

  const profileDir = path.join(store.profilesDir, "whatsapp");

  async function ensurePage() {
    if (page && !page.isClosed()) {
      return page;
    }

    if (typeof getSharedContext === "function") {
      const sharedCtx = await getSharedContext();
      context = sharedCtx;
      ownsContext = false;
      const existingWa = sharedCtx
        .pages()
        .find((p) => !p.isClosed() && (p.url() || "").toLowerCase().includes("web.whatsapp.com"));
      page = existingWa || (await sharedCtx.newPage());
      page.once("close", () => {
        page = null;
      });
      return page;
    }

    if (!context) {
      fs.mkdirSync(profileDir, { recursive: true });
      const executablePath = findChromePath();
      context = await chromium.launchPersistentContext(profileDir, {
        headless: false,
        executablePath,
        viewport: null,
        args: [
          "--disable-blink-features=AutomationControlled",
          "--start-maximized",
        ],
      });
      ownsContext = true;
      context.on("close", () => {
        context = null;
        page = null;
      });
    }
    const pages = context.pages().filter((p) => !p.isClosed());
    page = pages.length > 0 ? pages[0] : await context.newPage();
    page.once("close", () => {
      page = null;
    });
    return page;
  }

  function isBrowserOpen() {
    return Boolean(page && !page.isClosed());
  }

  async function detectLoginState(p) {
    const loggedIn = await p
      .locator('#pane-side, [data-testid="chat-list"], [aria-label="Список чатов"], [aria-label="Chat list"]')
      .first()
      .isVisible()
      .catch(() => false);
    if (loggedIn) return "logged_in";

    const hasQr = await p
      .locator('canvas[aria-label*="QR"], canvas[aria-label*="Scan"], div[data-ref]')
      .first()
      .isVisible()
      .catch(() => false);
    if (hasQr) return "needs_qr";

    return "unknown";
  }

  async function openWhatsApp() {
    const p = await ensurePage();
    const currentUrl = p.url() || "";
    if (!currentUrl.includes("web.whatsapp.com")) {
      await p.goto("https://web.whatsapp.com/", {
        waitUntil: "domcontentloaded",
        timeout: 45_000,
      });
      await humanDelay(p, 2500, 4000);
    } else {
      await p.bringToFront().catch(() => {});
    }

    const st = await detectLoginState(p);
    const msg =
      st === "logged_in"
        ? "WhatsApp Web подключён и готов к работе."
        : "Отсканируйте QR-код в открывшемся окне Chrome (WhatsApp → Связанные устройства).";
    store.setSessionStatus("whatsapp", st, msg);
    onStateChanged?.();
    return { ok: true, status: st, message: msg };
  }

  async function checkSession() {
    if (!isBrowserOpen()) {
      store.setSessionStatus("whatsapp", "unknown", "Окно WhatsApp Chrome не открыто.");
      onStateChanged?.();
      return { ok: false, status: "unknown", message: "Сначала откройте WhatsApp Web." };
    }
    const st = await detectLoginState(page);
    const msg =
      st === "logged_in"
        ? "WhatsApp Web активен."
        : st === "needs_qr"
        ? "Требуется сканирование QR-кода."
        : "Загружается WhatsApp Web...";
    store.setSessionStatus("whatsapp", st, msg);
    onStateChanged?.();
    return { ok: st === "logged_in", status: st, message: msg };
  }

  async function humanMoveAndClick(p, locator, timeout = 10_000) {
    const box = await locator.boundingBox().catch(() => null);
    if (box && box.width > 0 && box.height > 0) {
      const targetX = box.x + box.width * (0.3 + Math.random() * 0.4);
      const targetY = box.y + box.height * (0.3 + Math.random() * 0.4);
      await p.mouse.move(targetX, targetY, { steps: randInt(8, 16) }).catch(() => {});
      await p.waitForTimeout(randInt(140, 320));
    }
    await locator.click({ timeout });
  }

  async function typeWhatsAppMessage(p, composer, text) {
    await humanMoveAndClick(p, composer, 10_000);
    await humanDelay(p, 1100, 2400);
    const lines = String(text || "").split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (let j = 0; j < line.length; j++) {
        const ch = line[j];
        await p.keyboard.type(ch, { delay: randInt(40, 105) });
        if (ch === "." || ch === "!" || ch === "?" || ch === ",") {
          await p.waitForTimeout(randInt(180, 420));
        } else if (ch === " " && Math.random() < 0.1) {
          await p.waitForTimeout(randInt(220, 480));
        }
      }
      if (i < lines.length - 1) {
        await p.keyboard.press("Shift+Enter");
        await p.waitForTimeout(randInt(220, 500));
      }
    }
    await humanDelay(p, 800, 1700);
  }

  async function sendOnOpenPage(p, partner, text) {
    const cleanPhone = String(partner.phone || "").replace(/\D+/g, "");
    if (!cleanPhone) {
      return { ok: false, message: "Не указан номер телефона" };
    }

    await p.goto(`https://web.whatsapp.com/send?phone=${cleanPhone}`, {
      waitUntil: "domcontentloaded",
      timeout: 45_000,
    });

    const deadline = Date.now() + 35_000;
    let foundComposer = null;
    while (Date.now() < deadline) {
      const invalidPopup = await p
        .locator('div[role="dialog"]')
        .filter({ hasText: /недействител|invalid|not on whatsapp|не зарегистрирован/i })
        .first()
        .isVisible()
        .catch(() => false);
      if (invalidPopup) {
        return {
          ok: false,
          invalidNumber: true,
          message: `Номер ${partner.displayPhone || cleanPhone} не найден в WhatsApp.`,
        };
      }

      const composer = p.locator('footer div[contenteditable="true"]').last();
      if (await composer.isVisible().catch(() => false)) {
        foundComposer = composer;
        break;
      }

      const hasQr = await p
        .locator('canvas[aria-label*="QR"], div[data-ref]')
        .first()
        .isVisible()
        .catch(() => false);
      if (hasQr) {
        store.setSessionStatus("whatsapp", "needs_qr", "Требуется повторный вход по QR-коду.");
        return { ok: false, authRequired: true, message: "Отсканируйте QR-код в WhatsApp Web." };
      }

      await p.waitForTimeout(700);
    }

    if (!foundComposer) {
      return { ok: false, message: "Не открылось поле ввода сообщения (таймаут WhatsApp Web)." };
    }

    await humanDelay(p, 2000, 4200);
    await typeWhatsAppMessage(p, foundComposer, text);

    const sendBtn = p
      .locator(
        'footer button[aria-label="Отправить"], footer button[aria-label="Send"], footer span[data-icon="send"], footer span[data-icon="wds-ic-send-filled"]'
      )
      .last();
    if (await sendBtn.isVisible().catch(() => false)) {
      await humanMoveAndClick(p, sendBtn, 8_000);
    } else {
      await p.keyboard.press("Enter");
    }

    await humanDelay(p, 2400, 4000);
    return { ok: true };
  }

  async function sendMessage(partnerId, text, options = {}) {
    const partner = store.getPartners().find((item) => item.id === partnerId);
    if (!partner) return { ok: false, message: "Магазин не найден" };
    const cleanText = String(text || partner.initialPitch || "").trim();
    if (!cleanText) return { ok: false, message: "Текст сообщения пуст" };
    if (busy) return { ok: false, message: "WhatsApp/Playwright сейчас занят." };

    const { by = "akimkhan", nextStatus: forcedStatus = null, clearPendingDraft = true } = options;

    busy = true;
    try {
      const p = await ensurePage();
      const res = await sendOnOpenPage(p, partner, cleanText);
      if (!res.ok) {
        if (res.invalidNumber) {
          store.upsertPartner({ ...partner, status: "invalid_number" });
          store.addLog(`[whatsapp] ${partner.name}: ${res.message}`, "warn");
          onStateChanged?.();
        }
        return res;
      }

      const msgObj = {
        id: crypto.randomUUID(),
        direction: "out",
        text: cleanText,
        at: new Date().toISOString(),
        by,
      };
      const nextStatus = forcedStatus || (partner.status === "new" ? "sent" : partner.status);
      store.appendPartnerMessage(partnerId, msgObj, {
        status: nextStatus,
        lastContactedAt: msgObj.at,
        ...(clearPendingDraft ? { pendingDraft: null } : {}),
      });
      store.addLog(`[whatsapp] Отправлено в ${partner.name}: «${cleanText.slice(0, 80)}»`, "info");
      onStateChanged?.();
      return { ok: true, message: `Сообщение отправлено в ${partner.name}!` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      store.addLog(`[whatsapp] Ошибка отправки в ${partner.name}: ${msg}`, "error");
      return { ok: false, message: msg };
    } finally {
      busy = false;
    }
  }

  async function startOutreachBatch({ limit = 5 } = {}) {
    if (batchRunning || busy) {
      return { ok: false, message: "Рассылка или другое действие уже выполняется." };
    }

    const timeCtx = getBishkekTimeContext();
    if (!timeCtx.isColdOutreachAllowed) {
      return {
        ok: false,
        message: `Сейчас в Бишкеке ${timeCtx.timeStr} — ночная защита от бана. Холодная рассылка разрешена с 09:00 до 21:30, чтобы магазины не кидали жалобы.`,
      };
    }

    const allPartners = store.getPartners();
    const sentToday = countColdOutreachToday(allPartners);
    const remainingToday = MAX_COLD_PER_DAY - sentToday;
    if (remainingToday <= 0) {
      return {
        ok: false,
        message: "Дневной лимит безопасной рассылки исчерпан (10 новых чатов в день). Продолжим завтра.",
      };
    }

    const maxCount = Math.min(5, remainingToday, Math.max(1, Number(limit) || 5));
    const targets = allPartners
      .filter((item) => item.status === "new")
      .slice(0, maxCount);

    if (targets.length === 0) {
      return { ok: true, started: 0, message: "Нет новых магазинов со статусом «Новый»." };
    }

    batchRunning = true;
    batchCancel = false;
    store.addLog(
      `[whatsapp] Запуск бережной рассылки на ${targets.length} магазинов (паузы 2.5–5 мин, лимит сегодня ${sentToday}/${MAX_COLD_PER_DAY}).`,
      "info"
    );
    onStateChanged?.();

    (async () => {
      let consecutiveFailures = 0;
      let invalidCount = 0;
      try {
        for (let i = 0; i < targets.length; i++) {
          if (batchCancel) {
            store.addLog("[whatsapp] Рассылка остановлена пользователем.", "warn");
            break;
          }
          const target = targets[i];
          const textToSend =
            Array.isArray(target.messages) && target.messages.length === 0
              ? buildPartnerPitch(target)
              : target.initialPitch;
          const res = await sendMessage(target.id, textToSend);
          if (res.authRequired) {
            store.addLog("[whatsapp] Рассылка приостановлена — отсканируйте QR-код.", "error");
            break;
          }
          if (!res.ok) {
            if (res.invalidNumber) {
              invalidCount++;
              if (invalidCount >= 3) {
                store.addLog("[whatsapp] Стоп-кран: 3 невалидных номера подряд в рассылке.", "warn");
                break;
              }
            } else {
              consecutiveFailures++;
              if (consecutiveFailures >= 2) {
                store.addLog("[whatsapp] Стоп-кран: 2 ошибки отправки подряд, рассылка остановлена.", "warn");
                break;
              }
            }
          } else {
            consecutiveFailures = 0;
          }

          if (i < targets.length - 1 && !batchCancel) {
            const waitMs = randInt(150_000, 300_000);
            store.addLog(
              `[whatsapp] Пауза ${Math.round(waitMs / 1000)} сек перед следующим магазином...`,
              "info"
            );
            await new Promise((resolve) => {
              const stepCheck = setInterval(() => {
                if (batchCancel) {
                  clearInterval(stepCheck);
                  clearTimeout(timer);
                  resolve();
                }
              }, 1000);
              const timer = setTimeout(() => {
                clearInterval(stepCheck);
                resolve();
              }, waitMs);
            });
          }
        }
      } finally {
        batchRunning = false;
        batchCancel = false;
        store.addLog("[whatsapp] Пакетная рассылка завершена.", "info");
        onStateChanged?.();
      }
    })();

    return {
      ok: true,
      started: targets.length,
      message: `Запущена безопасная отправка на ${targets.length} магазинов (пауза 2.5–5 мин, лимит 10/день, до 21:30 по Бишкеку).`,
    };
  }

  function stopBatch() {
    batchCancel = true;
    return { ok: true };
  }

  async function scrapeChatMessages(p) {
    return p.evaluate(() => {
      function extractTextWithEmoji(root) {
        let out = "";
        const walker = document.createTreeWalker(
          root,
          NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT
        );
        let node = walker.nextNode();
        while (node) {
          if (node.nodeType === Node.TEXT_NODE) {
            out += node.textContent || "";
          } else if (node.nodeType === Node.ELEMENT_NODE && node.tagName === "IMG") {
            const alt = node.getAttribute("alt");
            if (alt) out += alt;
          } else if (node.nodeType === Node.ELEMENT_NODE && node.tagName === "BR") {
            out += "\n";
          }
          node = walker.nextNode();
        }
        return out;
      }

      function extractSender(el) {
        const preEl = el.querySelector("[data-pre-plain-text]");
        const pre = preEl ? String(preEl.getAttribute("data-pre-plain-text") || "") : "";
        const m = pre.match(/\]\s*([^:]+):\s*$/);
        return m ? m[1].trim() : "";
      }

      const outgoingIconSel =
        '[data-testid="tail-out"], [data-icon="tail-out"], [data-icon="msg-dblcheck"], [data-icon="msg-check"], [data-icon="msg-time"], [data-icon="status-dblcheck"], [data-icon="status-check"], [data-testid="msg-dblcheck"], [data-testid="msg-check"], [data-testid="msg-time"], [data-testid="status-dblcheck"], [data-testid="status-check"]';
      const incomingIconSel = '[data-testid="tail-in"], [data-icon="tail-in"]';

      function hasOutgoingMarker(el) {
        return Boolean(
          el.classList?.contains("message-out") ||
            el.querySelector(".message-out") ||
            el.querySelector(outgoingIconSel)
        );
      }

      function hasIncomingMarker(el) {
        return Boolean(
          el.classList?.contains("message-in") ||
            el.querySelector(".message-in") ||
            el.querySelector(incomingIconSel)
        );
      }

      const main = document.querySelector("#main");
      const mainRect = main ? main.getBoundingClientRect() : null;

      let rows = Array.from(document.querySelectorAll("#main [data-id]")).filter(
        (el) =>
          Boolean(el.querySelector('[data-testid="msg-container"]')) &&
          !el.querySelector('[data-testid="system_message"]')
      );
      let usedLegacyFallback = false;
      if (rows.length === 0) {
        rows = Array.from(document.querySelectorAll("#main .message-in, #main .message-out"));
        usedLegacyFallback = true;
      }

      const mySenderNames = new Set();
      for (const el of rows) {
        if (hasOutgoingMarker(el)) {
          const sender = extractSender(el);
          if (sender) mySenderNames.add(sender);
        }
      }

      const recent = rows.slice(-30);
      const out = [];
      for (const el of recent) {
        let direction = null;
        if (usedLegacyFallback) {
          direction = el.classList?.contains("message-out") ? "out" : "in";
        } else if (hasOutgoingMarker(el)) {
          direction = "out";
        } else if (hasIncomingMarker(el)) {
          direction = "in";
        } else {
          const sender = extractSender(el);
          if (sender && mySenderNames.has(sender)) {
            direction = "out";
          } else {
            const boxEl = el.querySelector('[data-testid="msg-container"]') || el;
            const rect = boxEl.getBoundingClientRect();
            if (!mainRect || rect.width <= 0) continue;
            const leftDist = rect.left - mainRect.left;
            const rightDist = mainRect.right - rect.right;
            direction = leftDist < rightDist ? "in" : "out";
          }
        }

        const textRoot =
          el.querySelector(".copyable-text .selectable-text") ||
          el.querySelector(".selectable-text");
        let raw = "";
        if (textRoot) {
          raw = extractTextWithEmoji(textRoot);
        } else {
          const fallbackEl = el.querySelector('[data-testid="msg-container"]') || el;
          raw = String(fallbackEl.innerText || fallbackEl.textContent || "")
            .replace(/\s*\b\d{1,2}:\d{2}\s*$/g, "")
            .trim();
        }
        const clean = String(raw || "")
          .replace(/\u200e|\u200f/g, "")
          .replace(/[ \t]+/g, " ")
          .replace(/\n{3,}/g, "\n\n")
          .trim();
        if (clean) out.push({ direction, text: clean.slice(0, 600) });
      }
      return out;
    });
  }

  async function waitForChatReady(p, timeoutMs = 25_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const invalidPopup = await p
        .locator('div[role="dialog"]')
        .filter({ hasText: /недействител|invalid|not on whatsapp|не зарегистрирован/i })
        .first()
        .isVisible()
        .catch(() => false);
      if (invalidPopup) return "invalid";

      const hasQr = await p
        .locator('canvas[aria-label*="QR"], div[data-ref]')
        .first()
        .isVisible()
        .catch(() => false);
      if (hasQr) return "needs_qr";

      const composer = p.locator('footer div[contenteditable="true"]').last();
      if (await composer.isVisible().catch(() => false)) {
        return "ready";
      }

      await p.waitForTimeout(700);
    }
    return "timeout";
  }

  async function checkIncomingReplies({
    autoReply = false,
    siteStats = {},
    maxReplies = MAX_AI_REPLIES_PER_RUN,
  } = {}) {
    if (busy || batchRunning) {
      return {
        ok: false,
        message: "WhatsApp сейчас занят (идёт отправка или рассылка). Попробуйте через минуту.",
      };
    }
    const allPartners = store.getPartners();
    const activePartners = shuffleArray(
      allPartners.filter((item) => item.status === "sent" || item.status === "replied")
    );

    if (activePartners.length === 0) {
      return {
        ok: true,
        checked: 0,
        newReplies: 0,
        aiRepliesSent: 0,
        skippedAutoGreetings: 0,
        hasMoreUnanswered: false,
        message: "Нет активных диалогов для проверки.",
      };
    }

    busy = true;
    replyCancel = false;
    let checked = 0;
    let newReplies = 0;
    let aiRepliesSent = 0;
    let skippedAutoGreetings = 0;
    let consecutiveSendFailures = 0;
    let hasMoreUnanswered = false;

    try {
      const p = await ensurePage();
      const loginState = await detectLoginState(p);
      if (loginState === "needs_qr") {
        store.setSessionStatus("whatsapp", "needs_qr", "Требуется QR-код WhatsApp Web.");
        onStateChanged?.();
        return { ok: false, authRequired: true, message: "Отсканируйте QR-код в WhatsApp Web." };
      }

      for (let idx = 0; idx < activePartners.length; idx++) {
        const partner = activePartners[idx];
        const cleanPhone = String(partner.phone || "").replace(/\D+/g, "");
        if (!cleanPhone) continue;
        if (idx > 0) {
          await humanDelay(p, 4000, 8000);
        }
        checked++;

        await p.goto(`https://web.whatsapp.com/send?phone=${cleanPhone}`, {
          waitUntil: "domcontentloaded",
          timeout: 35_000,
        });

        const chatState = await waitForChatReady(p, 25_000);
        if (chatState === "needs_qr") {
          store.setSessionStatus("whatsapp", "needs_qr", "Требуется QR-код WhatsApp Web.");
          onStateChanged?.();
          return { ok: false, authRequired: true, message: "Отсканируйте QR-код в WhatsApp Web." };
        }
        if (chatState !== "ready") {
          store.addLog(
            `[whatsapp] Чат ${partner.name} не загрузился при проверке (${chatState}).`,
            "warn"
          );
          continue;
        }
        await humanDelay(p, 1500, 2500);

        const scraped = await scrapeChatMessages(p);
        const existingKeys = new Set(
          (partner.messages || []).map((m) => `${m.direction}::${normalizeForDedupe(m.text)}`)
        );

        const freshMessages = scraped.filter(
          (m) => !existingKeys.has(`${m.direction}::${normalizeForDedupe(m.text)}`)
        );
        const freshIncoming = freshMessages
          .filter((m) => m.direction === "in")
          .map((m) => m.text);
        const allNewAreAutoGreeting =
          freshIncoming.length > 0 &&
          freshMessages.every((m) => m.direction === "in" && isBusinessAutoGreeting(m.text));
        let latestPartner = partner;

        if (freshMessages.length > 0) {
          for (const item of freshMessages) {
            const isIn = item.direction === "in";
            const isAuto = isIn && isBusinessAutoGreeting(item.text);
            const msgObj = {
              id: crypto.randomUUID(),
              direction: item.direction,
              text: item.text,
              at: new Date().toISOString(),
              by: isIn ? "partner" : "akimkhan",
              ...(isAuto ? { isAutoGreeting: true } : {}),
            };
            const extra = {};
            if (isIn) {
              extra.lastIncomingAt = msgObj.at;
              extra.status =
                allNewAreAutoGreeting && latestPartner.status === "sent" ? "sent" : "replied";
              if (allNewAreAutoGreeting) extra.pendingDraft = null;
              newReplies++;
            } else {
              extra.lastContactedAt = msgObj.at;
              extra.pendingDraft = null;
            }
            latestPartner = store.appendPartnerMessage(partner.id, msgObj, extra) || latestPartner;
          }

          if (freshIncoming.length > 0) {
            const lastText = freshIncoming[freshIncoming.length - 1];
            if (allNewAreAutoGreeting) {
              skippedAutoGreetings++;
              store.addLog(
                `[whatsapp] Автоприветствие WhatsApp Business у ${partner.name} — пропускаем автоответ, ждём живого менеджера.`,
                "info"
              );
            } else {
              const notif = store.createNotification({
                type: "partner_reply",
                platform: "whatsapp",
                postId: null,
                priority: "high",
                title: `Ответ от ${partner.name}`,
                body: `«${lastText.slice(0, 140)}»`,
              });
              if (notif) onNotify?.(notif);
            }
          }
        }

        if (!autoReply) continue;
        if (replyCancel || !store.readState().settings.whatsappAutoReply) {
          store.addLog("[whatsapp] Автоответы ИИ остановлены пользователем.", "warn");
          break;
        }
        if (!hasUnansweredHumanMessage(latestPartner)) continue;

        if (countAiTurnsForPartner(latestPartner) >= MAX_AI_REPLIES_PER_PARTNER) {
          const takeoverNotif = store.createNotification({
            type: "partner_reply",
            platform: "whatsapp",
            postId: null,
            priority: "high",
            title: `Диалог с ${partner.name} требует личного участия (8+ ответов ИИ)`,
            body: "Достигнут безопасный лимит автономных ответов в одном чате.",
          });
          if (takeoverNotif) onNotify?.(takeoverNotif);
          continue;
        }

        const aiStats = countAiRepliesStats(store.getPartners());
        if (
          aiRepliesSent >= maxReplies ||
          aiStats.lastHour >= MAX_AI_REPLIES_PER_HOUR ||
          aiStats.today >= MAX_AI_REPLIES_PER_DAY
        ) {
          hasMoreUnanswered = true;
          continue;
        }

        if (aiRepliesSent > 0) {
          const pauseMs = randInt(90_000, 210_000);
          store.addLog(
            `[whatsapp] Антибан-пауза ${Math.round(pauseMs / 1000)} сек перед автоответом в ${partner.name}...`,
            "info"
          );
          const okPause = await waitCancellable(pauseMs);
          if (!okPause) {
            store.addLog("[whatsapp] Автоответы ИИ остановлены пользователем.", "warn");
            break;
          }
        }

        if (replyCancel || !store.readState().settings.whatsappAutoReply) {
          store.addLog("[whatsapp] Автоответы ИИ остановлены пользователем.", "warn");
          break;
        }

        const gen = await generatePartnerReply({
          partner: latestPartner,
          messages: latestPartner.messages || [],
          siteStats,
          settings: store.readState().settings,
        });

        if (!gen.ok || !gen.reply) {
          store.addLog(
            `[whatsapp] DeepSeek не смог подготовить ответ для ${partner.name}: ${gen.error || "пустой ответ"}`,
            "warn"
          );
          continue;
        }

        // Human reading & thinking pause while the chat is open
        store.addLog(
          `[whatsapp] Читаю переписку с ${partner.name} и думаю перед набором...`,
          "info"
        );
        const okThink = await waitCancellable(randInt(12_000, 28_000));
        if (!okThink || replyCancel || !store.readState().settings.whatsappAutoReply) {
          store.addLog("[whatsapp] Автоответы ИИ остановлены пользователем.", "warn");
          break;
        }

        const composer = p.locator('footer div[contenteditable="true"]').last();
        if (!(await composer.isVisible().catch(() => false))) {
          consecutiveSendFailures++;
          store.addLog(
            `[whatsapp] Не найдено поле ввода для автоответа в ${partner.name}.`,
            "warn"
          );
          if (consecutiveSendFailures >= 2) {
            store.addLog("[whatsapp] Стоп-кран: 2 ошибки автоответа подряд.", "warn");
            break;
          }
          continue;
        }

        try {
          if (replyCancel || !store.readState().settings.whatsappAutoReply) {
            store.addLog("[whatsapp] Автоответы ИИ остановлены пользователем.", "warn");
            break;
          }
          await typeWhatsAppMessage(p, composer, gen.reply);
          if (replyCancel || !store.readState().settings.whatsappAutoReply) {
            store.addLog("[whatsapp] Автоответы ИИ остановлены пользователем перед отправкой.", "warn");
            break;
          }
          const sendBtn = p
            .locator(
              'footer button[aria-label="Отправить"], footer button[aria-label="Send"], footer span[data-icon="send"], footer span[data-icon="wds-ic-send-filled"]'
            )
            .last();
          if (await sendBtn.isVisible().catch(() => false)) {
            await humanMoveAndClick(p, sendBtn, 8_000);
          } else {
            await p.keyboard.press("Enter");
          }
          await humanDelay(p, 2400, 4000);

          const outMsg = {
            id: crypto.randomUUID(),
            direction: "out",
            text: gen.reply,
            at: new Date().toISOString(),
            by: "ai",
          };
          const nextStatus = gen.suggestedStatus || "replied";
          store.appendPartnerMessage(partner.id, outMsg, {
            status: nextStatus,
            lastContactedAt: outMsg.at,
            pendingDraft: null,
          });
          aiRepliesSent++;
          consecutiveSendFailures = 0;

          store.addLog(
            `[whatsapp] Автоответ DeepSeek отправлен в ${partner.name}: «${gen.reply.slice(0, 100)}»`,
            "info"
          );
          const sentNotif = store.createNotification({
            type: "partner_reply",
            platform: "whatsapp",
            postId: null,
            priority: "normal",
            title: `ИИ ответил ${partner.name}`,
            body: gen.reply.slice(0, 140),
          });
          if (sentNotif) onNotify?.(sentNotif);
        } catch (sendErr) {
          consecutiveSendFailures++;
          const errMsg = sendErr instanceof Error ? sendErr.message : String(sendErr);
          store.addLog(
            `[whatsapp] Ошибка автоответа в ${partner.name}: ${errMsg}`,
            "error"
          );
          if (consecutiveSendFailures >= 2) {
            store.addLog("[whatsapp] Стоп-кран: 2 ошибки автоответа подряд.", "warn");
            break;
          }
        }
      }

      onStateChanged?.();
      const parts = [];
      parts.push(`Проверено диалогов: ${checked}`);
      if (newReplies > 0) parts.push(`новых сообщений: ${newReplies}`);
      if (aiRepliesSent > 0) parts.push(`автоответов DeepSeek: ${aiRepliesSent}`);
      if (skippedAutoGreetings > 0) parts.push(`автоприветствий пропущено: ${skippedAutoGreetings}`);
      if (hasMoreUnanswered) parts.push("остальные в очереди с антибан-паузой");
      return {
        ok: true,
        checked,
        newReplies,
        aiRepliesSent,
        skippedAutoGreetings,
        hasMoreUnanswered,
        message: `${parts.join(", ")}.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      store.addLog(`[whatsapp] Ошибка проверки ответов: ${msg}`, "error");
      return { ok: false, message: msg };
    } finally {
      busy = false;
    }
  }

  async function reachOutToNextPartner() {
    if (busy || batchRunning) return { ok: false, skipped: true, reason: "busy" };
    if (!store.readState().settings.whatsappAutoReply) {
      return { ok: false, skipped: true, reason: "disabled" };
    }
    const timeCtx = getBishkekTimeContext();
    if (!timeCtx.isColdOutreachAllowed) {
      return { ok: false, skipped: true, reason: "night" };
    }
    const allPartners = store.getPartners();
    const sentToday = countColdOutreachToday(allPartners);
    if (sentToday >= MAX_COLD_PER_DAY) {
      return { ok: false, skipped: true, reason: "daily_limit" };
    }
    const target = allPartners.find((item) => item.status === "new");
    if (!target) {
      return { ok: false, skipped: true, reason: "no_new_partners" };
    }
    const textToSend =
      Array.isArray(target.messages) && target.messages.length === 0
        ? buildPartnerPitch(target)
        : target.initialPitch;
    store.addLog(
      `[whatsapp] ИИ-агент начинает диалог с ${target.name} (${sentToday + 1}/${MAX_COLD_PER_DAY} за сегодня)...`,
      "info"
    );
    return sendMessage(target.id, textToSend, { by: "ai" });
  }

  async function close() {
    batchCancel = true;
    if (page && !page.isClosed()) {
      await page.close().catch(() => {});
    }
    page = null;
    if (ownsContext && context) {
      await context.close().catch(() => {});
      context = null;
      ownsContext = false;
    } else if (!ownsContext) {
      context = null;
    }
  }

  return {
    openWhatsApp,
    checkSession,
    sendMessage,
    startOutreachBatch,
    stopBatch,
    stopAiReplies,
    checkIncomingReplies,
    reachOutToNextPartner,
    isBrowserOpen,
    isBusy: () => busy,
    isBatchRunning: () => batchRunning,
    close,
  };
}
