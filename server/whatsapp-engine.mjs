import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  Browsers,
  jidNormalizedUser,
} from "@whiskeysockets/baileys";
import QRCode from "qrcode";
import pino from "pino";
import { generatePartnerReply } from "./deepseek-client.mjs";
import { buildPartnerPitch, getBishkekTimeContext } from "./seed-partners.mjs";

const MAX_COLD_PER_DAY = 10;
const MAX_AI_REPLIES_PER_PARTNER = 8;
const DRAFT_BURST_DEBOUNCE_MS = 8_000;
const FALLBACK_WA_VERSION = [2, 3000, 1023223821];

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

function formatPhoneFromJid(jid) {
  const d = jidToDigits(jid);
  return d ? `+${d}` : null;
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

function unwrapMessage(message) {
  let current = message;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
    if (current.ephemeralMessage?.message) {
      current = current.ephemeralMessage.message;
      continue;
    }
    if (current.viewOnceMessage?.message) {
      current = current.viewOnceMessage.message;
      continue;
    }
    if (current.viewOnceMessageV2?.message) {
      current = current.viewOnceMessageV2.message;
      continue;
    }
    if (current.viewOnceMessageV2Extension?.message) {
      current = current.viewOnceMessageV2Extension.message;
      continue;
    }
    if (current.documentWithCaptionMessage?.message) {
      current = current.documentWithCaptionMessage.message;
      continue;
    }
    if (current.editedMessage?.message?.protocolMessage?.editedMessage) {
      current = current.editedMessage.message.protocolMessage.editedMessage;
      continue;
    }
    if (current.editedMessage?.message) {
      current = current.editedMessage.message;
      continue;
    }
    break;
  }
  return current;
}

