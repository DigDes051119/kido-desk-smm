import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import pkg from "whatsapp-web.js";
import QRCode from "qrcode";
import { generatePartnerReply } from "./deepseek-client.mjs";
import { buildPartnerPitch, getBishkekTimeContext } from "./seed-partners.mjs";

const { Client, LocalAuth } = pkg;

const MAX_COLD_PER_DAY = 8;
const MAX_AI_REPLIES_PER_PARTNER = 8;
const DRAFT_BURST_DEBOUNCE_MS = 8_000;

const AUTO_GREETING_RE =
  /спасибо[\s,]*что\s+написали|мы\s+скоро\s+ответим|ответим\s+в\s+ближайшее\s+время|сейчас\s+не\s+в\s+сети|вне\s+рабоч|благодарим\s+за\s+обращение|чем\s+я\s+могу\s+вам\s+помочь|чем\s+могу\s+помочь|кандай\s+жардам\s+бере\s+алам|автоматическ\w*\s+сообщени|оставьте\s+ваше\s+сообщение|вас\s+приветствует|для\s+оформления\s+заказа|консультанты\s+ответят|менеджер\w*\s+ответят|наш\s+график|режим\s+работы|добро\s+пожаловать\s+в|при\s+первой\s+же\s+возможности/i;

export function isBusinessAutoGreeting(text) {
  return AUTO_GREETING_RE.test(String(text || ""));
}

