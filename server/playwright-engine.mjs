import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { generateCommentReply, resolveDeepseekConfig } from "./deepseek-client.mjs";
import { buildDefaultTopic } from "./seed-content-plan.mjs";

const MIN_POST_COOLDOWN_MS = 3 * 60 * 60 * 1000; // 3 hours between posts per platform (fits 11:30 / 15:30 / 19:30)
const MAX_POSTS_PER_DAY = 4; // Max 4 posts per Bishkek calendar day per platform (3 planned + 1 catch-up slot)
const STATS_SYNC_COOLDOWN_MS = 60 * 60 * 1000; // Min 60 min between stats syncs
const MAX_STATS_POSTS_PER_RUN = 8; // Max 8 recent posts per sync run

function bishkekDateKey(tsMs) {
  return new Date(tsMs + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

async function humanDelay(page, minMs = 900, maxMs = 2100) {
  await page.waitForTimeout(randInt(minMs, maxMs));
}

async function humanType(page, locator, text) {
  await locator.click({ timeout: 10000 });
  await humanDelay(page, 450, 950);
  const lines = String(text || "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > 0) {
      // Type in small natural bursts with jittered keystroke delays
      for (const ch of line) {
        await page.keyboard.type(ch, { delay: randInt(25, 70) });
      }
    }
    if (i < lines.length - 1) {
      await page.keyboard.press("Shift+Enter");
      await humanDelay(page, 180, 460);
    }
  }
  await humanDelay(page, 500, 1100);
}

function stripAnsi(str) {
  return String(str || "").replace(/\u001b\[[0-9;]*m/g, "");
}

function isThreadsUrl(url) {
  const u = (url || "").toLowerCase();
  return u.includes("threads.com") || u.includes("threads.net");
}

function parseCompactNumber(raw) {
  if (!raw) return 0;
  const s = String(raw).replace(/\s+/g, "").replace(",", ".").toUpperCase();
  const num = parseFloat(s);
  if (Number.isNaN(num)) return 0;
  if (s.includes("K") || s.includes("ТЫС")) return Math.round(num * 1000);
  if (s.includes("M") || s.includes("МЛН")) return Math.round(num * 1_000_000);
  return Math.round(num);
}

async function downloadToTemp(url, targetDir) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Не удалось скачать медиа (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  const contentType = res.headers.get("content-type") || "image/jpeg";
  const ext = contentType.includes("png") ? ".png" : contentType.includes("webp") ? ".webp" : ".jpg";
  const filePath = path.join(targetDir, `web-${Date.now()}${ext}`);
  fs.writeFileSync(filePath, buf);
  return filePath;
}

export function createPlaywrightEngine(
  store,
  { onAuthRequired, onReplyApprovalNeeded, onPostUpdated } = {}
) {
  let busy = false;
  const contexts = new Map();
  const publishedIdsInMemory = new Set();
  const lastPublishedMsByPlatform = new Map();
  const lastSeenReplyCountByPost = new Map();
  const lastRateLimitLogMs = new Map();
  let autoCheckDayKey = "";
  let autoChecksToday = 0;
  const MAX_AUTO_CHECKS_PER_DAY = 18;

  function getProfileDir(platform) {
    const dir = path.join(store.profilesDir, platform);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  async function launchContext(platform) {
    const userDataDir = getProfileDir(platform);
    return chromium.launchPersistentContext(userDataDir, {
      channel: "chrome",
      headless: false,
      chromiumSandbox: true,
      locale: "ru-RU",
      timezoneId: "Asia/Bishkek",
      viewport: { width: 1366, height: 840 },
      args: ["--disable-blink-features=AutomationControlled"],
      ignoreDefaultArgs: ["--enable-automation"],
    });
  }

  function isBrowserOpen(platform) {
    const ctx = contexts.get(platform);
    if (!ctx) return false;
    try {
      const b = ctx.browser();
      if (b && !b.isConnected()) {
        contexts.delete(platform);
        return false;
      }
      ctx.pages();
      return true;
    } catch {
      contexts.delete(platform);
      return false;
    }
  }

  async function ensureContext(platform) {
    if (isBrowserOpen(platform)) {
      return contexts.get(platform);
    }
    const ctx = await launchContext(platform);
    ctx.on("close", () => {
      if (contexts.get(platform) === ctx) {
        contexts.delete(platform);
      }
    });
    contexts.set(platform, ctx);
    return ctx;
  }

  async function getActivePage(platform) {
    const ctx = await ensureContext(platform);
    const openPages = ctx.pages().filter((p) => !p.isClosed());
    if (platform === "threads") {
      const threadsPage = openPages.find((p) => isThreadsUrl(p.url()));
      if (threadsPage) return threadsPage;
      const nonWaPage = openPages.find((p) => !(p.url() || "").toLowerCase().includes("web.whatsapp.com"));
      if (nonWaPage) return nonWaPage;
      return await ctx.newPage();
    }
    return openPages[0] || (await ctx.newPage());
  }

  async function openBrowser(platform = "threads") {
    if (busy) {
      return { ok: true, open: isBrowserOpen(platform), busy: true };
    }
    const page = await getActivePage(platform);
    const targetUrl =
      platform === "instagram"
        ? "https://www.instagram.com/"
        : "https://www.threads.com/";
    const currentUrl = page.url() || "";
    const isOnPlatform =
      platform === "instagram"
        ? currentUrl.includes("instagram.com")
        : isThreadsUrl(currentUrl);
    if (!isOnPlatform || currentUrl === "about:blank") {
      await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
    }
    store.addLog(`[${platform}] Браузер Chrome открыт и поддерживается в активном состоянии.`);
    return { ok: true, open: true };
  }

  async function closeAll() {
    const list = Array.from(contexts.values());
    contexts.clear();
    for (const ctx of list) {
      await ctx.close().catch(() => {});
    }
  }

  function looksLikeAuthPage(url, bodyText = "") {
    const lowerUrl = (url || "").toLowerCase();
    const lowerText = (bodyText || "").toLowerCase();
    if (
      lowerUrl.includes("/accounts/login") ||
      lowerUrl.includes("/challenge") ||
      lowerUrl.includes("/checkpoint") ||
      lowerUrl.includes("/two_factor") ||
      lowerUrl.includes("/login")
    ) {
      return true;
    }
    if (
      lowerText.includes("log in with instagram") ||
      lowerText.includes("войти через instagram") ||
      lowerText.includes("enter the 6-digit code") ||
      lowerText.includes("двухфакторная аутентификация") ||
      lowerText.includes("подтвердите, что это вы")
    ) {
      return true;
    }
    return false;
  }

  function looksLikeRestrictionOrChallenge(url, bodyText = "") {
    const lowerUrl = (url || "").toLowerCase();
    const lowerText = (bodyText || "").toLowerCase();
    const urlSignals = ["/challenge", "/checkpoint", "/two_factor", "/suspended", "/disabled"];
    if (urlSignals.some((s) => lowerUrl.includes(s))) {
      return "Обнаружена проверка безопасности / 2FA или чекпоинт Meta";
    }
    const textSignals = [
      "try again later",
      "повторите попытку позже",
      "we restrict certain activity",
      "ограничиваем определенные действия",
      "ограничиваем определённые действия",
      "action blocked",
      "действие заблокировано",
      "confirm you're human",
      "подтвердите, что вы человек",
      "suspicious",
      "подозрительн",
    ];
    if (textSignals.some((s) => lowerText.includes(s))) {
      return "Обнаружено ограничение активности или предупреждение безопасности Meta";
    }
    return null;
  }

  function disableAutoPublishCircuitBreaker(reason) {
    const state = store.readState();
    let changed = false;
    if (state.settings.autoPublish) {
      state.settings.autoPublish = false;
      changed = true;
    }
    if (state.settings.autoReply) {
      state.settings.autoReply = false;
      changed = true;
    }
    if (changed) {
      store.writeState(state);
      store.addLog(`Автопубликация и автоответы поставлены на паузу: ${reason}`, "warn");
    }
  }

  function notifyAuthIssue(platform, reason, tripBreaker = false) {
    if (tripBreaker) {
      disableAutoPublishCircuitBreaker(reason);
    }
    store.setSessionStatus(platform, "needs_relogin", reason);
    store.addLog(`[${platform}] Требуется внимание / пауза: ${reason}`, "warn");
    const notif = store.createNotification({
      type: "auth_required",
      platform,
      priority: "high",
      title: `Пауза безопасности: ${platform === "instagram" ? "Instagram" : "Threads"}`,
      body: `${reason}. Откройте раздел Playwright, проверьте вручную и выдержите паузу до 24 ч.`,
    });
    if (notif && onAuthRequired) {
      onAuthRequired(notif);
    }
  }

  function checkPublishRateLimits(platform, { isManual = false } = {}) {
    const state = store.readState();
    const now = Date.now();
    const recent = state.posts
      .filter((p) => p.platform === platform && p.status === "published" && p.publishedAt)
      .map((p) => new Date(p.publishedAt).getTime())
      .filter((ts) => !Number.isNaN(ts))
      .sort((a, b) => b - a);

    const memLast = lastPublishedMsByPlatform.get(platform);
    const latestTs = Math.max(recent[0] || 0, memLast || 0);

    if (latestTs > 0) {
      if (!isManual && now - latestTs < MIN_POST_COOLDOWN_MS) {
        const waitMin = Math.ceil((MIN_POST_COOLDOWN_MS - (now - latestTs)) / 60000);
        return `Защита от бана: пауза между постами 3 ч. Следующая публикация через ~${waitMin} мин.`;
      }
      if (isManual && now - latestTs < 2 * 60 * 1000) {
        const waitSec = Math.ceil((2 * 60 * 1000 - (now - latestTs)) / 1000);
        return `Подождите ~${waitSec} сек. перед повторной ручной публикацией.`;
      }
    }

    const todayKey = bishkekDateKey(now);
    let todayCount = recent.filter((ts) => bishkekDateKey(ts) === todayKey).length;
    if (
      memLast &&
      bishkekDateKey(memLast) === todayKey &&
      !recent.some((ts) => Math.abs(ts - memLast) < 120_000)
    ) {
      todayCount += 1;
    }
    const maxToday = isManual ? MAX_POSTS_PER_DAY + 1 : MAX_POSTS_PER_DAY;
    if (todayCount >= maxToday) {
      return `Защита от бана: достигнут лимит ${maxToday} публикации за сегодня для ${platform}.`;
    }
    return null;
  }

  async function openManualLogin(platform) {
    if (busy) {
      throw new Error("Playwright сейчас занят другой операцией. Подождите пару секунд.");
    }
    busy = true;
    let context = null;
    try {
      const targetUrl =
        platform === "instagram"
          ? "https://www.instagram.com/accounts/login/"
          : "https://www.threads.com/login";
      store.addLog(`[${platform}] Открыто окно Chrome для ручного входа.`);
      context = await ensureContext(platform);
      const page = await getActivePage(platform);
      await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});

      // Keep window open until user signs in or closes it (max 5 minutes)
      let loggedIn = false;
      const deadline = Date.now() + 5 * 60 * 1000;
      while (Date.now() < deadline && !page.isClosed()) {
        const url = page.url();
        const isStillLogin =
          url.includes("/accounts/login") ||
          url.includes("/login") ||
          url.includes("/challenge") ||
          url.includes("/checkpoint") ||
          url.includes("/two_factor");

        if (!isStillLogin && (url.includes("instagram.com") || isThreadsUrl(url))) {
          const hasAuthCookie = (await context.cookies()).some(
            (c) => c.name === "sessionid" && c.value.length > 5
          );
          if (hasAuthCookie) {
            loggedIn = true;
            break;
          }
        }
        await page.waitForTimeout(2000);
      }

      if (loggedIn) {
        store.setSessionStatus(platform, "logged_in", "Сессия сохранена и активна");
        store.addLog(`[${platform}] Вход выполнен, сессия сохранена.`, "info");
        await humanDelay(page, 1400, 2200).catch(() => {});
        return { ok: true, status: "logged_in" };
      } else {
        store.addLog(`[${platform}] Окно входа закрыто до подтверждения сессии.`, "warn");
        return { ok: false, status: "unknown" };
      }
    } finally {
      // Keep Chrome persistently open between operations
      busy = false;
    }
  }

  async function checkSession(platform) {
    if (busy) {
      return { ok: false, message: "Playwright сейчас занят" };
    }
    busy = true;
    let context = null;
    try {
      const targetUrl =
        platform === "instagram"
          ? "https://www.instagram.com/"
          : "https://www.threads.com/";
      context = await ensureContext(platform);
      const page = await getActivePage(platform);
      await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 25000 });
      await humanDelay(page, 3000, 4600);

      const cookies = await context.cookies();
      const hasSessionCookie = cookies.some(
        (c) => c.name === "sessionid" && c.value.length > 5
      );
      const url = page.url();
      const text = await page.locator("body").innerText().catch(() => "");

      const challenge = looksLikeRestrictionOrChallenge(url, text);
      if (challenge) {
        notifyAuthIssue(platform, challenge, true);
        return { ok: false, status: "needs_relogin", reason: challenge };
      }

      if (!hasSessionCookie || looksLikeAuthPage(url, text)) {
        const reason = "Сессия не найдена или истекла";
        notifyAuthIssue(platform, reason, false);
        return { ok: false, status: "needs_relogin", reason };
      }

      store.setSessionStatus(platform, "logged_in", "Сессия активна");
      store.addLog(`[${platform}] Проверка сессии: вход активен.`);
      return { ok: true, status: "logged_in" };
    } catch (err) {
      const msg = stripAnsi(err instanceof Error ? err.message : String(err));
      store.addLog(`[${platform}] Ошибка проверки сессии: ${msg}`, "error");
      return { ok: false, status: "error", message: msg };
    } finally {
      // Keep Chrome persistently open between operations
      busy = false;
    }
  }

  async function publishPost(post, { isManual = false } = {}) {
    if (busy) {
      return { ok: false, message: "Playwright сейчас занят другой операцией" };
    }

    if (publishedIdsInMemory.has(post.id)) {
      return {
        ok: false,
        rateLimited: true,
        message: "Пост уже опубликован в этой сессии (защита от дубля).",
      };
    }

    // Hard safety rate limits checked BEFORE launching Chrome
    const limitError = checkPublishRateLimits(post.platform, { isManual });
    if (limitError) {
      const nowMs = Date.now();
      const prevLog = lastRateLimitLogMs.get(post.platform) || 0;
      if (nowMs - prevLog >= 15 * 60 * 1000) {
        lastRateLimitLogMs.set(post.platform, nowMs);
        store.addLog(`[${post.platform}] ${limitError}`, "warn");
      }
      return { ok: false, rateLimited: true, message: limitError };
    }

    busy = true;
    let context = null;
    const tempFiles = [];

    try {
      store.addLog(`[${post.platform}] Начало безопасной публикации: «${post.title}»`);
      context = await ensureContext(post.platform);
      const page = await getActivePage(post.platform);

      const baseUrl =
        post.platform === "instagram"
          ? "https://www.instagram.com/"
          : "https://www.threads.com/";
      await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
      await humanDelay(page, 3200, 5200);

      const cookies = await context.cookies();
      const hasSession = cookies.some((c) => c.name === "sessionid" && c.value.length > 5);
      const bodyText = await page.locator("body").innerText().catch(() => "");

      const challenge = looksLikeRestrictionOrChallenge(page.url(), bodyText);
      if (challenge) {
        notifyAuthIssue(post.platform, challenge, true);
        return { ok: false, authRequired: true, message: challenge };
      }

      if (!hasSession || looksLikeAuthPage(page.url(), bodyText)) {
        const reason = "Для публикации требуется повторный вход или 2FA";
        notifyAuthIssue(post.platform, reason, true);
        return { ok: false, authRequired: true, message: reason };
      }

      // Resolve media files (local uploads or download remote Supabase/web media URLs)
      const localFiles = [];
      for (const m of post.media || []) {
        if (m.source === "upload" && m.filename) {
          const full = path.join(store.mediaDir, m.filename);
          if (fs.existsSync(full)) {
            localFiles.push(full);
            continue;
          }
        }
        if (m.url?.startsWith("http")) {
          const downloaded = await downloadToTemp(m.url, store.mediaDir);
          tempFiles.push(downloaded);
          localFiles.push(downloaded);
        }
      }

      if (post.platform === "threads") {
        // Open composer on modern threads.com (RU/EN) if editor is not already visible
        const existingEditor = page.locator('[role="dialog"] [contenteditable="true"], [contenteditable="true"]').last();
        const editorAlreadyOpen = await existingEditor.isVisible().catch(() => false);
        if (!editorAlreadyOpen) {
          const composeCandidates = [
            page.locator('div[role="button"]:has-text("Что нового")').first(),
            page.locator('div[role="button"]:has-text("What\'s new")').first(),
            page.locator('span:has-text("Что нового")').first(),
            page.locator('span:has-text("What\'s new")').first(),
            page.locator('svg[aria-label="Создать"]').first(),
            page.locator('svg[aria-label="Create"]').first(),
            page.locator('[aria-label*="Создать"]').first(),
            page.locator('[aria-label*="Create"]').first(),
            page.locator('[aria-label*="Новая ветка"]').first(),
            page.locator('[aria-label*="New thread"]').first(),
            page.locator('button:has-text("Новая ветка")').first(),
            page.locator('button:has-text("New thread")').first(),
            page.locator('div[role="button"]:has-text("Начать ветку")').first(),
            page.locator('div[role="button"]:has-text("Start a thread")').first(),
          ];
          let clicked = false;
          for (const loc of composeCandidates) {
            if (await loc.isVisible().catch(() => false)) {
              await loc.click({ timeout: 8000 });
              clicked = true;
              break;
            }
          }
          if (!clicked) {
            // Wait briefly for the page UI to finish rendering and try one combined locator
            const fallbackBtn = page
              .locator('div[role="button"]:has-text("Что нового"), div[role="button"]:has-text("What\'s new"), svg[aria-label="Создать"], svg[aria-label="Create"], [aria-label*="Создать"], [aria-label*="Create"], button:has-text("Новая ветка"), button:has-text("New thread")')
              .first();
            await fallbackBtn.click({ timeout: 15000 });
          }
          await humanDelay(page, 1400, 2600);
        }

        const editor = page.locator('[role="dialog"] [contenteditable="true"], [contenteditable="true"]').last();
        await editor.waitFor({ state: "visible", timeout: 12000 });
        await humanType(page, editor, post.caption);

        // Add Threads topic ("Добавить тему" / "Add a topic") — non-fatal if UI differs
        const threadTopic = String(post.topic || buildDefaultTopic(post) || "").trim();
        if (threadTopic) {
          try {
            const topicInputLoc = page
              .locator(
                '[role="dialog"] input[placeholder*="тем" i], [role="dialog"] input[placeholder*="topic" i], [role="dialog"] input[aria-label*="тем" i], [role="dialog"] input[aria-label*="topic" i], input[placeholder*="тем" i], input[placeholder*="topic" i]'
              )
              .first();
            let topicInputVisible = await topicInputLoc.isVisible().catch(() => false);
            if (!topicInputVisible) {
              const topicTriggers = [
                page.locator('[role="dialog"] div[role="button"]:has-text("Добавить тему")').first(),
                page.locator('[role="dialog"] div[role="button"]:has-text("Add a topic")').first(),
                page.locator('[role="dialog"] span:has-text("Добавить тему")').first(),
                page.locator('[role="dialog"] span:has-text("Add a topic")').first(),
                page.locator('[role="dialog"] div[role="button"]:has-text("Отметить тему")').first(),
                page.locator('[role="dialog"] div[role="button"]:has-text("Отметить сообщество")').first(),
                page.locator('[role="dialog"] [aria-label*="Добавить тему" i]').first(),
                page.locator('[role="dialog"] [aria-label*="Add a topic" i]').first(),
              ];
              for (const trig of topicTriggers) {
                if (await trig.isVisible().catch(() => false)) {
                  await trig.click({ timeout: 5000 }).catch(() => {});
                  await humanDelay(page, 500, 900);
                  break;
                }
              }
              topicInputVisible = await topicInputLoc.isVisible().catch(() => false);
            }

            if (topicInputVisible) {
              await topicInputLoc.click({ timeout: 5000 }).catch(() => {});
              await page.keyboard.type(threadTopic, { delay: randInt(35, 75) });
              await humanDelay(page, 800, 1300);

              const optionsLoc = page.locator(
                '[role="option"], [role="listbox"] div[role="button"], [role="menu"] div[role="button"]'
              );
              const optCount = await optionsLoc.count().catch(() => 0);
              if (optCount > 0) {
                let pickedIdx = -1;
                const lowerTopic = threadTopic.toLowerCase();
                for (let oi = 0; oi < Math.min(optCount, 8); oi++) {
                  const optText = (await optionsLoc.nth(oi).innerText().catch(() => ""))
                    .replace(/\s+/g, " ")
                    .trim()
                    .toLowerCase();
                  if (optText === lowerTopic || optText.startsWith(lowerTopic)) {
                    pickedIdx = oi;
                    break;
                  }
                }
                const chosen = optionsLoc.nth(pickedIdx >= 0 ? pickedIdx : 0);
                if (await chosen.isVisible().catch(() => false)) {
                  await chosen.click({ timeout: 5000 }).catch(() => {});
                } else {
                  await page.keyboard.press("Enter").catch(() => {});
                }
              } else {
                await page.keyboard.press("Enter").catch(() => {});
              }
              await humanDelay(page, 400, 700);
              store.addLog(`[threads] Добавлена тема поста: «${threadTopic}».`, "info");
            } else {
              store.addLog(
                "[threads] Поле темы не найдено в редакторе, публикуем без темы.",
                "info"
              );
            }
          } catch (topicErr) {
            const tMsg = stripAnsi(topicErr instanceof Error ? topicErr.message : String(topicErr));
            store.addLog(`[threads] Не удалось указать тему «${threadTopic}»: ${tMsg}`, "warn");
          }
        }

        if (localFiles.length > 0) {
          const fileInput = page.locator('[role="dialog"] input[type="file"], input[type="file"]').last();
          await fileInput.setInputFiles(localFiles);
          await humanDelay(page, 2800, 4600);
        }

        const threadReplyText = String(post.threadReply || "").trim();
        let attachedInComposer = false;
        let publishedUrl = page.url();
        const editorsLoc = page.locator('[role="dialog"] [contenteditable="true"], [contenteditable="true"]');

        const waitForSecondEditor = async (timeoutMs = 4000) => {
          const deadline = Date.now() + timeoutMs;
          while (Date.now() < deadline) {
            const count = await editorsLoc.count().catch(() => 0);
            if (count >= 2) return true;
            await page.waitForTimeout(250);
          }
          return false;
        };

        if (threadReplyText) {
          await humanDelay(page, 900, 1700);

          // Layer 1: Real Playwright click on in-composer "Add to thread" / "Дополнить ветку"
          const addToThreadTriggers = [
            page.locator('[role="dialog"] div[role="button"]:has-text("Добавить в ветку")').first(),
            page.locator('[role="dialog"] div[role="button"]:has-text("Дополнить ветку")').first(),
            page.locator('[role="dialog"] div[role="button"]:has-text("Дополните ветку")').first(),
            page.locator('[role="dialog"] div[role="button"]:has-text("Add to thread")').first(),
            page.locator('[role="dialog"] span:has-text("Добавить в ветку")').first(),
            page.locator('[role="dialog"] span:has-text("Дополнить ветку")').first(),
            page.locator('[role="dialog"] span:has-text("Дополните ветку")').first(),
            page.locator('[role="dialog"] span:has-text("Add to thread")').first(),
            page.locator('[role="dialog"] [aria-label*="Добавить в ветку" i]').first(),
            page.locator('[role="dialog"] [aria-label*="Дополнить ветку" i]').first(),
            page.locator('[role="dialog"] [aria-label*="Add to thread" i]').first(),
          ];
          let addClicked = false;
          for (const trig of addToThreadTriggers) {
            if (await trig.isVisible().catch(() => false)) {
              await trig.click({ timeout: 5000 }).catch(() => {});
              addClicked = true;
              break;
            }
          }

          if (addClicked && (await waitForSecondEditor(4000))) {
            await humanType(page, editorsLoc.last(), threadReplyText);
            await humanDelay(page, 1000, 1800);
            attachedInComposer = true;
            store.addLog("[threads] Добавлено дополнение ветки в редакторе (2-й пост).", "info");
          }

          // Layer 2: Native Threads Web shortcut (triple Enter)
          if (!attachedInComposer) {
            await editor.click({ timeout: 5000 }).catch(() => {});
            await page.keyboard.press("Control+End").catch(() => {});
            for (let k = 0; k < 3; k++) {
              await page.keyboard.press("Enter").catch(() => {});
              await page.waitForTimeout(180);
            }
            await page.waitForTimeout(1200);
            if (await waitForSecondEditor(2500)) {
              await humanType(page, editorsLoc.last(), threadReplyText);
              await humanDelay(page, 1000, 1800);
              attachedInComposer = true;
              store.addLog("[threads] Добавлено дополнение ветки через 3×Enter (2-й пост).", "info");
            } else {
              // Clean up the 3 trailing newlines from Post #1
              for (let k = 0; k < 3; k++) {
                await page.keyboard.press("Backspace").catch(() => {});
                await page.waitForTimeout(120);
              }
              const diagLabels = await page.evaluate(() => {
                const dialog = document.querySelector('[role="dialog"]') || document;
                const labels = [];
                for (const el of dialog.querySelectorAll('button, div[role="button"]')) {
                  const rect = el.getBoundingClientRect();
                  if (rect.width <= 0 || rect.height <= 0) continue;
                  const t = String(el.getAttribute("aria-label") || el.textContent || "")
                    .replace(/\s+/g, " ")
                    .trim();
                  if (t && t.length <= 36 && !labels.includes(t)) labels.push(t);
                  if (labels.length >= 12) break;
                }
                return labels;
              }).catch(() => []);
              store.addLog(
                `[threads] В редакторе не найден слот 2-го поста (${diagLabels.join(" | ")}) — добавим ответом сразу после публикации.`,
                "warn"
              );
            }
          }
        }

        const postBtn = page
          .locator('[role="dialog"] div[role="button"]:has-text("Опубликовать"), [role="dialog"] div[role="button"]:has-text("Post"), [role="dialog"] button:has-text("Опубликовать"), [role="dialog"] button:has-text("Post"), div[role="button"]:has-text("Опубликовать"), div[role="button"]:has-text("Post")')
          .last();
        await humanDelay(page, 900, 1700);
        await postBtn.click({ timeout: 10000 });
        await humanDelay(page, 4500, 6800);

        const postBody = await page.locator("body").innerText().catch(() => "");
        const postChallenge = looksLikeRestrictionOrChallenge(page.url(), postBody);
        if (postChallenge) {
          notifyAuthIssue("threads", postChallenge, true);
          return { ok: false, authRequired: true, message: postChallenge };
        }

        publishedUrl = page.url();

        // Capture real post URL from the Threads "Посмотреть" / "View" toast immediately after publishing
        let toastMatchedPath = null;
        try {
          const toastLink = page.locator('a[href*="/@kido_desk/post/"]').first();
          if (await toastLink.isVisible({ timeout: 3500 }).catch(() => false)) {
            const rawHref = (await toastLink.getAttribute("href").catch(() => "")) || "";
            const tm = rawHref.match(/(\/@kido_desk\/post\/[^\/?#]+)/i);
            if (tm) {
              toastMatchedPath = tm[1];
              publishedUrl = `https://www.threads.com${toastMatchedPath}`;
            }
          }
        } catch {
          // Will resolve from profile below
        }

        const needsProfileLookup =
          (threadReplyText && !attachedInComposer) ||
          !publishedUrl.includes("/@kido_desk/post/");

        // Layer 3: Capture real post URL + guaranteed modal self-reply with verification
        if (needsProfileLookup) {
          try {
            let matchedPath = toastMatchedPath;
            if (!matchedPath) {
              const sample = String(post.caption || "")
                .toLowerCase()
                .replace(/\s+/g, " ")
                .trim()
                .slice(0, 28);

              await page.goto("https://www.threads.com/@kido_desk", {
                waitUntil: "domcontentloaded",
                timeout: 30000,
              });
              await page
                .locator('[data-pressable-container="true"] a[href*="/@kido_desk/post/"]')
                .first()
                .waitFor({ state: "visible", timeout: 10000 })
                .catch(() => {});
              await humanDelay(page, 2200, 3400);

              matchedPath = await page.evaluate((needle) => {
                const cards = Array.from(document.querySelectorAll('[data-pressable-container="true"]'));
                let freshFallback = null;
                for (const el of cards) {
                  const link = el.querySelector('a[href^="/@kido_desk/post/"]');
                  if (!link) continue;
                  const href = link.getAttribute("href") || "";
                  const m = href.match(/^(\/@kido_desk\/post\/[^\/?#]+)/);
                  if (!m) continue;
                  const txt = String(el.innerText || "").toLowerCase().replace(/\s+/g, " ").trim();
                  if (needle && txt.includes(needle)) {
                    return m[1];
                  }
                  if (
                    !freshFallback &&
                    !/закрепл|pinned/i.test(txt) &&
                    /\b(\d+\s*(сек|мин)|just now|now|[1-3]m|s)\b/i.test(txt)
                  ) {
                    freshFallback = m[1];
                  }
                }
                return freshFallback;
              }, sample);
            }

            if (matchedPath) {
              const fullPostUrl = `https://www.threads.com${matchedPath}`;
              publishedUrl = fullPostUrl;

              if (threadReplyText && !attachedInComposer) {
                await page.goto(fullPostUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
                await page
                  .locator('[data-pressable-container="true"]')
                  .first()
                  .waitFor({ state: "visible", timeout: 8000 })
                  .catch(() => {});
                await humanDelay(page, 2200, 3400);
                publishedUrl = page.url().includes("/@kido_desk/post/") ? page.url() : fullPostUrl;

                const replyNeedle = threadReplyText
                  .toLowerCase()
                  .replace(/\s+/g, " ")
                  .trim()
                  .slice(0, 22);

                const checkSelfReplyExists = async () =>
                  page.evaluate(
                    ({ parentPath, needle }) => {
                      let boundaryEl = null;
                      for (const el of Array.from(document.querySelectorAll("h1,h2,h3,span,div"))) {
                        if (el.children.length > 0) continue;
                        const t = (el.textContent || "").trim();
                        if (t === "Связанные ветки" || t === "Related threads") {
                          boundaryEl = el;
                          break;
                        }
                      }
                      const containers = Array.from(
                        document.querySelectorAll('[data-pressable-container="true"]')
                      );
                      let sawParent = false;
                      for (const el of containers) {
                        if (
                          boundaryEl &&
                          (boundaryEl.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
                        ) {
                          break;
                        }
                        if (el.querySelector(`a[href^="${parentPath}"]`)) {
                          sawParent = true;
                          continue;
                        }
                        if (sawParent && el.querySelector('a[href^="/@kido_desk/post/"]')) {
                          return true;
                        }
                        if (sawParent && needle) {
                          const txt = String(el.innerText || "")
                            .toLowerCase()
                            .replace(/\s+/g, " ");
                          if (txt.includes(needle) && !el.querySelector('[contenteditable="true"]')) {
                            return true;
                          }
                        }
                      }
                      return false;
                    },
                    { parentPath: matchedPath, needle: replyNeedle }
                  );

                const alreadyHasSelfReply = await checkSelfReplyExists();

                if (!alreadyHasSelfReply) {
                  // Primary path: ALWAYS try opening the standard [role="dialog"] reply modal (guaranteed "Опубликовать"/"Post" button)
                  const dialogEditor = page.locator('[role="dialog"] [contenteditable="true"]').last();
                  let dialogOpen = await dialogEditor.isVisible().catch(() => false);

                  if (!dialogOpen) {
                    const parentCard = page
                      .locator(`[data-pressable-container="true"]:has(a[href^="${matchedPath}"])`)
                      .first();
                    const modalTriggers = [
                      parentCard.locator('div[role="button"]:has(title:text-is("Ответ"))').first(),
                      parentCard.locator('div[role="button"]:has(title:text-is("Reply"))').first(),
                      parentCard.locator('svg[aria-label="Ответ"]').first(),
                      parentCard.locator('svg[aria-label="Reply"]').first(),
                      parentCard.locator('[aria-label="Ответ"]').first(),
                      parentCard.locator('[aria-label="Reply"]').first(),
                    ];
                    for (const trig of modalTriggers) {
                      if (await trig.isVisible().catch(() => false)) {
                        await trig.click({ timeout: 6000 }).catch(() => {});
                        dialogOpen = await dialogEditor.isVisible({ timeout: 5000 }).catch(() => false);
                        if (dialogOpen) break;
                      }
                    }
                  }

                  if (!dialogOpen) {
                    // Try clicking Expand (↗) icon in inline reply bar to pop open the modal dialog
                    const expandTriggers = [
                      page.locator('svg[aria-label*="Развернуть" i]').first(),
                      page.locator('svg[aria-label*="Expand" i]').first(),
                      page.locator('[aria-label*="Развернуть" i]').first(),
                      page.locator('[aria-label*="Expand" i]').first(),
                    ];
                    for (const trig of expandTriggers) {
                      if (await trig.isVisible().catch(() => false)) {
                        await trig.click({ timeout: 5000 }).catch(() => {});
                        dialogOpen = await dialogEditor.isVisible({ timeout: 4000 }).catch(() => false);
                        if (dialogOpen) break;
                      }
                    }
                  }

                  if (dialogOpen) {
                    await humanType(page, dialogEditor, threadReplyText);
                    await humanDelay(page, 900, 1700);
                    const modalSubmitBtn = page
                      .locator(
                        '[role="dialog"] div[role="button"]:has-text("Опубликовать"), [role="dialog"] div[role="button"]:has-text("Post"), [role="dialog"] button:has-text("Опубликовать"), [role="dialog"] button:has-text("Post")'
                      )
                      .last();
                    await modalSubmitBtn.click({ timeout: 10000 });
                    await page
                      .locator('[role="dialog"]')
                      .first()
                      .waitFor({ state: "hidden", timeout: 9000 })
                      .catch(() => {});
                    await humanDelay(page, 2500, 4000);
                  } else {
                    // Last-resort inline fallback (only if modal failed to open)
                    const inlineEditor = page.locator('[contenteditable="true"]').last();
                    if (await inlineEditor.isVisible().catch(() => false)) {
                      await humanType(page, inlineEditor, threadReplyText);
                      await humanDelay(page, 900, 1600);
                      const clickedInline = await inlineEditor
                        .evaluate((ed) => {
                          const re = /^(опубликовать|post|отправить|send|ответ|reply)$/i;
                          let node = ed.parentElement;
                          for (let depth = 0; depth < 6 && node; depth++) {
                            const btns = Array.from(
                              node.querySelectorAll('button, div[role="button"]')
                            );
                            for (const b of btns) {
                              if (b.getAttribute("aria-disabled") === "true") continue;
                              const rect = b.getBoundingClientRect();
                              if (rect.width <= 0 || rect.height <= 0) continue;
                              const txt = String(b.textContent || "").trim();
                              const aria = String(b.getAttribute("aria-label") || "").trim();
                              if (
                                (re.test(txt) || re.test(aria)) &&
                                !/гиф|gif|стикер|sticker|разверн|expand|медиа|media/i.test(aria)
                              ) {
                                b.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
                                return true;
                              }
                            }
                            node = node.parentElement;
                          }
                          return false;
                        })
                        .catch(() => false);
                      if (!clickedInline) {
                        await page.keyboard.press("Control+Enter").catch(() => {});
                        await page.waitForTimeout(350);
                        await page.keyboard.press("Meta+Enter").catch(() => {});
                      }
                      await humanDelay(page, 3500, 5000);
                    }
                  }

                  // VERIFY the 2nd branch actually posted
                  await page.goto(fullPostUrl, { waitUntil: "domcontentloaded", timeout: 25000 }).catch(() => {});
                  await page
                    .locator('[data-pressable-container="true"]')
                    .first()
                    .waitFor({ state: "visible", timeout: 8000 })
                    .catch(() => {});
                  await humanDelay(page, 1800, 2800);

                  const afterReplyText = await page.locator("body").innerText().catch(() => "");
                  const replyChallenge = looksLikeRestrictionOrChallenge(page.url(), afterReplyText);
                  if (replyChallenge) {
                    notifyAuthIssue("threads", replyChallenge, true);
                  } else if (await checkSelfReplyExists()) {
                    store.addLog(
                      `[threads] Дополнение ветки подтверждено и опубликовано под постом (${matchedPath}).`,
                      "info"
                    );
                  } else {
                    store.addLog(
                      `[threads] Дополнение ветки НЕ подтверждено под постом ${matchedPath} (кнопка отправки не сработала).`,
                      "warn"
                    );
                  }
                }
              }
            } else if (threadReplyText && !attachedInComposer) {
              store.addLog(
                "[threads] Свежий пост не найден в профиле @kido_desk для дополнения ветки.",
                "warn"
              );
            }

            await page
              .goto("https://www.threads.com/", { waitUntil: "domcontentloaded", timeout: 25000 })
              .catch(() => {});
          } catch (replyErr) {
            const replyErrMsg = stripAnsi(replyErr instanceof Error ? replyErr.message : String(replyErr));
            store.addLog(`[threads] Ошибка дополнения ветки после публикации: ${replyErrMsg}`, "warn");
          }
        }

        publishedIdsInMemory.add(post.id);
        lastPublishedMsByPlatform.set("threads", Date.now());
        store.addLog(`[threads] Опубликовано: «${post.title}»`, "info");
        return { ok: true, publishedUrl };
      }

      // Instagram flow
      if (localFiles.length === 0) {
        return {
          ok: false,
          message: "Для публикации в Instagram нужно прикрепить фото или видео Reels.",
        };
      }

      const createBtn = page
        .locator('a:has-text("Create"), a:has-text("Создать"), [aria-label*="New post"], [aria-label*="Новая публикация"], svg[aria-label*="Создать"], svg[aria-label*="New post"]')
        .first();
      await createBtn.click({ timeout: 12000 });
      await humanDelay(page, 1700, 2900);

      const fileInput = page.locator('input[type="file"]').first();
      await fileInput.setInputFiles(localFiles);
      await humanDelay(page, 3000, 4800);

      for (let step = 0; step < 2; step++) {
        const nextBtn = page
          .locator('div[role="button"]:has-text("Next"), button:has-text("Next"), div[role="button"]:has-text("Далее"), button:has-text("Далее")')
          .first();
        if (await nextBtn.isVisible().catch(() => false)) {
          await nextBtn.click();
          await humanDelay(page, 1600, 2800);
        }
      }

      const captionBox = page.locator('[aria-label*="caption"], [aria-label*="подпись"], [contenteditable="true"]').first();
      await humanType(page, captionBox, post.caption);

      const shareBtn = page
        .locator('div[role="button"]:has-text("Share"), button:has-text("Share"), div[role="button"]:has-text("Поделиться"), button:has-text("Поделиться")')
        .first();
      await humanDelay(page, 1000, 2000);
      await shareBtn.click({ timeout: 10000 });
      await humanDelay(page, 5800, 8200);

      const postBody = await page.locator("body").innerText().catch(() => "");
      const postChallenge = looksLikeRestrictionOrChallenge(page.url(), postBody);
      if (postChallenge) {
        notifyAuthIssue("instagram", postChallenge, true);
        return { ok: false, authRequired: true, message: postChallenge };
      }

      publishedIdsInMemory.add(post.id);
      lastPublishedMsByPlatform.set("instagram", Date.now());
      store.addLog(`[instagram] Опубликовано: «${post.title}»`, "info");
      return { ok: true, publishedUrl: page.url() };
    } catch (err) {
      const msg = stripAnsi(err instanceof Error ? err.message : String(err));
      store.addLog(`[${post.platform}] Ошибка публикации «${post.title}»: ${msg}`, "error");
      return { ok: false, message: msg };
    } finally {
      for (const f of tempFiles) {
        fs.rmSync(f, { force: true });
      }
      // Keep Chrome persistently open on home feed between publications
      busy = false;
    }
  }

  async function syncStats({ isManual = false } = {}) {
    if (busy) return { ok: false, message: "Playwright сейчас занят" };
    const state = store.readState();

    // Enforce cooldown to prevent aggressive scraping
    const cooldownMs = isManual ? 2 * 60 * 1000 : 3 * 60 * 60 * 1000;
    if (state.settings.lastStatsSync) {
      const elapsed = Date.now() - new Date(state.settings.lastStatsSync).getTime();
      if (!Number.isNaN(elapsed) && elapsed < cooldownMs) {
        const waitMin = Math.ceil((cooldownMs - elapsed) / 60000);
        const msg = `Защита аккаунта: повторный сбор статистики доступен через ~${waitMin} мин.`;
        store.addLog(msg, "warn");
        return { ok: false, rateLimited: true, message: msg };
      }
    }

    busy = true;
    let updated = 0;
    let backfilled = 0;
    let followers = state.playwrightState?.threads?.accountStats?.followers ?? 0;

    try {
      const page = await getActivePage("threads");

      // Step 1: Open @kido_desk profile, scrape followers + up to 20 recent posts to backfill missing URLs & likes/comments
      await page.goto("https://www.threads.com/@kido_desk", {
        waitUntil: "domcontentloaded",
        timeout: 30000,
      });
      await page
        .locator('[data-pressable-container="true"] a[href*="/@kido_desk/post/"]')
        .first()
        .waitFor({ state: "visible", timeout: 10000 })
        .catch(() => {});
      await humanDelay(page, 2400, 3800);

      const profileBody = await page.locator("body").innerText().catch(() => "");
      const profileChallenge = looksLikeRestrictionOrChallenge(page.url(), profileBody);
      if (profileChallenge) {
        notifyAuthIssue("threads", profileChallenge, true);
        return { ok: false, authRequired: true, message: profileChallenge };
      }
      if (looksLikeAuthPage(page.url(), profileBody)) {
        const reason = "Сессия сброшена при сборе статистики";
        notifyAuthIssue("threads", reason, true);
        return { ok: false, authRequired: true, message: reason };
      }

      const followersMatch = profileBody.match(
        /([\d\s\u00a0.,]+(?:тыс\.?|млн\.?|k|m)?)\s*(?:подписчик\w*|followers?)/i
      );
      if (followersMatch) {
        followers = parseCompactNumber(followersMatch[1]);
      }

      const scrapeProfileCards = async () =>
        page.evaluate(() => {
          function parseNum(raw) {
            const text = String(raw || "").trim().toLowerCase().replace(/\u00a0/g, " ");
            if (!text) return 0;
            const m = text.match(/(\d+(?:[.,]\d+)?)\s*(тыс|k|млн|m)?/i);
            if (!m) return 0;
            let num = parseFloat(m[1].replace(",", "."));
            if (!Number.isFinite(num)) return 0;
            const u = (m[2] || "").toLowerCase();
            if (u === "тыс" || u === "k") num *= 1000;
            else if (u === "млн" || u === "m") num *= 1000000;
            return Math.round(num);
          }

          const likeRe = /(нравится|like)/i;
          const notLikeRe = /(коммент|comment|ответ|reply|репост|repost|поделиться|share)/i;
          const replyRe = /^(ответ|ответить|комментировать|комментар|reply|replies|comment)/i;
          const repostRe = /^(репост|сделать репост|repost|reposts)/i;
          const out = [];
          const seen = new Set();
          for (const el of Array.from(document.querySelectorAll('[data-pressable-container="true"]'))) {
            const a = el.querySelector('a[href*="/@kido_desk/post/"]');
            if (!a) continue;
            const href = a.getAttribute("href") || "";
            const m = href.match(/^(\/@kido_desk\/post\/[^\/?#]+)/i);
            if (!m || seen.has(m[1])) continue;
            seen.add(m[1]);
            const textSnippet = String(el.innerText || "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 260);
            let likes = 0;
            let comments = 0;
            let reposts = 0;
            for (const btn of Array.from(el.querySelectorAll('div[role="button"], button'))) {
              const labels = [
                btn.getAttribute("aria-label") || "",
                ...Array.from(btn.querySelectorAll("title")).map((t) => t.textContent || ""),
                ...Array.from(btn.querySelectorAll("svg[aria-label]")).map((s) => s.getAttribute("aria-label") || ""),
              ]
                .map((x) => x.trim())
                .filter(Boolean);
              if (labels.some((l) => replyRe.test(l))) {
                comments = Math.max(comments, parseNum(btn.textContent || ""));
              } else if (labels.some((l) => repostRe.test(l))) {
                reposts = Math.max(reposts, parseNum(btn.textContent || ""));
              } else if (labels.some((l) => likeRe.test(l) && !notLikeRe.test(l))) {
                likes = Math.max(likes, parseNum(btn.textContent || ""));
              }
            }
            out.push({ url: m[1], textSnippet, likes, comments, reposts });
            if (out.length >= 24) break;
          }
          return out;
        });

      const scrapedMap = new Map();
      const mergeCards = (cards) => {
        for (const c of cards) {
          if (!scrapedMap.has(c.url)) scrapedMap.set(c.url, c);
        }
      };
      mergeCards(await scrapeProfileCards());
      for (let s = 0; s < 4 && scrapedMap.size < 24; s++) {
        await page.mouse.wheel(0, randInt(600, 900)).catch(() => {});
        await humanDelay(page, 1200, 2000);
        mergeCards(await scrapeProfileCards());
      }
      const scrapedPosts = Array.from(scrapedMap.values());

      // Match scraped profile posts to local published Threads posts (backfilling missing publishedUrl)
      const norm = (str) => String(str || "").toLowerCase().replace(/\s+/g, " ").trim();
      const curState = store.readState();
      const matchedPostIds = [];
      const pushedPosts = [];

      for (const post of curState.posts) {
        if (post.platform !== "threads" || post.status !== "published") continue;
        const existingPathMatch = String(post.publishedUrl || "").match(/(\/@kido_desk\/post\/[^\/?#]+)/i);
        const capNeedle = norm(post.caption).slice(0, 26);
        const hookNeedle = norm(post.hook).slice(0, 26);

        let match = null;
        if (existingPathMatch) {
          match = scrapedPosts.find((sp) => sp.url.toLowerCase() === existingPathMatch[1].toLowerCase()) || null;
        }
        if (!match && (capNeedle.length >= 10 || hookNeedle.length >= 10)) {
          match =
            scrapedPosts.find(
              (sp) =>
                (capNeedle.length >= 10 && sp.textSnippet.includes(capNeedle)) ||
                (hookNeedle.length >= 10 && sp.textSnippet.includes(hookNeedle))
            ) || null;
        }

        if (match) {
          const fullUrl = `https://www.threads.com${match.url}`;
          if (!existingPathMatch) backfilled++;
          post.publishedUrl = fullUrl;
          post.metrics = {
            ...(post.metrics || {}),
            likes: Math.max(Number(post.metrics?.likes || 0), match.likes),
            comments: Math.max(Number(post.metrics?.comments || 0), match.comments),
            updatedAt: new Date().toISOString(),
          };
          post.updatedAt = new Date().toISOString();
          matchedPostIds.push(post.id);
          pushedPosts.push({ ...post });
        }
      }
      if (pushedPosts.length > 0) {
        store.writeState(curState);
        for (const p of pushedPosts) {
          await Promise.resolve(onPostUpdated?.(p)).catch(() => {});
        }
      }

      // Step 2: Open up to MAX_STATS_POSTS_PER_RUN newest published posts with real post URLs to capture exact views/likes/comments
      const latestState = store.readState();
      const targets = latestState.posts
        .filter(
          (p) =>
            p.platform === "threads" &&
            p.status === "published" &&
            typeof p.publishedUrl === "string" &&
            p.publishedUrl.includes("/@kido_desk/post/")
        )
        .sort((a, b) => (b.publishedAt || "").localeCompare(a.publishedAt || ""))
        .slice(0, MAX_STATS_POSTS_PER_RUN);

      for (let i = 0; i < targets.length; i++) {
        const post = targets[i];
        if (i > 0) await humanDelay(page, 3000, 5200);
        try {
          await page.goto(post.publishedUrl, { waitUntil: "domcontentloaded", timeout: 25000 });
          await page
            .locator('[data-pressable-container="true"]')
            .first()
            .waitFor({ state: "visible", timeout: 8000 })
            .catch(() => {});
          await humanDelay(page, 2000, 3200);

          const text = await page.locator("body").innerText().catch(() => "");
          const challenge = looksLikeRestrictionOrChallenge(page.url(), text);
          if (challenge) {
            notifyAuthIssue("threads", challenge, true);
            break;
          }
          if (looksLikeAuthPage(page.url(), text)) {
            notifyAuthIssue("threads", "Сессия сброшена при сборе статистики", true);
            break;
          }

          const viewMatch = text.match(/([\d\s\u00a0.,]+(?:тыс\.?|млн\.?|k|m)?)\s*(?:просмотр\w*|views?)/i);
          const cardStats = await page
            .evaluate((targetUrl) => {
              function parseNum(raw) {
                const t = String(raw || "").trim().toLowerCase().replace(/\u00a0/g, " ");
                if (!t) return 0;
                const m = t.match(/(\d+(?:[.,]\d+)?)\s*(тыс|k|млн|m)?/i);
                if (!m) return 0;
                let num = parseFloat(m[1].replace(",", "."));
                if (!Number.isFinite(num)) return 0;
                const u = (m[2] || "").toLowerCase();
                if (u === "тыс" || u === "k") num *= 1000;
                else if (u === "млн" || u === "m") num *= 1000000;
                return Math.round(num);
              }
              const pathM = String(targetUrl || "").match(/(\/@kido_desk\/post\/[^\/?#]+)/i);
              const pathKey = pathM ? pathM[1] : "";
              const containers = Array.from(document.querySelectorAll('[data-pressable-container="true"]'));
              const el =
                (pathKey && containers.find((c) => c.querySelector(`a[href^="${pathKey}"]`))) ||
                containers[0];
              if (!el) return { likes: 0, comments: 0, views: 0 };

              const likeRe = /(нравится|like)/i;
              const notLikeRe = /(коммент|comment|ответ|reply|репост|repost|поделиться|share)/i;
              const replyRe = /^(ответ|ответить|комментировать|комментар|reply|replies|comment)/i;
              let likes = 0;
              let comments = 0;
              for (const btn of Array.from(el.querySelectorAll('div[role="button"], button'))) {
                const labels = [
                  btn.getAttribute("aria-label") || "",
                  ...Array.from(btn.querySelectorAll("title")).map((t) => t.textContent || ""),
                  ...Array.from(btn.querySelectorAll("svg[aria-label]")).map((s) => s.getAttribute("aria-label") || ""),
                ]
                  .map((x) => x.trim())
                  .filter(Boolean);
                if (labels.some((l) => replyRe.test(l))) {
                  comments = Math.max(comments, parseNum(btn.textContent || ""));
                } else if (labels.some((l) => likeRe.test(l) && !notLikeRe.test(l))) {
                  likes = Math.max(likes, parseNum(btn.textContent || ""));
                }
              }
              const vm = String(el.innerText || "").match(
                /([\d\s\u00a0.,]+(?:тыс\.?|млн\.?|k|m)?)\s*(?:просмотр\w*|views?)/i
              );
              const views = vm ? parseNum(vm[1]) : 0;
              return { likes, comments, views };
            }, post.publishedUrl)
            .catch(() => ({ likes: 0, comments: 0, views: 0 }));

          const viewsVal = Math.max(
            viewMatch ? parseCompactNumber(viewMatch[1]) : 0,
            cardStats.views || 0
          );

          const current = store.readState();
          const target = current.posts.find((x) => x.id === post.id);
          if (target) {
            target.metrics = {
              ...(target.metrics || {}),
              views: viewsVal || Number(target.metrics?.views || 0),
              likes: Math.max(Number(target.metrics?.likes || 0), cardStats.likes || 0),
              comments: Math.max(Number(target.metrics?.comments || 0), cardStats.comments || 0),
              updatedAt: new Date().toISOString(),
            };
            target.updatedAt = new Date().toISOString();
            store.writeState(current);
            // CRITICAL: persist metrics to Supabase so pullState() never resets them back to 0!
            await Promise.resolve(onPostUpdated?.(target)).catch(() => {});
            updated++;
          }
        } catch {
          // Skip single failed post
        }
      }

      await page.goto("https://www.threads.com/", { waitUntil: "domcontentloaded", timeout: 25000 }).catch(() => {});

      // Step 3: Aggregate accountStats across all published Threads posts
      const finalState = store.readState();
      const pubThreads = finalState.posts.filter((p) => p.platform === "threads" && p.status === "published");
      const totalViews = pubThreads.reduce((s, p) => s + Number(p.metrics?.views || 0), 0);
      const totalLikes = pubThreads.reduce((s, p) => s + Number(p.metrics?.likes || 0), 0);
      const totalComments = pubThreads.reduce((s, p) => s + Number(p.metrics?.comments || 0), 0);
      const postsWithViews = pubThreads.filter((p) => Number(p.metrics?.views || 0) > 0).length;
      const avgViews = postsWithViews > 0 ? Math.round(totalViews / postsWithViews) : 0;
      const topPost = [...pubThreads].sort(
        (a, b) => Number(b.metrics?.views || 0) - Number(a.metrics?.views || 0)
      )[0];

      const accountStats = {
        username: "kido_desk",
        followers,
        postsAnalyzed: pubThreads.length,
        totalViews,
        totalLikes,
        totalComments,
        avgViews,
        topPostTitle: topPost?.title || "",
        topPostViews: Number(topPost?.metrics?.views || 0),
        topPostUrl: topPost?.publishedUrl || null,
        syncedAt: new Date().toISOString(),
      };

      finalState.playwrightState.threads = {
        ...(finalState.playwrightState.threads || {}),
        accountStats,
      };
      finalState.settings.lastStatsSync = accountStats.syncedAt;
      store.writeState(finalState);

      const summaryMsg = `Статистика обновлена: постов=${updated}${backfilled ? ` (восстановлено ссылок: ${backfilled})` : ""}, подписчиков=${followers}, просмотров=${totalViews}, лайков=${totalLikes}, комментов=${totalComments}.`;
      store.addLog(`[threads] ${summaryMsg}`, "info");
      return { ok: true, updated, backfilled, accountStats, message: summaryMsg };
    } finally {
      // Keep Chrome persistently open between operations
      busy = false;
    }
  }

  async function processAutoReplies({ maxToSend = 1, isManual = false } = {}) {
    if (busy) {
      return { ok: false, busy: true, message: "Playwright сейчас занят" };
    }

    const state = store.readState();
    const { apiKey } = resolveDeepseekConfig(state.settings);
    if (!apiKey) {
      state.settings.lastCommentCheck = new Date().toISOString();
      store.writeState(state);
      store.addLog("[threads] Автоответ пропущен: не задан DeepSeek API ключ.", "warn");
      return { ok: false, message: "Не задан DeepSeek API ключ" };
    }

    const todayKey = bishkekDateKey(Date.now());
    if (autoCheckDayKey !== todayKey) {
      autoCheckDayKey = todayKey;
      autoChecksToday = 0;
    }
    if (!isManual && autoChecksToday >= MAX_AUTO_CHECKS_PER_DAY) {
      const msg = `Защита от бана: дневной лимит автопроверок комментариев (${MAX_AUTO_CHECKS_PER_DAY}) достигнут. Продолжим завтра.`;
      return { ok: true, rateLimited: true, replied: 0, message: msg };
    }

    const sentLastHour = store.countRepliesLastHour();
    const hourlyLimit = Math.max(1, Number(state.settings.maxRepliesPerHour || 6));
    const maxPerPost = Math.max(1, Number(state.settings.maxRepliesPerPost ?? 10));
    if (sentLastHour >= hourlyLimit) {
      const msg = `Лимит автоответов в час (${hourlyLimit}) достигнут. Следующая проверка позже.`;
      store.addLog(`[threads] ${msg}`, "info");
      return { ok: true, rateLimited: true, replied: 0, message: msg };
    }

    busy = true;
    if (!isManual) autoChecksToday++;
    let replied = 0;
    let checked = 0;
    try {
      const page = await getActivePage("threads");

      // Natural SPA navigation to profile (light scroll + click profile link) instead of cold reload
      let navigatedSpa = false;
      if (isThreadsUrl(page.url())) {
        await page.mouse.wheel(0, randInt(120, 260)).catch(() => {});
        await humanDelay(page, 900, 1800);
        const profileLink = page.locator('a[href="/@kido_desk"]').first();
        if (await profileLink.isVisible().catch(() => false)) {
          const box = await profileLink.boundingBox().catch(() => null);
          if (box && box.width > 0 && box.height > 0) {
            await page.mouse
              .move(box.x + box.width * 0.5, box.y + box.height * 0.5, { steps: randInt(7, 14) })
              .catch(() => {});
            await humanDelay(page, 180, 400);
          }
          await profileLink.click({ timeout: 8000 }).catch(() => {});
          await humanDelay(page, 2600, 4200);
          if (page.url().toLowerCase().includes("/@kido_desk")) {
            navigatedSpa = true;
          }
        }
      }

      if (!navigatedSpa) {
        await page.goto("https://www.threads.com/@kido_desk", {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await humanDelay(page, 3200, 4800);
      }

      // Wait for profile posts to mount BEFORE scrolling (keeps newest post #1 in DOM)
      await page
        .locator('[data-pressable-container="true"] a[href*="/@kido_desk/post/"]')
        .first()
        .waitFor({ state: "visible", timeout: 10000 })
        .catch(() => {});

      const cookies = await page.context().cookies();
      const hasSession = cookies.some((c) => c.name === "sessionid" && c.value.length > 5);
      const bodyText = await page.locator("body").innerText().catch(() => "");

      const challenge = looksLikeRestrictionOrChallenge(page.url(), bodyText);
      if (challenge) {
        notifyAuthIssue("threads", challenge, true);
        return { ok: false, authRequired: true, message: challenge };
      }
      if (!hasSession || looksLikeAuthPage(page.url(), bodyText)) {
        const reason = "Сессия Threads истекла при проверке комментариев";
        notifyAuthIssue("threads", reason, false);
        return { ok: false, authRequired: true, message: reason };
      }

      // 1. Collect @kido_desk's latest posts AND their comment counts directly from the profile page
      const scrapeProfilePosts = async () =>
        page.evaluate(() => {
          function parseAbbrevCount(raw) {
            const text = String(raw || "").trim().toLowerCase();
            if (!text) return 0;
            const m = text.match(/(\d+(?:[.,]\d+)?)\s*(тыс|k|млн|m)?/i);
            if (!m) return 0;
            let num = parseFloat(m[1].replace(",", "."));
            if (!Number.isFinite(num)) return 0;
            const unit = (m[2] || "").toLowerCase();
            if (unit === "тыс" || unit === "k") num *= 1000;
            else if (unit === "млн" || unit === "m") num *= 1000000;
            return Math.round(num);
          }

          const replyPattern = /^(ответ|ответить|комментировать|комментар|reply|replies|comment)/i;
          const containers = Array.from(
            document.querySelectorAll('[data-pressable-container="true"]')
          );
          const seen = new Set();
          const list = [];
          for (const el of containers) {
            const a = el.querySelector('a[href*="/@kido_desk/post/"]');
            if (!a) continue;
            const href = a.getAttribute("href") || "";
            const m = href.match(/^(\/@kido_desk\/post\/[^\/?#]+)/i);
            if (!m || seen.has(m[1])) continue;
            seen.add(m[1]);

            let replyCount = 0;
            let replyBtnFound = false;
            const buttons = Array.from(el.querySelectorAll('div[role="button"], button'));
            for (const btn of buttons) {
              const titleMatch = Array.from(btn.querySelectorAll("title")).some((t) =>
                replyPattern.test((t.textContent || "").trim())
              );
              const svgAriaMatch = Array.from(btn.querySelectorAll("svg[aria-label]")).some((s) =>
                replyPattern.test((s.getAttribute("aria-label") || "").trim())
              );
              const btnAriaMatch = replyPattern.test((btn.getAttribute("aria-label") || "").trim());

              if (titleMatch || svgAriaMatch || btnAriaMatch) {
                replyBtnFound = true;
                replyCount = parseAbbrevCount(btn.textContent || "");
                break;
              }
            }
            list.push({ url: m[1], replyCount, replyBtnFound });
            if (list.length >= 8) break;
          }
          return list;
        });

      let recentPosts = await scrapeProfilePosts();
      if (recentPosts.length < 6) {
        await page.mouse.wheel(0, randInt(280, 440)).catch(() => {});
        await humanDelay(page, 1400, 2400);
        const extraPosts = await scrapeProfilePosts();
        const existingUrls = new Set(recentPosts.map((p) => p.url));
        for (const p of extraPosts) {
          if (!existingUrls.has(p.url)) {
            recentPosts.push(p);
            existingUrls.add(p.url);
            if (recentPosts.length >= 8) break;
          }
        }
      }

      // 2. Smart post selection (manual ignores cache & tops up; auto keeps anti-ban guards)
      let skippedLimit = 0;
      let skippedZero = 0;
      let skippedCached = 0;
      const anyReplyBtnFound = recentPosts.some((p) => p.replyBtnFound);
      const nowMs = Date.now();
      const changedPosts = [];
      let maxPostsToOpen = isManual ? 4 : 2;

      if (isManual) {
        for (const item of recentPosts) {
          if (store.countRepliesForPost(item.url) >= maxPerPost) {
            skippedLimit++;
            continue;
          }
          if (item.replyCount > 0) {
            changedPosts.push(item);
          } else {
            skippedZero++;
          }
        }
        // Always inspect at least top 3 newest non-capped posts on manual check
        if (changedPosts.length < 3) {
          const picked = new Set(changedPosts.map((p) => p.url));
          for (const item of recentPosts) {
            if (changedPosts.length >= 3) break;
            if (picked.has(item.url)) continue;
            if (store.countRepliesForPost(item.url) >= maxPerPost) continue;
            changedPosts.push(item);
            picked.add(item.url);
          }
        }
      } else if (anyReplyBtnFound) {
        for (const item of recentPosts) {
          if (item.replyCount === 0) {
            skippedZero++;
            continue;
          }
          if (store.countRepliesForPost(item.url) >= maxPerPost) {
            skippedLimit++;
            continue;
          }
          const prev = lastSeenReplyCountByPost.get(item.url);
          if (
            prev &&
            prev.count === item.replyCount &&
            prev.fullyHandled &&
            nowMs - (prev.checkedAt || 0) < 3 * 60 * 60 * 1000
          ) {
            skippedCached++;
            continue;
          }
          changedPosts.push(item);
        }
      } else {
        // Fallback when Threads changed reply SVG markup: check top 2 newest non-capped posts not checked in last 40m
        for (const item of recentPosts) {
          if (store.countRepliesForPost(item.url) >= maxPerPost) {
            skippedLimit++;
            continue;
          }
          const prev = lastSeenReplyCountByPost.get(item.url);
          if (prev && nowMs - (prev.checkedAt || 0) < 40 * 60 * 1000) {
            skippedCached++;
            continue;
          }
          changedPosts.push(item);
        }
      }

      const postsToOpen = changedPosts.slice(0, maxPostsToOpen);
      const remainingChangedPosts = Math.max(0, changedPosts.length - postsToOpen.length);

      store.addLog(
        `[threads] Профиль @kido_desk: постов=${recentPosts.length}, открываем=${postsToOpen.length} (лимит=${skippedLimit}, без комм=${skippedZero}, без изм=${skippedCached}).`,
        "info"
      );

      if (postsToOpen.length === 0 && skippedLimit > 0) {
        const homeLinkEmpty = page.locator('a[href="/"]').first();
        if (await homeLinkEmpty.isVisible().catch(() => false)) {
          await homeLinkEmpty.click({ timeout: 5000 }).catch(() => {});
          await humanDelay(page, 800, 1400);
        } else {
          await page.goto("https://www.threads.com/", { waitUntil: "domcontentloaded", timeout: 25000 }).catch(() => {});
        }
        const limitState = store.readState();
        limitState.settings.lastCommentCheck = new Date().toISOString();
        store.writeState(limitState);
        const limitMsg = `Все найденные посты с комментариями уже достигли лимита ответов (${maxPerPost} на пост).`;
        store.addLog(`[threads] ${limitMsg}`, "info");
        return { ok: true, replied: 0, drafted: 0, checked: 0, hasMorePending: false, message: limitMsg };
      }

      const discovered = [];
      const scannedPostCounts = new Map();
      for (let pIdx = 0; pIdx < postsToOpen.length; pIdx++) {
        const { url: parentPostUrl, replyCount } = postsToOpen[pIdx];
        if (pIdx > 0) {
          await humanDelay(page, 4000, 8500);
        }

        scannedPostCounts.set(parentPostUrl, replyCount);
        try {
          await page.goto(`https://www.threads.com${parentPostUrl}`, {
            waitUntil: "domcontentloaded",
            timeout: 30000,
          });
          await page
            .locator('[data-pressable-container="true"]')
            .first()
            .waitFor({ state: "visible", timeout: 8000 })
            .catch(() => {});
          await humanDelay(page, 2400, 3800);
          await page.mouse.wheel(0, randInt(240, 420)).catch(() => {});
          await humanDelay(page, 900, 1600);

          const threadText = await page.locator("body").innerText().catch(() => "");
          const innerChallenge = looksLikeRestrictionOrChallenge(page.url(), threadText);
          if (innerChallenge) {
            notifyAuthIssue("threads", innerChallenge, true);
            break;
          }

          const threadItems = await page.evaluate(() => {
            function findBoundaryEl() {
              const all = Array.from(document.querySelectorAll("h1,h2,h3,span,div"));
              for (const el of all) {
                if (el.children.length > 0) continue;
                const t = (el.textContent || "").trim();
                if (t === "Связанные ветки" || t === "Related threads") {
                  return el;
                }
              }
              return null;
            }

            function cleanContainerText(raw, author) {
              const lines = String(raw || "")
                .split(/\r?\n/)
                .map((s) => s.trim())
                .filter(Boolean);
              const cleaned = [];
              for (const line of lines) {
                if (line.toLowerCase() === String(author || "").toLowerCase()) continue;
                if (
                  line === "Ветка" ||
                  line === "Перевести" ||
                  line === "Translate" ||
                  line === "Автор" ||
                  line === "Author" ||
                  line === "Ответов пока нет" ||
                  line === "No replies yet" ||
                  line === "Подписаться" ||
                  line === "Follow" ||
                  line === "Ответ" ||
                  line === "Reply" ||
                  line.startsWith("Ответьте ") ||
                  line.startsWith("Reply to ")
                ) {
                  continue;
                }
                if (/^\d+\s*(мин|ч|дн|сек|нед|m|h|d|w)\.?$/i.test(line)) continue;
                if (/^\d{1,2}\.\d{2}\.\d{4}$/.test(line)) continue;
                if (/^\d[\d\s\u00a0]*просмотр/i.test(line)) continue;
                if (/^\d+$/.test(line)) continue;
                cleaned.push(line);
              }
              return cleaned.join("\n").trim().slice(0, 600);
            }

            const boundaryEl = findBoundaryEl();
            const containers = Array.from(
              document.querySelectorAll('[data-pressable-container="true"]')
            );
            const entries = [];
            const seen = new Set();

            for (const el of containers) {
              if (
                boundaryEl &&
                (boundaryEl.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
              ) {
                break;
              }
              const link = el.querySelector('a[href*="/post/"]');
              if (!link) continue;
              const href = link.getAttribute("href") || "";
              const m = href.match(/^(\/@([^\/]+)\/post\/[^\/?#]+)/);
              if (!m || seen.has(m[1])) continue;
              seen.add(m[1]);
              const postUrl = m[1];
              const author = m[2];
              const cleanText = cleanContainerText(el.innerText || "", author);
              entries.push({ postUrl, author, cleanText });
            }
            return entries;
          });

          if (threadItems.length === 0) continue;
          const parentPostText = threadItems[0]?.cleanText || "";

          for (let idx = 1; idx < threadItems.length; idx++) {
            const c = threadItems[idx];
            if (!c.cleanText) continue;
            if (c.author.toLowerCase() === "kido_desk") continue;
            checked++;
            const nextIsOwn =
              idx + 1 < threadItems.length &&
              threadItems[idx + 1].author.toLowerCase() === "kido_desk";
            discovered.push({
              postUrl: c.postUrl,
              parentPostUrl,
              parentPostText,
              author: c.author,
              commentText: c.cleanText,
              alreadyFollowedByOwn: nextIsOwn,
            });
          }
        } catch (err) {
          const msg = stripAnsi(err instanceof Error ? err.message : String(err));
          store.addLog(`[threads] Не удалось прочитать пост ${parentPostUrl}: ${msg}`, "warn");
        }
      }

      const candidates = [];
      for (const item of discovered) {
        const key = `${item.postUrl}::${item.author}`;
        if (store.hasHandledOrPendingComment(key)) continue;
        if (item.alreadyFollowedByOwn) {
          store.recordRepliedComment({
            id: key,
            postUrl: item.postUrl,
            parentPostUrl: item.parentPostUrl,
            author: item.author,
            commentText: item.commentText.slice(0, 240),
            replyText: "(пропущено: уже отвечено ранее)",
          });
          continue;
        }
        candidates.push(item);
      }

      const freshSettingsCheck = store.readState().settings;
      const requireApproval = freshSettingsCheck.requireReplyApproval !== false;

      if (requireApproval) {
        const draftLimit = Math.max(maxToSend, 5);
        const draftTargets = candidates.slice(0, draftLimit);
        const remainingAfterDraft = Math.max(0, candidates.length - draftTargets.length);
        const pendingParentsAfterDraft = new Set(
          candidates.slice(draftLimit).map((c) => c.parentPostUrl)
        );
        let drafted = 0;

        for (const item of draftTargets) {
          const key = `${item.postUrl}::${item.author}`;
          if (store.countRepliesForPost(item.parentPostUrl) >= maxPerPost) {
            store.recordRepliedComment({
              id: key,
              postUrl: item.postUrl,
              parentPostUrl: item.parentPostUrl,
              author: item.author,
              commentText: item.commentText.slice(0, 240),
              replyText: `(пропущено: лимит ${maxPerPost} ответов на пост)`,
            });
            continue;
          }

          // Do NOT call DeepSeek yet — save tokens until the owner approves!
          store.addPendingReply({
            id: key,
            postUrl: item.postUrl,
            parentPostUrl: item.parentPostUrl,
            parentPostText: item.parentPostText.slice(0, 700),
            author: item.author,
            commentText: item.commentText.slice(0, 400),
            suggestedReply: "",
            status: "pending",
          });

          const notif = store.createNotification({
            type: "reply_approval",
            platform: "threads",
            postId: null,
            priority: "high",
            title: `Ответить на коммент @${item.author}?`,
            body: `«${item.commentText.slice(0, 140)}» — разрешить ИИ ответить или отклонить?`,
          });
          if (notif) onReplyApprovalNeeded?.(notif);
          store.addLog(
            `[threads] Новый коммент @${item.author} ждёт разрешения (токены DeepSeek не потрачены).`,
            "info"
          );
          drafted++;
        }

        for (const [parentUrl, count] of scannedPostCounts.entries()) {
          lastSeenReplyCountByPost.set(parentUrl, {
            count,
            fullyHandled: !pendingParentsAfterDraft.has(parentUrl),
            checkedAt: Date.now(),
          });
        }

        const homeLink = page.locator('a[href="/"]').first();
        if (await homeLink.isVisible().catch(() => false)) {
          await homeLink.click({ timeout: 5000 }).catch(() => {});
          await humanDelay(page, 1200, 2200);
        } else {
          await page.goto("https://www.threads.com/", { waitUntil: "domcontentloaded", timeout: 25000 }).catch(() => {});
        }

        const finalStateDraft = store.readState();
        finalStateDraft.settings.lastCommentCheck = new Date().toISOString();
        store.writeState(finalStateDraft);
        if (drafted === 0 && draftTargets.length === 0) {
          store.addLog(`[threads] Проверка комментариев: проверено ${checked}, новых без ответа не найдено.`);
        }
        return {
          ok: true,
          replied: 0,
          drafted,
          checked,
          hasMorePending: remainingAfterDraft > 0 || remainingChangedPosts > 0,
          message:
            drafted > 0
              ? `Новых комментариев на одобрение: ${drafted} (токены ИИ не потрачены).`
              : `Проверено ${checked}, новых комментариев для одобрения нет.`,
        };
      }

      const batchLimit = Math.min(maxToSend, hourlyLimit - sentLastHour);
      const targets = candidates.slice(0, batchLimit);
      const remainingCandidates = Math.max(0, candidates.length - targets.length);
      const pendingParentsAfter = new Set(
        candidates.slice(batchLimit).map((c) => c.parentPostUrl)
      );

      for (let i = 0; i < targets.length; i++) {
        const item = targets[i];
        const key = `${item.postUrl}::${item.author}`;
        try {
          if (store.countRepliesForPost(item.parentPostUrl) >= maxPerPost) {
            store.recordRepliedComment({
              id: key,
              postUrl: item.postUrl,
              parentPostUrl: item.parentPostUrl,
              author: item.author,
              commentText: item.commentText.slice(0, 240),
              replyText: `(пропущено: лимит ${maxPerPost} ответов на пост)`,
            });
            store.addLog(
              `[threads] Лимит ${maxPerPost} ответов под постом ${item.parentPostUrl} достигнут — @${item.author} пропущен.`,
              "info"
            );
            continue;
          }

          const freshSettings = store.readState().settings;
          const gen = await generateCommentReply({
            postText: item.parentPostText,
            commentAuthor: item.author,
            commentText: item.commentText,
            settings: freshSettings,
          });
          if (!gen.ok) {
            store.addLog(`[threads] DeepSeek ошибка для @${item.author}: ${gen.error}`, "error");
            continue;
          }

          const sent = await postReplyOnThreads(page, item, gen.reply);
          if (sent.challenge) {
            notifyAuthIssue("threads", sent.challenge, true);
            break;
          }
          if (sent.alreadyReplied) {
            store.recordRepliedComment({
              id: key,
              postUrl: item.postUrl,
              parentPostUrl: item.parentPostUrl,
              author: item.author,
              commentText: item.commentText.slice(0, 240),
              replyText: "(пропущено: уже отвечено ранее)",
            });
            continue;
          }

          store.recordRepliedComment({
            id: key,
            postUrl: item.postUrl,
            parentPostUrl: item.parentPostUrl,
            author: item.author,
            commentText: item.commentText.slice(0, 240),
            replyText: gen.reply,
          });
          store.addLog(`[threads] Автоответ @${item.author}: «${gen.reply.slice(0, 90)}»`, "info");
          replied++;

          if (i < targets.length - 1) {
            await humanDelay(page, 60000, 120000);
          }
        } catch (err) {
          const msg = stripAnsi(err instanceof Error ? err.message : String(err));
          store.addLog(`[threads] Не удалось ответить @${item.author}: ${msg}`, "warn");
        }
      }

      for (const [parentUrl, count] of scannedPostCounts.entries()) {
        lastSeenReplyCountByPost.set(parentUrl, {
          count,
          fullyHandled: !pendingParentsAfter.has(parentUrl),
          checkedAt: Date.now(),
        });
      }

      // Return to home feed while keeping Chrome open
      await page.goto("https://www.threads.com/", { waitUntil: "domcontentloaded", timeout: 25000 }).catch(() => {});

      const finalState = store.readState();
      finalState.settings.lastCommentCheck = new Date().toISOString();
      store.writeState(finalState);
      if (replied === 0 && targets.length === 0) {
        store.addLog(`[threads] Проверка комментариев: проверено ${checked}, новых без ответа не найдено.`);
      }
      return { ok: true, replied, checked, hasMorePending: remainingCandidates > 0 };
    } catch (err) {
      const msg = stripAnsi(err instanceof Error ? err.message : String(err));
      store.addLog(`[threads] Ошибка проверки комментариев: ${msg}`, "error");
      return { ok: false, message: msg };
    } finally {
      busy = false;
    }
  }

  async function postReplyOnThreads(page, item, replyText) {
    await page.goto(`https://www.threads.com${item.postUrl}`, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    await humanDelay(page, 2800, 4400);

    const postText = await page.locator("body").innerText().catch(() => "");
    const innerChallenge = looksLikeRestrictionOrChallenge(page.url(), postText);
    if (innerChallenge) {
      return { ok: false, challenge: innerChallenge };
    }

    // Verify before "Связанные ветки" whether @kido_desk already replied after this comment
    const alreadyRepliedHere = await page.evaluate((targetUrl) => {
      let boundaryEl = null;
      for (const el of Array.from(document.querySelectorAll("h1,h2,h3,span,div"))) {
        if (el.children.length > 0) continue;
        const t = (el.textContent || "").trim();
        if (t === "Связанные ветки" || t === "Related threads") {
          boundaryEl = el;
          break;
        }
      }
      const containers = Array.from(
        document.querySelectorAll('[data-pressable-container="true"]')
      );
      let sawTarget = false;
      for (const el of containers) {
        if (
          boundaryEl &&
          (boundaryEl.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
        ) {
          break;
        }
        if (el.querySelector(`a[href^="${targetUrl}"]`)) {
          sawTarget = true;
          continue;
        }
        if (sawTarget && el.querySelector('a[href^="/@kido_desk/post/"]')) {
          return true;
        }
      }
      return false;
    }, item.postUrl);

    if (alreadyRepliedHere) {
      return { ok: false, alreadyReplied: true };
    }

    const inlineEditor = page
      .locator('[role="dialog"] [contenteditable="true"], [contenteditable="true"]')
      .last();
    const hasVisibleEditor = await inlineEditor.isVisible().catch(() => false);

    if (!hasVisibleEditor) {
      const commentCard = page
        .locator(`[data-pressable-container="true"]:has(a[href^="${item.postUrl}"])`)
        .first();
      const replyBtn = commentCard
        .locator(
          'div[role="button"]:has(title:text-is("Ответ")), div[role="button"]:has(title:text-is("Reply")), div[role="button"]:has-text("Ответ"), div[role="button"]:has-text("Ответить"), div[role="button"]:has-text("Комментировать"), div[role="button"]:has-text("Reply"), [aria-label="Ответ"], [aria-label="Ответить"], [aria-label="Комментировать"], [aria-label="Reply"]'
        )
        .first();
      await replyBtn.click({ timeout: 10000 });
      await humanDelay(page, 1300, 2300);
    }

    const editor = page
      .locator('[role="dialog"] [contenteditable="true"], [contenteditable="true"]')
      .last();
    await editor.waitFor({ state: "visible", timeout: 10000 });
    await humanType(page, editor, replyText);

    const postBtn = page
      .locator(
        '[role="dialog"] div[role="button"]:has-text("Опубликовать"), [role="dialog"] div[role="button"]:has-text("Post"), div[role="button"]:has-text("Опубликовать"), div[role="button"]:has-text("Post"), button:has-text("Опубликовать"), button:has-text("Post"), [data-pressable-container="true"]:has([contenteditable="true"]) div[role="button"]:has(title:text-is("Ответ")), [data-pressable-container="true"]:has([contenteditable="true"]) div[role="button"]:has(title:text-is("Reply")), [data-pressable-container="true"]:has([contenteditable="true"]) div[role="button"]:has-text("Ответ")'
      )
      .last();
    await humanDelay(page, 900, 1700);
    await postBtn.click({ timeout: 10000 });
    await humanDelay(page, 4000, 6200);

    const afterText = await page.locator("body").innerText().catch(() => "");
    const afterChallenge = looksLikeRestrictionOrChallenge(page.url(), afterText);
    if (afterChallenge) {
      return { ok: false, challenge: afterChallenge };
    }
    return { ok: true };
  }

  async function sendApprovedReply(replyId) {
    const state = store.readState();
    const item = (state.pendingReplies || []).find((r) => r.id === replyId);
    if (!item) {
      return { ok: false, message: "Комментарий не найден" };
    }
    if (busy) {
      return { ok: false, busy: true, message: "Playwright сейчас занят, ответ поставлен в очередь." };
    }

    busy = true;
    try {
      let replyText = String(item.suggestedReply || "").trim();
      if (!replyText) {
        const gen = await generateCommentReply({
          postText: item.parentPostText || "",
          commentAuthor: item.author,
          commentText: item.commentText || "",
          settings: store.readState().settings,
        });
        if (!gen.ok) {
          store.updatePendingReply(replyId, { status: "failed", error: gen.error });
          store.addLog(`[threads] DeepSeek ошибка для @${item.author}: ${gen.error}`, "error");
          return { ok: false, message: gen.error };
        }
        replyText = gen.reply;
        store.updatePendingReply(replyId, { suggestedReply: replyText });
      }

      const page = await getActivePage("threads");
      const sent = await postReplyOnThreads(page, item, replyText);
      const key = `${item.postUrl}::${item.author}`;

      if (sent.challenge) {
        notifyAuthIssue("threads", sent.challenge, true);
        store.updatePendingReply(replyId, { status: "failed", error: sent.challenge });
        return { ok: false, authRequired: true, message: sent.challenge };
      }

      if (sent.alreadyReplied) {
        store.recordRepliedComment({
          id: key,
          postUrl: item.postUrl,
          parentPostUrl: item.parentPostUrl,
          author: item.author,
          commentText: item.commentText.slice(0, 240),
          replyText: "(пропущено: уже отвечено ранее)",
        });
        store.removePendingReply(replyId);
        return { ok: true, replied: 0, message: "На этот комментарий уже был ответ ранее." };
      }

      store.recordRepliedComment({
        id: key,
        postUrl: item.postUrl,
        parentPostUrl: item.parentPostUrl,
        author: item.author,
        commentText: item.commentText.slice(0, 240),
        replyText,
      });
      store.removePendingReply(replyId);
      store.addLog(`[threads] Отправлен одобренный ответ @${item.author}: «${replyText.slice(0, 90)}»`, "info");

      await page.goto("https://www.threads.com/", { waitUntil: "domcontentloaded", timeout: 25000 }).catch(() => {});
      return { ok: true, replied: 1, message: `Ответ @${item.author} отправлен в Threads!` };
    } catch (err) {
      const msg = stripAnsi(err instanceof Error ? err.message : String(err));
      store.updatePendingReply(replyId, { status: "failed", error: msg });
      store.addLog(`[threads] Не удалось отправить одобренный ответ @${item.author}: ${msg}`, "error");
      return { ok: false, message: msg };
    } finally {
      busy = false;
    }
  }

  return {
    openManualLogin,
    checkSession,
    publishPost,
    syncStats,
    processAutoReplies,
    sendApprovedReply,
    openBrowser,
    ensureContext,
    isBrowserOpen,
    closeAll,
    isBusy: () => busy,
  };
}