function extractMessageText(rawMessage) {
  const m = unwrapMessage(rawMessage);
  if (!m || typeof m !== "object") return "";
  const raw =
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    m.buttonsResponseMessage?.selectedDisplayText ||
    m.listResponseMessage?.title ||
    m.templateButtonReplyMessage?.selectedDisplayText ||
    "";
  const clean = String(raw)
    .replace(/\u200e|\u200f/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return clean.slice(0, 1200);
}

function extractTimestampIso(rawMsg) {
  const ts = rawMsg?.messageTimestamp;
  let num = 0;
  if (typeof ts === "number") {
    num = ts;
  } else if (typeof ts === "bigint") {
    num = Number(ts);
  } else if (typeof ts === "string") {
    num = Number(ts);
  } else if (ts && typeof ts === "object" && typeof ts.low === "number") {
    num = typeof ts.toNumber === "function" ? ts.toNumber() : ts.low + (ts.high || 0) * 2 ** 32;
  }
  if (!Number.isFinite(num) || num <= 0) {
    return new Date().toISOString();
  }
  const ms = num > 1e12 ? num : num * 1000;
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
  const authDir = path.join(store.dataDir, "whatsapp-auth");
  const lidMapPath = path.join(authDir, "lid-map.json");
  const logger = pino({ level: "silent" });

  let sock = null;
  let connectionStatus = "disconnected"; // disconnected | connecting | needs_qr | logged_in
  let qrDataUrl = null;
  let connectedPhone = null;
  let connectedName = null;
  let lastCheckedAt = null;
  let lastMessage = "Нажмите «Подключить WhatsApp (QR)» и отсканируйте QR-код";

  let reconnectTimer = null;
  let reconnectAttempt = 0;
  let manualDisconnect = false;
  let connectingPromise = null;
  let stateSyncTimer = null;
  let historyDraftTimer = null;

  let sendBusy = false;
  let batchRunning = false;
  let batchCancel = false;
  let replyCancel = false;

  const lidMap = new Map();
  const sentWaIds = new Set();
  const processedActionIds = new Set();
  const verifiedJidByPhone = new Map();
  const lastIncomingKeyByPartner = new Map();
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
      // Ignore corrupt lid map cache
    }
  }

  function saveLidMap() {
    try {
      fs.mkdirSync(authDir, { recursive: true });
      const obj = Object.fromEntries(lidMap.entries());
      fs.writeFileSync(lidMapPath, JSON.stringify(obj, null, 2), "utf8");
    } catch {
      // Non-fatal
    }
  }

  function recordContactMapping(contact) {
    if (!contact || typeof contact !== "object") return false;
    let changed = false;
    const candidates = [contact.id, contact.lid, contact.phoneNumber, contact.jid].filter(Boolean);
    let lidDigits = "";
    let phoneDigits = "";
    for (const c of candidates) {
      const s = String(c);
      if (s.endsWith("@lid")) {
        const d = jidToDigits(s);
        if (d) lidDigits = d;
      } else if (s.endsWith("@s.whatsapp.net") || s.endsWith("@c.us")) {
        const d = jidToDigits(s);
        if (d && d.length >= 9) phoneDigits = d;
      }
    }
    if (lidDigits && phoneDigits && lidMap.get(lidDigits) !== phoneDigits) {
      lidMap.set(lidDigits, phoneDigits);
      changed = true;
    }
    return changed;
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
    return connectionStatus === "logged_in" && Boolean(sock);
  }

  async function resolvePhoneDigitsFromKey(key) {
    const out = new Set();
    if (!key || typeof key !== "object") return out;

    const candidates = [
      key.remoteJid,
      key.remoteJidAlt,
      key.participant,
      key.participantAlt,
      key.senderPn,
    ].filter(Boolean);

    for (const raw of candidates) {
      const jid = String(raw);
      if (isIgnorableJid(jid)) continue;
      if (jid.endsWith("@s.whatsapp.net") || jid.endsWith("@c.us")) {
        const d = jidToDigits(jid);
        if (d.length >= 9) out.add(d);
      } else if (jid.endsWith("@lid")) {
        const lidD = jidToDigits(jid);
        const mapped = lidMap.get(lidD);
        if (mapped && mapped.length >= 9) {
          out.add(mapped);
        } else if (sock?.signalRepository?.lidMapping?.getPNForLID) {
          try {
            const pnJid = await sock.signalRepository.lidMapping.getPNForLID(jid);
            if (pnJid) {
              const pnDigits = jidToDigits(pnJid);
              if (pnDigits.length >= 9) {
                lidMap.set(lidD, pnDigits);
                saveLidMap();
                out.add(pnDigits);
              }
            }
          } catch {
            // Ignore lookup miss
          }
        }
      }
    }

    return out;
  }

  async function findPartnerByKey(key, partners) {
    const phoneSet = await resolvePhoneDigitsFromKey(key);
    if (phoneSet.size === 0) return null;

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

  function clearDraftTimer(partnerId) {
    const existing = pendingDraftTimers.get(partnerId);
    if (existing) {
      clearTimeout(existing);
      pendingDraftTimers.delete(partnerId);
    }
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

  async function ingestMessage(rawMsg, { isHistory = false } = {}) {
    if (!rawMsg?.key || !rawMsg?.message) return null;
    if (isIgnorableJid(rawMsg.key.remoteJid)) return null;

    const waId = rawMsg.key.id || "";
    if (waId && sentWaIds.has(waId)) return null;

    const text = extractMessageText(rawMsg.message);
    if (!text) return null;

    const partner = await findPartnerByKey(rawMsg.key, store.getPartners());
    if (!partner) return null;

    const direction = rawMsg.key.fromMe ? "out" : "in";
    const at = extractTimestampIso(rawMsg);
    const msgMs = new Date(at).getTime();
    const normText = normalizeForDedupe(text);
    const existingMsgs = Array.isArray(partner.messages) ? partner.messages : [];

    // 1. Deduplicate by native WhatsApp message ID
    if (waId && existingMsgs.some((m) => m.waId && m.waId === waId)) {
      return null;
    }

    // 2. Deduplicate against pre-Baileys messages stored without waId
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
      if (msgMs >= prevInMs) {
        extraPatch.lastIncomingAt = at;
      }
      if (!isAuto && ["new", "sent"].includes(partner.status)) {
        extraPatch.status = "replied";
      }
      if (isAuto && !isHistory && partner.status === "sent") {
        extraPatch.pendingDraft = null;
      }
      if (!isHistory && rawMsg.key) {
        lastIncomingKeyByPartner.set(partner.id, rawMsg.key);
      }
    } else {
      const prevOutMs = partner.lastContactedAt ? new Date(partner.lastContactedAt).getTime() : 0;
      if (msgMs >= prevOutMs) {
        extraPatch.lastContactedAt = at;
      }
      if (partner.status === "new") {
        extraPatch.status = "sent";
      }
      if (!isHistory) {
        // User replied manually from their phone — cancel stale draft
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
    if (replyCancel || !store.readState().settings.whatsappAutoReply) return { ok: false, skipped: true };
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

    // Re-check in case user replied manually while DeepSeek was generating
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

  function teardownSocket() {
    if (!sock) return;
    try {
      sock.ev.removeAllListeners();
      sock.end(undefined);
    } catch {
      // Ignore cleanup errors
    }
    sock = null;
  }

  async function startSocketInternal() {
    manualDisconnect = false;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    teardownSocket();

    fs.mkdirSync(authDir, { recursive: true });
    loadLidMap();

    setStatus("connecting", "Подключение к WhatsApp WebSocket...");

    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    const { version } = await fetchLatestBaileysVersion().catch(() => ({
      version: FALLBACK_WA_VERSION,
    }));

    const activeSock = makeWASocket({
      version,
      auth: state,
      logger,
      browser: Browsers.windows("Chrome"),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
      connectTimeoutMs: 30_000,
      defaultQueryTimeoutMs: 30_000,
    });
    sock = activeSock;

    activeSock.ev.on("creds.update", () => {
      saveCreds().catch(() => {});
    });

    activeSock.ev.on("contacts.upsert", (contacts) => {
      let changed = false;
      for (const c of contacts || []) {
        if (recordContactMapping(c)) changed = true;
      }
      if (changed) saveLidMap();
    });

    activeSock.ev.on("contacts.update", (updates) => {
      let changed = false;
      for (const c of updates || []) {
        if (recordContactMapping(c)) changed = true;
      }
      if (changed) saveLidMap();
    });

    activeSock.ev.on("messaging-history.set", async ({ contacts = [], messages = [] }) => {
      let mapChanged = false;
      for (const c of contacts) {
        if (recordContactMapping(c)) mapChanged = true;
      }
      if (mapChanged) saveLidMap();

      const sorted = [...messages].sort((a, b) => {
        const ta = new Date(extractTimestampIso(a)).getTime();
        const tb = new Date(extractTimestampIso(b)).getTime();
        return ta - tb;
      });

      let added = 0;
      for (const m of sorted) {
        const res = await ingestMessage(m, { isHistory: true }).catch(() => null);
        if (res) added++;
      }

      if (added > 0) {
        store.addLog(`[whatsapp] Синхронизирована история чатов: +${added} сообщений.`, "info");
        scheduleStateSync();
      }

      if (historyDraftTimer) clearTimeout(historyDraftTimer);
      historyDraftTimer = setTimeout(() => {
        historyDraftTimer = null;
        if (store.readState().settings.whatsappAutoReply) {
          checkIncomingReplies({ autoReply: true }).catch(() => {});
        }
      }, 3_000);
    });

    activeSock.ev.on("messages.upsert", async ({ messages = [], type }) => {
      const isLive = type === "notify";
      for (const m of messages) {
        const res = await ingestMessage(m, { isHistory: !isLive }).catch(() => null);
        if (!res || !isLive) continue;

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
      }
    });

    activeSock.ev.on("connection.update", async (update) => {
      if (sock !== activeSock) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          qrDataUrl = await QRCode.toDataURL(qr, { width: 260, margin: 2 });
        } catch {
          qrDataUrl = null;
        }
        setStatus(
          "needs_qr",
          "Отсканируйте QR-код в WhatsApp на телефоне (Связанные устройства → Привязать устройство)."
        );
      }

      if (connection === "open") {
        reconnectAttempt = 0;
        qrDataUrl = null;
        const userJid = activeSock.user?.id ? jidNormalizedUser(activeSock.user.id) : "";
        connectedPhone = formatPhoneFromJid(userJid);
        connectedName = activeSock.user?.name || null;
        const label = connectedPhone
          ? `WhatsApp в сети (${connectedPhone}) · real-time`
          : "WhatsApp в сети · real-time";
        setStatus("logged_in", label);
        store.addLog(
          `[whatsapp] Подключено напрямую через Baileys WebSocket (${connectedPhone || "OK"}).`,
          "info"
        );
      }

      if (connection === "close") {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const isLoggedOut =
          statusCode === DisconnectReason.loggedOut || statusCode === 401;
        const isRestartRequired =
          statusCode === DisconnectReason.restartRequired || statusCode === 515;

        sock = null;
        qrDataUrl = null;

        if (manualDisconnect) {
          setStatus("disconnected", "WhatsApp отключён вручную.");
          return;
        }

        if (isLoggedOut) {
          fs.rmSync(authDir, { recursive: true, force: true });
          lidMap.clear();
          verifiedJidByPhone.clear();
          connectedPhone = null;
          connectedName = null;
          setStatus(
            "needs_qr",
            "Сессия WhatsApp завершена на телефоне. Нажмите «Подключить WhatsApp (QR)»."
          );
          store.addLog(
            "[whatsapp] Сессия разлогинена на телефоне (401) — требуется повторный QR.",
            "warn"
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

        const delayMs = isRestartRequired
          ? 1_000
          : Math.min(30_000, 3_000 * Math.pow(2, reconnectAttempt));
        if (isRestartRequired) {
          reconnectAttempt = 0;
        } else {
          reconnectAttempt++;
        }

        setStatus(
          "connecting",
          `Переподключение WhatsApp (${Math.round(delayMs / 1000)} сек)...`
        );
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          connect().catch((err) => {
            store.addLog(`[whatsapp] Ошибка переподключения: ${err.message}`, "warn");
          });
        }, delayMs);
      }
    });
  }

  async function waitForQrOrOpen(timeoutMs = 8_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (connectionStatus === "logged_in" || qrDataUrl) {
        break;
      }
      await sleep(250);
    }
  }

  async function connect({ force = false } = {}) {
    if (!force && isReady()) {
      return { ok: true, ...getStatus() };
    }
    if (!force && connectingPromise) {
      await connectingPromise.catch(() => {});
      return { ok: connectionStatus === "logged_in" || Boolean(qrDataUrl), ...getStatus() };
    }
    connectingPromise = startSocketInternal().finally(() => {
      connectingPromise = null;
    });
    await connectingPromise;
    return { ok: true, ...getStatus() };
  }

  async function connectIfSaved() {
    const credsPath = path.join(authDir, "creds.json");
    if (!fs.existsSync(credsPath)) {
      return { ok: false, status: "disconnected", message: "Сохранённая сессия не найдена." };
    }
    return connect();
  }

  async function openWhatsApp() {
    try {
      if (!isReady() && (!sock || connectionStatus === "disconnected")) {
        await connect();
      }
      await waitForQrOrOpen(8_000);
      return { ok: true, ...getStatus() };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatus("disconnected", `Ошибка подключения WhatsApp: ${msg}`);
      return { ok: false, ...getStatus() };
    }
  }

  async function checkSession() {
    return { ok: isReady(), ...getStatus() };
  }

  async function logout() {
    manualDisconnect = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (historyDraftTimer) {
      clearTimeout(historyDraftTimer);
      historyDraftTimer = null;
    }
    for (const id of [...pendingDraftTimers.keys()]) {
      clearDraftTimer(id);
    }
    const active = sock;
    sock = null;
    if (active) {
      try {
        await active.logout();
      } catch {
        // Ignore if already closed
      }
      try {
        active.ev.removeAllListeners();
        active.end(undefined);
      } catch {
        // Ignore
      }
    }
    fs.rmSync(authDir, { recursive: true, force: true });
    lidMap.clear();
    verifiedJidByPhone.clear();
    lastIncomingKeyByPartner.clear();
    qrDataUrl = null;
    connectedPhone = null;
    connectedName = null;
    reconnectAttempt = 0;
    setStatus(
      "disconnected",
      "Вы вышли из WhatsApp. Нажмите «Подключить WhatsApp (QR)» для нового входа."
    );
    store.addLog("[whatsapp] Выход из сессии WhatsApp выполнен.", "info");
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
        message: "WhatsApp не подключён. Отсканируйте QR-код в разделе «Партнёры».",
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
        const results = await sock.onWhatsApp(cleanPhone);
        const match = Array.isArray(results) ? results.find((r) => r?.exists) : null;
        if (!match?.jid) {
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
        jid = match.jid;
        verifiedJidByPhone.set(cleanPhone, jid);
      }

      // Native protocol anti-ban: read receipt + realistic composing indicator
      const incomingKey = lastIncomingKeyByPartner.get(partner.id);
      if (incomingKey) {
        await sock.readMessages([incomingKey]).catch(() => {});
        lastIncomingKeyByPartner.delete(partner.id);
        await sleep(randInt(800, 1_800));
      }

      await sock.sendPresenceUpdate("composing", jid).catch(() => {});
      const typingMs = Math.min(14_000, Math.max(2_500, cleanText.length * randInt(35, 65)));
      await sleep(typingMs);
      await sock.sendPresenceUpdate("paused", jid).catch(() => {});
      await sleep(randInt(350, 800));

      if (!sock || connectionStatus !== "logged_in") {
        return { ok: false, authRequired: true, message: "Соединение WhatsApp прервалось перед отправкой." };
      }

      const sent = await sock.sendMessage(jid, { text: cleanText });
      const waId = sent?.key?.id || "";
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
        message: "Сначала подключите WhatsApp по QR-коду в разделе «Партнёры».",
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
        message: "Дневной лимит безопасной рассылки исчерпан (10 новых чатов в день). Продолжим завтра.",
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
            store.addLog("[whatsapp] Рассылка приостановлена — подключите WhatsApp по QR.", "error");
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
      message: `Запущена безопасная отправка на ${targets.length} магазинов (пауза 2.5–5 мин, лимит 10/день).`,
    };
  }

  async function checkIncomingReplies({ autoReply = true, siteStats = {} } = {}) {
    const activePartners = store
      .getPartners()
      .filter((item) => item.status === "sent" || item.status === "replied");

    let checked = 0;
    let draftsCreated = 0;
    replyCancel = false;

    if (autoReply) {
      for (const partner of activePartners) {
        if (replyCancel) break;
        if (!hasUnansweredHumanMessage(partner)) continue;
        if (partner.pendingDraft && partner.pendingDraft.status !== "rejected") continue;
        checked++;
        const gen = await generateDraftForPartner(partner.id, { siteStats });
        if (gen.ok) draftsCreated++;
      }
    }

    const statusNote = isReady()
      ? "WhatsApp подключён в реальном времени."
      : "WhatsApp не подключён — отсканируйте QR.";
    const msg =
      draftsCreated > 0
        ? `Подготовлено черновиков на одобрение: ${draftsCreated}. ${statusNote}`
        : `Новых неотвеченных сообщений без черновика нет. ${statusNote}`;

    return {
      ok: true,
      checked,
      newReplies: 0,
      draftsCreated,
      aiRepliesSent: 0,
      skippedAutoGreetings: 0,
      hasMoreUnanswered: false,
      message: msg,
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
    batchCancel = true;
    replyCancel = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (stateSyncTimer) {
      clearTimeout(stateSyncTimer);
      stateSyncTimer = null;
    }
    if (historyDraftTimer) {
      clearTimeout(historyDraftTimer);
      historyDraftTimer = null;
    }
    for (const id of [...pendingDraftTimers.keys()]) {
      clearDraftTimer(id);
    }
    teardownSocket();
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
    isBusy: () => sendBusy,
    isBatchRunning: () => batchRunning,
    close,
  };
}