function normalizeForDedupe(str) {
  return String(str || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function digitsOnly(str) {
  return String(str || "").replace(/\D+/g, "");
}

function jidToDigits(jid) {
  const raw = String(jid || "").split("@")[0].split(":")[0];
  return digitsOnly(raw);
}

function isIgnorableJid(jid) {
  if (!jid) return true;
  const lower = String(jid).toLowerCase();
  return (
    lower === "status@broadcast" ||
    lower.endsWith("@g.us") ||
    lower.endsWith("@broadcast") ||
    lower.endsWith("@newsletter")
  );
}

function findChromePath() {
  const candidates = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    path.join(process.env.LOCALAPPDATA || "", "Google\\Chrome\\Application\\chrome.exe"),
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return undefined;
}

function cleanStaleLocks(sessionDir) {
  for (const name of ["SingletonLock", "SingletonCookie", "SingletonSocket"]) {
    const file = path.join(sessionDir, name);
    try {
      if (fs.existsSync(file)) fs.rmSync(file, { force: true });
    } catch {
      // Lock is active or cannot be removed — safe to ignore
    }
  }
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

function countAiTurnsForPartner(partner) {
  return (partner?.messages || []).filter((m) => m.direction === "out" && m.by === "ai").length;
}

function hasUnansweredHumanMessage(partner) {
  if (!partner || !["replied", "sent"].includes(partner.status)) return false;
  const msgs = Array.isArray(partner.messages) ? partner.messages : [];
  if (msgs.length === 0) return false;

  const lastMsg = msgs[msgs.length - 1];
  if (lastMsg.direction !== "in") return false;

  const trailingIn = [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].direction === "in") {
      trailingIn.push(msgs[i]);
    } else {
      break;
    }
  }
  return trailingIn.some((m) => !isBusinessAutoGreeting(m.text));
}

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractMsgText(msg) {
  if (!msg || typeof msg !== "object") return "";
  if (msg.type === "revoked" || msg.type === "protocol" || msg.type === "e2e_notification" || msg.type === "notification_template" || msg.type === "gp2") {
    return "";
  }
  const clean = String(msg.body || "")
    .replace(/\u200e|\u200f/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return clean.slice(0, 1200);
}

function extractTimestampIso(msg) {
  const ts = Number(msg?.timestamp);
  if (!Number.isFinite(ts) || ts <= 0) {
    return new Date().toISOString();
  }
  const ms = ts > 1e12 ? ts : ts * 1000;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function rememberBounded(set, value, maxSize = 500) {
  if (!value) return;
  if (set.has(value)) return;
  set.add(value);
  if (set.size > maxSize) {
    const first = set.values().next().value;
    if (first !== undefined) set.delete(first);
  }
}

export function createWhatsAppEngine(store, { onNotify, onStateChanged, getSiteStats } = {}) {
  const authDataPath = path.join(store.dataDir, "wwebjs-auth");
  const sessionDir = path.join(authDataPath, "session-kido-desk");
  const lidMapPath = path.join(authDataPath, "lid-map.json");

  let client = null;
  let connectionStatus = "disconnected"; // disconnected | connecting | needs_qr | logged_in
  let qrDataUrl = null;
  let connectedPhone = null;
  let connectedName = null;
  let lastCheckedAt = null;
  let lastMessage = "Нажмите «Открыть WhatsApp (Chrome)» и отсканируйте QR-код";

  let manualDisconnect = false;
  let initializingPromise = null;
  let stateSyncTimer = null;
  let initialSyncTimer = null;
  let readyWatchdogTimer = null;
  let readyWatchdogChecks = 0;
  let reloadAttempts = 0;

  let sendBusy = false;
  let syncBusy = false;
  let batchRunning = false;
  let batchCancel = false;
  let replyCancel = false;

  const lidMap = new Map();
  const sentWaIds = new Set();
  const processedActionIds = new Set();
  const verifiedJidByPhone = new Map();
  const pendingDraftTimers = new Map();

  function loadLidMap() {
    try {
      if (!fs.existsSync(lidMapPath)) return;
      const raw = JSON.parse(fs.readFileSync(lidMapPath, "utf8"));
      if (raw && typeof raw === "object") {
        for (const [lid, phone] of Object.entries(raw)) {
          if (lid && phone) lidMap.set(String(lid), String(phone));
        }
      }
    } catch {
      // Ignore corrupt cache
    }
  }

  function saveLidMap() {
    try {
      fs.mkdirSync(authDataPath, { recursive: true });
      fs.writeFileSync(lidMapPath, JSON.stringify(Object.fromEntries(lidMap.entries()), null, 2), "utf8");
    } catch {
      // Non-fatal
    }
  }

  function scheduleStateSync() {
    if (stateSyncTimer) return;
    stateSyncTimer = setTimeout(() => {
      stateSyncTimer = null;
      try {
        onStateChanged?.();
      } catch {
        // Non-fatal
      }
    }, 400);
  }

  function setStatus(status, message) {
    connectionStatus = status;
    lastCheckedAt = new Date().toISOString();
    if (message) lastMessage = message;
    store.setSessionStatus("whatsapp", status, lastMessage);
    scheduleStateSync();
  }

  function getStatus() {
    return {
      status: connectionStatus,
      qrDataUrl,
      connectedPhone,
      connectedName,
      lastCheckedAt,
      message: lastMessage,
    };
  }

  function isReady() {
    return connectionStatus === "logged_in" && Boolean(client);
  }

  function clearDraftTimer(partnerId) {
    const existing = pendingDraftTimers.get(partnerId);
    if (existing) {
      clearTimeout(existing);
      pendingDraftTimers.delete(partnerId);
    }
  }

  function findPartnerByDigits(phoneSet, partners) {
    if (!phoneSet || phoneSet.size === 0) return null;
    for (const partner of partners || []) {
      const pDigits = digitsOnly(partner?.phone || "");
      if (pDigits.length < 9) continue;
      const pTail = pDigits.slice(-9);
      for (const candidate of phoneSet) {
        if (candidate === pDigits || candidate.slice(-9) === pTail) {
          return partner;
        }
      }
    }
    return null;
  }

  async function resolvePhoneDigitsForJid(jid, contactHint = null) {
    const out = new Set();
    if (!jid || isIgnorableJid(jid)) return out;
    const s = String(jid);

    if (s.endsWith("@c.us") || s.endsWith("@s.whatsapp.net")) {
      const d = jidToDigits(s);
      if (d.length >= 9) out.add(d);
      return out;
    }

    if (s.endsWith("@lid")) {
      const lidD = jidToDigits(s);
      const cached = lidMap.get(lidD);
      if (cached && cached.length >= 9) {
        out.add(cached);
        return out;
      }

      if (client && typeof client.getContactLidAndPhone === "function") {
        try {
          const rows = await client.getContactLidAndPhone([s]);
          if (Array.isArray(rows) && rows[0]?.pn) {
            const pnDigits = jidToDigits(rows[0].pn);
            if (pnDigits.length >= 9) {
              lidMap.set(lidD, pnDigits);
              saveLidMap();
              out.add(pnDigits);
              return out;
            }
          }
        } catch {
          // Fallback to contact hint below
        }
      }

      if (contactHint) {
        try {
          const contact = await contactHint();
          const num = digitsOnly(contact?.number || "");
          if (num.length >= 9) {
            lidMap.set(lidD, num);
            saveLidMap();
            out.add(num);
          }
        } catch {
          // Ignore contact lookup failure
        }
      }
    }

    return out;
  }

  function savePartnerMessagesSorted(partnerId, nextMessages, extraPatch = {}) {
    const state = store.readState();
    if (!Array.isArray(state.partners)) state.partners = [];
    const idx = state.partners.findIndex((p) => p.id === partnerId);
    if (idx === -1) return null;

    const sorted = [...nextMessages]
      .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())
      .slice(-100);

    state.partners[idx] = {
      ...state.partners[idx],
      ...extraPatch,
      messages: sorted,
      updatedAt: new Date().toISOString(),
    };
    store.writeState(state);
    return state.partners[idx];
  }

  async function ingestWwebMessage(msg, { isHistory = false, resolvedPartner = null } = {}) {
    if (!msg || typeof msg !== "object") return null;

    const waId = msg?.id?._serialized || msg?.id?.id || "";
    if (waId && sentWaIds.has(waId)) return null;

    const peerJid = msg.fromMe ? msg.to : msg.from;
    if (isIgnorableJid(peerJid)) return null;

    const text = extractMsgText(msg);
    if (!text) return null;

    let partner = resolvedPartner;
    if (!partner) {
      const phoneSet = await resolvePhoneDigitsForJid(
        peerJid,
        !msg.fromMe && typeof msg.getContact === "function" ? () => msg.getContact() : null
      );
      partner = findPartnerByDigits(phoneSet, store.getPartners());
    }
    if (!partner) return null;

    const direction = msg.fromMe ? "out" : "in";
    const at = extractTimestampIso(msg);
    const msgMs = new Date(at).getTime();
    const normText = normalizeForDedupe(text);
    const existingMsgs = Array.isArray(partner.messages) ? partner.messages : [];

    // 1. Deduplicate by native WhatsApp message ID
    if (waId && existingMsgs.some((m) => m.waId && m.waId === waId)) {
      return null;
    }

    // 2. Deduplicate against pre-wwebjs messages stored without waId
    const isDuplicateText = existingMsgs.some((m) => {
      if (m.direction !== direction) return false;
      if (normalizeForDedupe(m.text) !== normText) return false;
      if (m.waId && waId && m.waId !== waId) return false;
      if (isHistory) return true;
      const mMs = m.at ? new Date(m.at).getTime() : 0;
      return Math.abs(msgMs - mMs) < 24 * 60 * 60 * 1000;
    });
    if (isDuplicateText) return null;

    const isAuto = direction === "in" && isBusinessAutoGreeting(text);
    const msgObj = {
      id: crypto.randomUUID(),
      ...(waId ? { waId } : {}),
      direction,
      text,
      at,
      by: direction === "in" ? "partner" : "akimkhan",
      ...(isAuto ? { isAutoGreeting: true } : {}),
    };

    const extraPatch = {};
    if (direction === "in") {
      const prevInMs = partner.lastIncomingAt ? new Date(partner.lastIncomingAt).getTime() : 0;
      if (msgMs >= prevInMs) extraPatch.lastIncomingAt = at;
      if (!isAuto && ["new", "sent"].includes(partner.status)) {
        extraPatch.status = "replied";
      }
      if (isAuto && !isHistory && partner.status === "sent") {
        extraPatch.pendingDraft = null;
      }
    } else {
      const prevOutMs = partner.lastContactedAt ? new Date(partner.lastContactedAt).getTime() : 0;
      if (msgMs >= prevOutMs) extraPatch.lastContactedAt = at;
      if (partner.status === "new") extraPatch.status = "sent";
      if (!isHistory) {
        // Akimkhan replied manually from phone/Chrome — clear stale AI draft
        extraPatch.pendingDraft = null;
        clearDraftTimer(partner.id);
      }
    }

    const updatedPartner = savePartnerMessagesSorted(
      partner.id,
      [...existingMsgs, msgObj],
      extraPatch
    );
    scheduleStateSync();
    return { partner: updatedPartner, msgObj, isAuto, direction };
  }

  async function generateDraftForPartner(partnerId, { siteStats } = {}) {
    if (replyCancel || !store.readState().settings.whatsappAutoReply) {
      return { ok: false, skipped: true };
    }
    const latest = store.getPartners().find((p) => p.id === partnerId);
    if (!latest) return { ok: false, skipped: true };
    if (!hasUnansweredHumanMessage(latest)) return { ok: false, skipped: true };
    if (latest.pendingDraft && latest.pendingDraft.status !== "rejected") {
      return { ok: false, skipped: true };
    }

    if (countAiTurnsForPartner(latest) >= MAX_AI_REPLIES_PER_PARTNER) {
      const takeoverNotif = store.createNotification({
        type: "partner_reply",
        platform: "whatsapp",
        postId: null,
        priority: "high",
        title: `Диалог с ${latest.name} требует личного участия (8+ ответов ИИ)`,
        body: "Достигнут безопасный лимит ответов в одном чате.",
      });
      if (takeoverNotif) onNotify?.(takeoverNotif);
      return { ok: false, skipped: true, reason: "partner_limit" };
    }

    let stats = siteStats;
    if (!stats || Object.keys(stats).length === 0) {
      stats = (await getSiteStats?.().catch(() => ({}))) || {};
    }

    const gen = await generatePartnerReply({
      partner: latest,
      messages: latest.messages || [],
      siteStats: stats,
      settings: store.readState().settings,
    });

    if (!gen.ok || !gen.reply) {
      store.addLog(
        `[whatsapp] DeepSeek не смог подготовить ответ для ${latest.name}: ${gen.error || "пустой ответ"}`,
        "warn"
      );
      return { ok: false, error: gen.error || "empty" };
    }

    const freshest = store.getPartners().find((p) => p.id === partnerId);
    if (!freshest || !hasUnansweredHumanMessage(freshest)) {
      return { ok: false, skipped: true };
    }

    const nowIso = new Date().toISOString();
    const pendingDraft = {
      id: crypto.randomUUID(),
      text: gen.reply,
      suggestedStatus: gen.suggestedStatus || null,
      status: "pending",
      model: gen.model || "deepseek-flash",
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    store.upsertPartner({ ...freshest, pendingDraft });
    store.addLog(
      `[whatsapp] Готовый ответ DeepSeek для ${freshest.name} ждёт твоего одобрения (ПК/Android).`,
      "info"
    );
    const draftNotif = store.createNotification({
      type: "partner_reply",
      platform: "whatsapp",
      postId: null,
      priority: "high",
      title: `Ответ для ${freshest.name} ждёт одобрения`,
      body: gen.reply.slice(0, 140),
    });
    if (draftNotif) onNotify?.(draftNotif);
    scheduleStateSync();
    return { ok: true, draft: pendingDraft };
  }

  function scheduleDraftGeneration(partnerId) {
    clearDraftTimer(partnerId);
    const timer = setTimeout(() => {
      pendingDraftTimers.delete(partnerId);
      generateDraftForPartner(partnerId).catch((err) => {
        store.addLog(`[whatsapp] Ошибка авточерновика: ${err.message}`, "warn");
      });
    }, DRAFT_BURST_DEBOUNCE_MS);
    pendingDraftTimers.set(partnerId, timer);
  }

  async function syncPartnerHistories({ runDrafts = false, siteStats = {} } = {}) {
    if (!isReady() || syncBusy) {
      return {
        matchedChats: 0,
        newReplies: 0,
        draftsCreated: 0,
      };
    }

    syncBusy = true;
    let matchedChats = 0;
    let addedMessages = 0;
    let draftsCreated = 0;

    try {
      const partners = store.getPartners();
      const chats = await client.getChats();
      const matchedPartnerIds = new Set();

      for (const chat of chats || []) {
        if (!chat || chat.isGroup) continue;
        const chatJid = chat.id?._serialized || "";
        if (isIgnorableJid(chatJid)) continue;

        const phoneSet = await resolvePhoneDigitsForJid(
          chatJid,
          typeof chat.getContact === "function" ? () => chat.getContact() : null
        );
        const partner = findPartnerByDigits(phoneSet, partners);
        if (!partner) continue;

        matchedChats++;
        matchedPartnerIds.add(partner.id);
        verifiedJidByPhone.set(digitsOnly(partner.phone), chatJid);

        try {
          const history = await chat.fetchMessages({ limit: 25 });
          for (const m of history || []) {
            const res = await ingestWwebMessage(m, {
              isHistory: true,
              resolvedPartner: store.getPartners().find((p) => p.id === partner.id) || partner,
            }).catch(() => null);
            if (res) addedMessages++;
          }
        } catch {
          // Skip transient chat fetch error
        }
      }

      if (addedMessages > 0) {
        store.addLog(
          `[whatsapp] Синхронизировано чатов из Chrome: ${matchedChats}, новых сообщений: +${addedMessages}.`,
          "info"
        );
        scheduleStateSync();
      }

      if (runDrafts) {
        replyCancel = false;
        const freshPartners = store.getPartners();
        for (const p of freshPartners) {
          if (replyCancel) break;
          if (!["sent", "replied"].includes(p.status)) continue;
          if (!hasUnansweredHumanMessage(p)) continue;
          if (p.pendingDraft && p.pendingDraft.status !== "rejected") continue;
          const gen = await generateDraftForPartner(p.id, { siteStats });
          if (gen.ok) draftsCreated++;
        }
      }

      return { matchedChats, newReplies: addedMessages, draftsCreated };
    } catch (err) {
      store.addLog(
        `[whatsapp] Ошибка синхронизации чатов Chrome: ${err instanceof Error ? err.message : String(err)}`,
        "warn"
      );
      return { matchedChats, newReplies: addedMessages, draftsCreated };
    } finally {
      syncBusy = false;
    }
  }

  function clearReadyWatchdog() {
    if (readyWatchdogTimer) {
      clearInterval(readyWatchdogTimer);
      readyWatchdogTimer = null;
    }
    readyWatchdogChecks = 0;
  }

  function startReadyWatchdog(activeClient) {
    if (readyWatchdogTimer || client !== activeClient || connectionStatus === "logged_in") return;
    readyWatchdogChecks = 0;
    let triggeredManualSync = false;
    readyWatchdogTimer = setInterval(async () => {
      if (client !== activeClient || connectionStatus === "logged_in") {
        clearReadyWatchdog();
        return;
      }
      readyWatchdogChecks++;
      const pupPage = activeClient.pupPage;
      if (!pupPage) return;

      try {
        if (!triggeredManualSync) {
          const kicked = await pupPage.evaluate(() => {
            const hasPane = Boolean(document.querySelector("#pane-side"));
            if (
              hasPane &&
              typeof window.WWebJS === "undefined" &&
              typeof window.onAppStateHasSyncedEvent === "function"
            ) {
              window.onAppStateHasSyncedEvent();
              return true;
            }
            return false;
          });
          if (kicked) {
            triggeredManualSync = true;
            store.addLog("[whatsapp] Автопробуждение синхронизации WhatsApp Chrome.", "info");
            return;
          }
        }
      } catch {
        // Ignore transient evaluate errors during navigation
      }

      if (readyWatchdogChecks >= 6) {
        clearReadyWatchdog();
        if (client === activeClient && connectionStatus !== "logged_in" && reloadAttempts < 2) {
          reloadAttempts++;
          store.addLog(
            "[whatsapp] Зависание на 100% — мягкая перезагрузка страницы WhatsApp Web...",
            "warn"
          );
          pupPage.reload({ waitUntil: "load" }).catch(() => {});
        }
      }
    }, 4_000);
  }

  async function teardownClient() {
    clearReadyWatchdog();
    if (!client) return;
    const active = client;
    client = null;
    try {
      active.removeAllListeners();
      await active.destroy();
    } catch {
      // Ignore cleanup errors
    }
  }

  async function startClientInternal() {
    manualDisconnect = false;
    if (initialSyncTimer) {
      clearTimeout(initialSyncTimer);
      initialSyncTimer = null;
    }
    await teardownClient();

    fs.mkdirSync(authDataPath, { recursive: true });
    loadLidMap();
    cleanStaleLocks(sessionDir);

    const executablePath = findChromePath();
    if (!executablePath) {
      const msg = "Не найден Google Chrome. Установите Chrome для работы WhatsApp Web.";
      setStatus("disconnected", msg);
      throw new Error(msg);
    }

    setStatus("connecting", "Запускается Google Chrome с официальным WhatsApp Web...");

    const activeClient = new Client({
      authStrategy: new LocalAuth({
        clientId: "kido-desk",
        dataPath: authDataPath,
      }),
      webVersionCache: { type: "none" },
      userAgent: false,
      authTimeoutMs: 60_000,
      puppeteer: {
        headless: false,
        executablePath,
        defaultViewport: null,
        args: [
          "--disable-blink-features=AutomationControlled",
          "--no-sandbox",
          "--disable-setuid-sandbox",
        ],
      },
    });
    client = activeClient;

    activeClient.on("qr", async (qr) => {
      if (client !== activeClient) return;
      try {
        qrDataUrl = await QRCode.toDataURL(qr, { width: 260, margin: 2 });
      } catch {
        qrDataUrl = null;
      }
      setStatus(
        "needs_qr",
        "Отсканируйте QR-код в открывшемся окне Chrome или прямо здесь (WhatsApp → Связанные устройства)."
      );
    });

    activeClient.on("loading_screen", (percent) => {
      if (client !== activeClient || connectionStatus === "logged_in") return;
      const pct = Number.isFinite(Number(percent)) ? Math.round(Number(percent)) : 0;
      setStatus("connecting", `Загрузка чатов WhatsApp (${pct}%)...`);
      if (pct >= 99) {
        startReadyWatchdog(activeClient);
      }
    });

    activeClient.on("authenticated", () => {
      if (client !== activeClient) return;
      qrDataUrl = null;
      setStatus("connecting", "Вход выполнен, загружаются чаты WhatsApp Web...");
      startReadyWatchdog(activeClient);
    });

    activeClient.on("auth_failure", (errMsg) => {
      if (client !== activeClient) return;
      qrDataUrl = null;
      setStatus(
        "needs_qr",
        `Ошибка входа WhatsApp (${String(errMsg || "auth_failure")}). Отсканируйте QR-код заново.`
      );
      store.addLog(`[whatsapp] Ошибка авторизации Chrome: ${String(errMsg || "")}`, "error");
      const notif = store.createNotification({
        type: "auth_required",
        platform: "whatsapp",
        postId: null,
        priority: "high",
        title: "WhatsApp Chrome требует повторный вход",
        body: "Откройте раздел «Партнёры» на ПК и отсканируйте QR-код.",
      });
      if (notif) onNotify?.(notif);
    });

    activeClient.on("ready", () => {
      if (client !== activeClient) return;
      clearReadyWatchdog();
      reloadAttempts = 0;
      qrDataUrl = null;
      const user = activeClient.info?.wid?.user || "";
      connectedPhone = user ? `+${user}` : null;
      connectedName = activeClient.info?.pushname || null;
      setStatus(
        "logged_in",
        connectedPhone
          ? `WhatsApp Chrome (${connectedPhone}) · real-time`
          : "WhatsApp Chrome · real-time"
      );
      store.addLog(
        `[whatsapp] Подключено через настоящий Chrome (WhatsApp Web, ${connectedPhone || "OK"}).`,
        "info"
      );

      if (initialSyncTimer) clearTimeout(initialSyncTimer);
      initialSyncTimer = setTimeout(() => {
        initialSyncTimer = null;
        syncPartnerHistories({
          runDrafts: Boolean(store.readState().settings.whatsappAutoReply),
        }).catch(() => {});
      }, 2_000);
    });

    activeClient.on("message_create", async (msg) => {
      if (client !== activeClient) return;
      const res = await ingestWwebMessage(msg, { isHistory: false }).catch(() => null);
      if (!res) return;

      if (res.direction === "in") {
        if (res.isAuto) {
          store.addLog(
            `[whatsapp] Автоприветствие WhatsApp Business у ${res.partner.name} — ждём живого менеджера.`,
            "info"
          );
        } else {
          const notif = store.createNotification({
            type: "partner_reply",
            platform: "whatsapp",
            postId: null,
            priority: "high",
            title: `Ответ от ${res.partner.name}`,
            body: `«${res.msgObj.text.slice(0, 140)}»`,
          });
          if (notif) onNotify?.(notif);

          if (store.readState().settings.whatsappAutoReply) {
            replyCancel = false;
            scheduleDraftGeneration(res.partner.id);
          }
        }
      }
    });

    activeClient.on("disconnected", (reason) => {
      if (client !== activeClient) return;
      clearReadyWatchdog();
      client = null;
      qrDataUrl = null;
      connectedPhone = null;
      connectedName = null;
      verifiedJidByPhone.clear();

      if (manualDisconnect) {
        setStatus("disconnected", "WhatsApp Chrome отключён вручную.");
        return;
      }

      const reasonStr = String(reason || "").toUpperCase();
      if (reasonStr.includes("LOGOUT") || reasonStr.includes("UNPAIRED")) {
        fs.rmSync(sessionDir, { recursive: true, force: true });
        setStatus(
          "needs_qr",
          "Сессия WhatsApp завершена на телефоне. Нажмите «Открыть WhatsApp (Chrome)»."
        );
        const notif = store.createNotification({
          type: "auth_required",
          platform: "whatsapp",
          postId: null,
          priority: "high",
          title: "WhatsApp отключён — нужен QR-код",
          body: "Откройте раздел «Партнёры» на ПК и отсканируйте QR-код заново.",
        });
        if (notif) onNotify?.(notif);
        return;
      }

      setStatus(
        "disconnected",
        "Окно WhatsApp Chrome закрыто или соединение прервано. Нажмите «Открыть WhatsApp (Chrome)»."
      );
    });

    activeClient.initialize().catch((err) => {
      if (client !== activeClient) return;
      const msg = err instanceof Error ? err.message : String(err);
      client = null;
      qrDataUrl = null;
      setStatus("disconnected", `Не удалось запустить WhatsApp Chrome: ${msg}`);
      store.addLog(`[whatsapp] Ошибка инициализации Chrome: ${msg}`, "error");
    });
  }

  async function waitForQrOrReady(timeoutMs = 18_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (connectionStatus === "logged_in" || qrDataUrl || connectionStatus === "disconnected") {
        break;
      }
      await sleep(300);
    }
  }

  async function connect({ force = false } = {}) {
    if (!force && isReady()) {
      return { ok: true, ...getStatus() };
    }
    if (!force && initializingPromise) {
      await initializingPromise.catch(() => {});
      return { ok: true, ...getStatus() };
    }
    initializingPromise = startClientInternal().finally(() => {
      initializingPromise = null;
    });
    await initializingPromise;
    return { ok: true, ...getStatus() };
  }

  async function connectIfSaved() {
    if (!fs.existsSync(sessionDir)) {
      return { ok: false, status: "disconnected", message: "Сохранённая сессия Chrome не найдена." };
    }
    return connect();
  }

  async function openWhatsApp() {
    try {
      if (isReady() && client?.pupPage) {
        await client.pupPage.bringToFront().catch(() => {});
        return { ok: true, ...getStatus() };
      }
      if (!client || connectionStatus === "disconnected") {
        await connect();
      }
      await waitForQrOrReady(18_000);
      return { ok: connectionStatus !== "disconnected", ...getStatus() };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatus("disconnected", `Ошибка запуска WhatsApp Chrome: ${msg}`);
      return { ok: false, ...getStatus() };
    }
  }

  async function checkSession() {
    return { ok: isReady(), ...getStatus() };
  }

  async function logout() {
    manualDisconnect = true;
    clearReadyWatchdog();
    reloadAttempts = 0;
    if (initialSyncTimer) {
      clearTimeout(initialSyncTimer);
      initialSyncTimer = null;
    }
    for (const id of [...pendingDraftTimers.keys()]) {
      clearDraftTimer(id);
    }

    const active = client;
    client = null;
    if (active) {
      try {
        await active.logout();
      } catch {
        // Ignore logout errors if already closed
      }
      try {
        active.removeAllListeners();
        await active.destroy();
      } catch {
        // Ignore
      }
    }

    fs.rmSync(sessionDir, { recursive: true, force: true });
    lidMap.clear();
    verifiedJidByPhone.clear();
    qrDataUrl = null;
    connectedPhone = null;
    connectedName = null;
    setStatus(
      "disconnected",
      "Вы вышли из WhatsApp Chrome. Нажмите «Открыть WhatsApp (Chrome)» для нового входа."
    );
    store.addLog("[whatsapp] Выход из сессии WhatsApp Chrome выполнен.", "info");
    return { ok: true, ...getStatus() };
  }

  async function sendMessage(partnerId, text, options = {}) {
    const partner = store.getPartners().find((item) => item.id === partnerId);
    if (!partner) return { ok: false, message: "Магазин не найден" };
    const cleanText = String(text || partner.initialPitch || "").trim();
    if (!cleanText) return { ok: false, message: "Текст сообщения пуст" };
    if (!isReady()) {
      return {
        ok: false,
        authRequired: true,
        message: "WhatsApp Chrome не подключён. Нажмите «Открыть WhatsApp (Chrome)».",
      };
    }
    if (sendBusy) {
      return { ok: false, message: "WhatsApp сейчас отправляет другое сообщение. Подождите пару секунд." };
    }

    const { by = "akimkhan", nextStatus: forcedStatus = null, clearPendingDraft = true } = options;
    const cleanPhone = digitsOnly(partner.phone || "");
    if (cleanPhone.length < 9) {
      return { ok: false, message: "Не указан корректный номер телефона" };
    }

    sendBusy = true;
    try {
      let jid = verifiedJidByPhone.get(cleanPhone) || null;
      if (!jid) {
        const numberId = await client.getNumberId(cleanPhone);
        if (!numberId?._serialized) {
          store.upsertPartner({ ...partner, status: "invalid_number" });
          store.addLog(
            `[whatsapp] ${partner.name}: номер ${partner.displayPhone || cleanPhone} не зарегистрирован в WhatsApp.`,
            "warn"
          );
          scheduleStateSync();
          return {
            ok: false,
            invalidNumber: true,
            message: `Номер ${partner.displayPhone || cleanPhone} не найден в WhatsApp.`,
          };
        }
        jid = numberId._serialized;
        verifiedJidByPhone.set(cleanPhone, jid);
      }

      // Human cadence inside real WhatsApp Web Chrome
      const chat = await client.getChatById(jid).catch(() => null);
      if (chat) {
        await chat.sendSeen().catch(() => {});
        await sleep(randInt(700, 1_500));
        await chat.sendStateTyping().catch(() => {});
      }

      const typingMs = Math.min(14_000, Math.max(2_500, cleanText.length * randInt(35, 65)));
      await sleep(typingMs);

      if (chat) {
        await chat.clearState().catch(() => {});
        await sleep(randInt(350, 800));
      }

      if (!isReady()) {
        return { ok: false, authRequired: true, message: "WhatsApp Chrome отключился перед отправкой." };
      }

      const sent = await client.sendMessage(jid, cleanText, { sendSeen: false });
      const waId = sent?.id?._serialized || sent?.id?.id || "";
      if (waId) rememberBounded(sentWaIds, waId, 500);

      clearDraftTimer(partnerId);

      const msgObj = {
        id: crypto.randomUUID(),
        ...(waId ? { waId } : {}),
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
      scheduleStateSync();
      return { ok: true, message: `Сообщение отправлено в ${partner.name}!` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      store.addLog(`[whatsapp] Ошибка отправки в ${partner.name}: ${msg}`, "error");
      return { ok: false, message: msg };
    } finally {
      sendBusy = false;
    }
  }

  function stopAiReplies() {
    replyCancel = true;
    for (const id of [...pendingDraftTimers.keys()]) {
      clearDraftTimer(id);
    }
  }

  function stopBatch() {
    batchCancel = true;
    return { ok: true };
  }

  async function startOutreachBatch({ limit = 5 } = {}) {
    if (batchRunning || sendBusy) {
      return { ok: false, message: "Рассылка или другое действие уже выполняется." };
    }
    if (!isReady()) {
      return {
        ok: false,
        authRequired: true,
        message: "Сначала подключите WhatsApp Chrome в разделе «Партнёры».",
      };
    }

    const timeCtx = getBishkekTimeContext();
    if (!timeCtx.isColdOutreachAllowed) {
      return {
        ok: false,
        message: `Сейчас в Бишкеке ${timeCtx.timeStr} — ночная защита от бана. Холодная рассылка разрешена с 09:00 до 21:30.`,
      };
    }

    const allPartners = store.getPartners();
    const sentToday = countColdOutreachToday(allPartners);
    const remainingToday = MAX_COLD_PER_DAY - sentToday;
    if (remainingToday <= 0) {
      return {
        ok: false,
        message: `Дневной лимит безопасной рассылки исчерпан (${MAX_COLD_PER_DAY} новых чатов в день). Продолжим завтра.`,
      };
    }

    const maxCount = Math.min(5, remainingToday, Math.max(1, Number(limit) || 5));
    const targets = allPartners.filter((item) => item.status === "new").slice(0, maxCount);
    if (targets.length === 0) {
      return { ok: true, started: 0, message: "Нет новых магазинов со статусом «Новый»." };
    }

    batchRunning = true;
    batchCancel = false;
    store.addLog(
      `[whatsapp] Запуск бережной рассылки на ${targets.length} магазинов (паузы 2.5–5 мин, лимит ${sentToday}/${MAX_COLD_PER_DAY}).`,
      "info"
    );
    scheduleStateSync();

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
            store.addLog("[whatsapp] Рассылка приостановлена — подключите WhatsApp Chrome.", "error");
            break;
          }
          if (!res.ok) {
            if (res.invalidNumber) {
              invalidCount++;
              if (invalidCount >= 3) {
                store.addLog("[whatsapp] Стоп-кран: 3 невалидных номера подряд.", "warn");
                break;
              }
            } else {
              consecutiveFailures++;
              if (consecutiveFailures >= 2) {
                store.addLog("[whatsapp] Стоп-кран: 2 ошибки отправки подряд.", "warn");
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
            const endAt = Date.now() + waitMs;
            while (Date.now() < endAt && !batchCancel) {
              await sleep(1_000);
            }
          }
        }
      } finally {
        batchRunning = false;
        batchCancel = false;
        store.addLog("[whatsapp] Пакетная рассылка завершена.", "info");
        scheduleStateSync();
      }
    })();

    return {
      ok: true,
      started: targets.length,
      message: `Запущена безопасная отправка на ${targets.length} магазинов (пауза 2.5–5 мин, лимит ${MAX_COLD_PER_DAY}/день).`,
    };
  }

  async function checkIncomingReplies({ autoReply = true, siteStats = {} } = {}) {
    if (!isReady()) {
      return {
        ok: false,
        authRequired: true,
        message: "WhatsApp Chrome не подключён. Нажмите «Открыть WhatsApp (Chrome)».",
      };
    }

    const stats = await syncPartnerHistories({ runDrafts: autoReply, siteStats });
    const parts = [`Синхронизировано чатов: ${stats.matchedChats}`];
    if (stats.newReplies > 0) parts.push(`новых сообщений: ${stats.newReplies}`);
    if (stats.draftsCreated > 0) parts.push(`черновиков на одобрение: ${stats.draftsCreated}`);
    return {
      ok: true,
      checked: stats.matchedChats,
      newReplies: stats.newReplies,
      draftsCreated: stats.draftsCreated,
      aiRepliesSent: 0,
      skippedAutoGreetings: 0,
      hasMoreUnanswered: false,
      message: `${parts.join(", ")}.`,
    };
  }

  async function processApprovedPartnerActions() {
    if (sendBusy || batchRunning) return { ok: false, skipped: true };
    const partners = store.getPartners();

    for (const partner of partners) {
      if (partner.pendingDraft?.status === "rejected") {
        store.upsertPartner({ ...partner, pendingDraft: null });
        store.dismissNotificationsByTitle(
          "partner_reply",
          `Ответ для ${partner.name} ждёт одобрения`
        );
        store.addLog(`[whatsapp] Черновик для ${partner.name} отклонён (с телефона/ПК).`, "info");
        scheduleStateSync();
        continue;
      }

      if (
        partner.pendingDraft?.status === "approved" &&
        partner.pendingDraft.text &&
        !processedActionIds.has(partner.pendingDraft.id)
      ) {
        if (!isReady()) return { ok: false, skipped: true, authRequired: true };
        const actionId = partner.pendingDraft.id;
        rememberBounded(processedActionIds, actionId, 300);
        const res = await sendMessage(partner.id, partner.pendingDraft.text, {
          by: "ai",
          nextStatus: partner.pendingDraft.suggestedStatus || "replied",
          clearPendingDraft: true,
        });
        if (!res.ok && res.authRequired) {
          processedActionIds.delete(actionId);
        }
        store.dismissNotificationsByTitle(
          "partner_reply",
          `Ответ для ${partner.name} ждёт одобрения`
        );
        scheduleStateSync();
        return res;
      }

      if (
        partner.pendingManualSend?.text &&
        !processedActionIds.has(partner.pendingManualSend.id)
      ) {
        if (!isReady()) return { ok: false, skipped: true, authRequired: true };
        const actionId = partner.pendingManualSend.id;
        const manualText = partner.pendingManualSend.text;
        rememberBounded(processedActionIds, actionId, 300);
        const res = await sendMessage(partner.id, manualText, {
          by: "akimkhan",
          clearPendingDraft: true,
        });
        if (res.ok || res.invalidNumber) {
          const latest = store.getPartners().find((item) => item.id === partner.id);
          if (latest && latest.pendingManualSend?.id === actionId) {
            store.upsertPartner({ ...latest, pendingManualSend: null });
          }
        } else if (res.authRequired) {
          processedActionIds.delete(actionId);
        }
        scheduleStateSync();
        return res;
      }
    }

    return { ok: true, processed: 0 };
  }

  async function reachOutToNextPartner() {
    if (sendBusy || batchRunning) return { ok: false, skipped: true, reason: "busy" };
    if (!isReady()) return { ok: false, skipped: true, reason: "disconnected" };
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
    manualDisconnect = true;
    clearReadyWatchdog();
    batchCancel = true;
    replyCancel = true;
    if (stateSyncTimer) {
      clearTimeout(stateSyncTimer);
      stateSyncTimer = null;
    }
    if (initialSyncTimer) {
      clearTimeout(initialSyncTimer);
      initialSyncTimer = null;
    }
    for (const id of [...pendingDraftTimers.keys()]) {
      clearDraftTimer(id);
    }
    await teardownClient();
  }

  return {
    connect,
    connectIfSaved,
    openWhatsApp,
    checkSession,
    logout,
    getStatus,
    sendMessage,
    startOutreachBatch,
    stopBatch,
    stopAiReplies,
    checkIncomingReplies,
    processApprovedPartnerActions,
    reachOutToNextPartner,
    isReady,
    isBrowserOpen: isReady,
    isBusy: () => sendBusy || syncBusy,
    isBatchRunning: () => batchRunning,
    close,
  };
}
