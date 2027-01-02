import express from "express";
import cors from "cors";
import multer from "multer";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createStore } from "./store.mjs";
import { createPlaywrightEngine } from "./playwright-engine.mjs";
import { createScheduler } from "./scheduler.mjs";
import { createSupabaseSync } from "./supabase-sync.mjs";
import { createKidoAdminClient } from "./kido-admin.mjs";
import { createWhatsAppEngine } from "./whatsapp-engine.mjs";
import { buildPartnerPitch } from "./seed-partners.mjs";
import { buildDefaultTopic } from "./seed-content-plan.mjs";
import { generatePartnerReply, resolveDeepseekConfig, maskKey } from "./deepseek-client.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");

function getLanIps() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === "IPv4" && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

export async function startServer({ port = 4789, dataDir, onNotify } = {}) {
  const store = createStore(dataDir);
  const supabaseSync = createSupabaseSync();
  const kidoAdmin = createKidoAdminClient();

  const notifyWithSync = (notif) => {
    supabaseSync.pushNotification(notif).catch(() => {});
    onNotify?.(notif);
  };

  if (supabaseSync.enabled) {
    // Non-blocking initial pull so Electron window opens immediately
  }

  function syncRuntime() {
    const s = store.readState();
    supabaseSync
      .pushRuntimeState(sanitizeSettingsForCloud(s.settings), {
        ...s.playwrightState,
        repliedComments: (s.repliedComments || []).slice(0, 100),
        pendingReplies: (s.pendingReplies || []).slice(0, 100),
        partners: (s.partners || []).slice(0, 100),
      })
      .catch(() => {});
  }

  const playwrightEngine = createPlaywrightEngine(store, {
    onAuthRequired: (notif) => notifyWithSync(notif),
    onReplyApprovalNeeded: (notif) => notifyWithSync(notif),
    onPostUpdated: (post) => supabaseSync.pushPost(post),
  });
  const whatsappEngine = createWhatsAppEngine(store, {
    onNotify: notifyWithSync,
    onStateChanged: syncRuntime,
    getSiteStats: () =>
      kidoAdmin
        .getOverview()
        .then((o) => o.analytics?.traffic || {})
        .catch(() => ({})),
  });
  const scheduler = createScheduler(store, playwrightEngine, {
    whatsappEngine,
    kidoAdmin,
    onNotify: notifyWithSync,
    onRuntimeChanged: syncRuntime,
    onPostUpdated: (post) => supabaseSync.pushPost(post),
  });

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "4mb" }));

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, store.mediaDir),
      filename: (_req, file, cb) => {
        const ext = path.extname(file.originalname || "") || ".bin";
        cb(null, `${Date.now()}-${crypto.randomUUID().slice(0, 8)}${ext}`);
      },
    }),
    limits: { fileSize: 150 * 1024 * 1024 },
  });

  app.use("/media", express.static(store.mediaDir));

  // ---- Server Info (for Android LAN connection) ----
  app.get("/api/server-info", (_req, res) => {
    const ips = getLanIps();
    res.json({
      port,
      lanIps: ips,
      primaryUrl: ips[0] ? `http://${ips[0]}:${port}` : `http://127.0.0.1:${port}`,
      dataDir: store.dataDir,
    });
  });

  // ---- Posts CRUD ----
  app.get("/api/posts", (req, res) => {
    const { platform, range, status } = req.query;
    const state = store.readState();
    let list = [...state.posts];

    if (platform === "instagram" || platform === "threads") {
      list = list.filter((p) => p.platform === platform);
    }
    if (typeof status === "string" && status.trim()) {
      list = list.filter((p) => p.status === status);
    }
    if (range === "week" || range === "month") {
      const now = new Date();
      const startMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - 24 * 60 * 60 * 1000;
      const days = range === "week" ? 8 : 32;
      const endMs = startMs + days * 24 * 60 * 60 * 1000;
      list = list.filter((p) => {
        const t = new Date(p.scheduledAt).getTime();
        return t >= startMs && t <= endMs;
      });
    }

    list.sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime());
    res.json({ posts: list });
  });

  app.get("/api/posts/:id", (req, res) => {
    const state = store.readState();
    const post = state.posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: "Карточка не найдена" });
    res.json({ post });
  });

  app.post("/api/posts", (req, res) => {
    const b = req.body || {};
    const platform = b.platform === "threads" ? "threads" : "instagram";
    const format =
      platform === "threads"
        ? "thread"
        : b.format === "reel"
        ? "reel"
        : "post";
    const now = new Date().toISOString();
    const media = Array.isArray(b.media)
      ? b.media
      : b.imageUrl
      ? [{ id: `web-${Date.now()}`, url: b.imageUrl, mimeType: "image/jpeg", source: "web" }]
      : [];

    const post = {
      id: crypto.randomUUID(),
      platform,
      format,
      title: String(b.title || "Новый пост").trim(),
      hook: String(b.hook || "").trim(),
      caption: String(b.caption || "").trim(),
      topic:
        platform === "threads"
          ? String(b.topic || "").trim() || buildDefaultTopic(b)
          : String(b.topic || "").trim(),
      threadReply: String(b.threadReply || "").trim(),
      designBrief: String(b.designBrief || "").trim(),
      audience: b.audience || "parents",
      rubric: String(b.rubric || "Боли Бишкека").trim(),
      scheduledAt: b.scheduledAt || new Date(Date.now() + 2 * 24 * 3600 * 1000).toISOString(),
      reminderDaysBefore: format === "reel" ? 4 : 3,
      status: b.status || (media.length > 0 ? "ready" : "needs_media"),
      media,
      publishedUrl: null,
      publishedAt: null,
      metrics: { views: 0, likes: 0, comments: 0, saves: 0, clicks: 0, follows: 0, updatedAt: null },
      createdAt: now,
      updatedAt: now,
    };

    const state = store.readState();
    state.posts.push(post);
    store.writeState(state);
    supabaseSync.pushPost(post).catch(() => {});
    scheduler.tick();
    res.status(201).json({ post });
  });

  app.patch("/api/posts/:id", (req, res) => {
    const state = store.readState();
    const idx = state.posts.findIndex((p) => p.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "Карточка не найдена" });

    const allowed = [
      "platform",
      "format",
      "title",
      "hook",
      "caption",
      "topic",
      "threadReply",
      "designBrief",
      "audience",
      "rubric",
      "scheduledAt",
      "status",
      "media",
      "publishedUrl",
    ];
    const current = state.posts[idx];
    for (const k of allowed) {
      if (req.body[k] !== undefined) current[k] = req.body[k];
    }
    current.reminderDaysBefore = current.format === "reel" ? 4 : 3;
    current.updatedAt = new Date().toISOString();
    state.posts[idx] = current;
    store.writeState(state);
    supabaseSync.pushPost(current).catch(() => {});
    res.json({ post: current });
  });

  app.delete("/api/posts/:id", (req, res) => {
    const state = store.readState();
    const post = state.posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: "Карточка не найдена" });

    for (const m of post.media || []) {
      if (m.source === "upload" && m.filename) {
        fs.rmSync(path.join(store.mediaDir, m.filename), { force: true });
        supabaseSync.deleteMedia(m.filename).catch(() => {});
      }
    }
    state.posts = state.posts.filter((p) => p.id !== req.params.id);
    store.writeState(state);
    supabaseSync.deletePost(req.params.id).catch(() => {});
    res.json({ deleted: true });
  });

  // ---- Media upload / delete ----
  app.post("/api/posts/:id/media", upload.array("files", 10), async (req, res) => {
    const state = store.readState();
    const post = state.posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: "Карточка не найдена" });

    const uploaded = [];
    for (const file of req.files || []) {
      let url = `/media/${file.filename}`;
      if (supabaseSync.enabled) {
        const publicUrl = await supabaseSync.uploadMedia(
          file.path,
          file.filename,
          file.mimetype || "application/octet-stream"
        );
        if (publicUrl) url = publicUrl;
      }
      uploaded.push({
        id: crypto.randomUUID(),
        filename: file.filename,
        url,
        mimeType: file.mimetype || "application/octet-stream",
        source: "upload",
      });
    }

    post.media = [...(post.media || []), ...uploaded];
    if (post.status === "needs_media" || post.status === "planned") {
      post.status = "ready";
    }
    post.updatedAt = new Date().toISOString();
    store.writeState(state);
    supabaseSync.pushPost(post).catch(() => {});
    res.json({ post, uploaded });
  });

  app.delete("/api/posts/:id/media/:mediaId", (req, res) => {
    const state = store.readState();
    const post = state.posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: "Карточка не найдена" });

    const item = (post.media || []).find((m) => m.id === req.params.mediaId);
    if (item && item.source === "upload" && item.filename) {
      fs.rmSync(path.join(store.mediaDir, item.filename), { force: true });
      supabaseSync.deleteMedia(item.filename).catch(() => {});
    }
    post.media = (post.media || []).filter((m) => m.id !== req.params.mediaId);
    post.updatedAt = new Date().toISOString();
    store.writeState(state);
    supabaseSync.pushPost(post).catch(() => {});
    res.json({ post });
  });

  // ---- Metrics (manual fallback or automated) ----
  app.post("/api/posts/:id/metrics", (req, res) => {
    const state = store.readState();
    const post = state.posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: "Карточка не найдена" });

    const m = req.body || {};
    post.metrics = {
      views: Number(m.views ?? post.metrics?.views ?? 0),
      likes: Number(m.likes ?? post.metrics?.likes ?? 0),
      comments: Number(m.comments ?? post.metrics?.comments ?? 0),
      saves: Number(m.saves ?? post.metrics?.saves ?? 0),
      clicks: Number(m.clicks ?? post.metrics?.clicks ?? 0),
      follows: Number(m.follows ?? post.metrics?.follows ?? 0),
      updatedAt: new Date().toISOString(),
    };
    post.updatedAt = new Date().toISOString();
    store.writeState(state);
    supabaseSync.pushPost(post).catch(() => {});
    res.json({ post });
  });

  // ---- Publish via Playwright ----
  app.post("/api/posts/:id/publish", async (req, res) => {
    const state = store.readState();
    const post = state.posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: "Карточка не найдена" });

    const result = await playwrightEngine.publishPost(post, { isManual: true });
    const fresh = store.readState();
    const target = fresh.posts.find((p) => p.id === post.id);
    if (target) {
      if (result.ok) {
        target.status = "published";
        target.publishedAt = new Date().toISOString();
        target.publishedUrl = result.publishedUrl || null;
      } else if (result.authRequired) {
        target.status = "paused_auth";
      } else {
        target.status = "failed";
      }
      target.updatedAt = new Date().toISOString();
      store.writeState(fresh);
      supabaseSync.pushPost(target).catch(() => {});
      syncRuntime();
    }

    res.status(result.ok ? 200 : 400).json({ ...result, post: target });
  });

  // ---- Analytics ----
  app.get("/api/analytics", (_req, res) => {
    res.json(store.buildAnalytics());
  });

  // ---- Notifications ----
  app.get("/api/notifications", (_req, res) => {
    const state = store.readState();
    res.json({ notifications: state.notifications });
  });

  app.post("/api/notifications/:id/dismiss", (req, res) => {
    const state = store.readState();
    const n = state.notifications.find((item) => item.id === req.params.id);
    if (n) {
      n.dismissed = true;
      store.writeState(state);
      supabaseSync.dismissNotification(req.params.id).catch(() => {});
    }
    res.json({ ok: true });
  });

  app.post("/api/notifications/test", (_req, res) => {
    const notif = store.createNotification({
      type: "reminder_reel",
      platform: "instagram",
      priority: "high",
      title: "Тестовое уведомление Kido Desk SMM Studio",
      body: "Напоминания за 3 дня (пост), за 4 дня (Reels) и о 2FA работают корректно!",
    });
    if (notif) notifyWithSync(notif);
    res.json({ notification: notif });
  });

  function sanitizeSettingsForClient(settings) {
    const { apiKey, model } = resolveDeepseekConfig(settings);
    const { deepseekApiKey: _omit, ...rest } = settings || {};
    return {
      ...rest,
      deepseekModel: model,
      hasDeepseekKey: Boolean(apiKey),
      deepseekKeyMasked: maskKey(apiKey),
    };
  }

  function sanitizeSettingsForCloud(settings) {
    const { deepseekApiKey: _omit, ...rest } = settings || {};
    return rest;
  }

  // ---- Playwright control & Settings ----
  app.get("/api/playwright/status", (_req, res) => {
    const state = store.readState();
    res.json({
      busy: playwrightEngine.isBusy(),
      browserOpen: {
        instagram: playwrightEngine.isBrowserOpen("instagram"),
        threads: playwrightEngine.isBrowserOpen("threads"),
      },
      settings: sanitizeSettingsForClient(state.settings),
      playwrightState: state.playwrightState,
      repliedComments: (state.repliedComments || []).slice(0, 100),
      pendingReplies: (state.pendingReplies || []).slice(0, 100),
    });
  });

  app.post("/api/playwright/open-browser", async (req, res) => {
    const platform = req.body?.platform === "instagram" ? "instagram" : "threads";
    try {
      const result = await playwrightEngine.openBrowser(platform);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      store.addLog(`[${platform}] Не удалось открыть Chrome: ${message}`, "error");
      res.status(500).json({ ok: false, message });
    }
  });

  app.post("/api/playwright/check-replies", async (_req, res) => {
    const result = await playwrightEngine.processAutoReplies({
      maxToSend: 2,
      isManual: true,
    });
    syncRuntime();
    res.json(result);
  });

  app.post("/api/playwright/pending-replies/approve", async (req, res) => {
    const { id, replyText } = req.body || {};
    if (!id || typeof id !== "string") {
      return res.status(400).json({ ok: false, message: "Не указан ID комментария" });
    }
    const patch = {
      status: "approved",
      error: null,
      suggestedReply: typeof replyText === "string" ? replyText.trim() : "",
    };
    const updated = store.updatePendingReply(id, patch);
    if (!updated) {
      return res.status(404).json({ ok: false, message: "Комментарий не найден" });
    }
    const dismissedIds = [
      ...store.dismissNotificationsByTitle("reply_approval", `Ответить на коммент @${updated.author}?`),
      ...store.dismissNotificationsByTitle("reply_approval", `Одобрить ответ ИИ для @${updated.author}`),
    ];
    for (const nid of dismissedIds) {
      supabaseSync.dismissNotification(nid).catch(() => {});
    }
    syncRuntime();

    const result = await playwrightEngine.sendApprovedReply(id);
    syncRuntime();
    if (result.busy) {
      return res.json({ ok: true, queued: true, message: result.message });
    }
    return res.status(result.ok ? 200 : 400).json(result);
  });

  app.post("/api/playwright/pending-replies/reject", (req, res) => {
    const { id } = req.body || {};
    if (!id || typeof id !== "string") {
      return res.status(400).json({ ok: false, message: "Не указан ID комментария" });
    }
    const state = store.readState();
    const target = (state.pendingReplies || []).find((r) => r.id === id);
    if (!target) {
      return res.status(404).json({ ok: false, message: "Комментарий не найден" });
    }
    const key = `${target.postUrl}::${target.author}`;
    store.recordRepliedComment({
      id: key,
      postUrl: target.postUrl,
      parentPostUrl: target.parentPostUrl,
      author: target.author,
      commentText: String(target.commentText || "").slice(0, 240),
      replyText: "(пропущено: отклонено админом)",
    });
    store.removePendingReply(id);
    const dismissedIds = [
      ...store.dismissNotificationsByTitle("reply_approval", `Ответить на коммент @${target.author}?`),
      ...store.dismissNotificationsByTitle("reply_approval", `Одобрить ответ ИИ для @${target.author}`),
    ];
    for (const nid of dismissedIds) {
      supabaseSync.dismissNotification(nid).catch(() => {});
    }
    store.addLog(`[threads] Коммент @${target.author} отклонён (токены DeepSeek не потрачены).`, "info");
    syncRuntime();
    return res.json({ ok: true });
  });

  app.post("/api/playwright/login", async (req, res) => {
    const platform = req.body?.platform === "threads" ? "threads" : "instagram";
    // Start async so UI doesn't time out while user logs in manually
    playwrightEngine
      .openManualLogin(platform)
      .catch((err) => store.addLog(`[${platform}] ${err.message}`, "error"))
      .finally(syncRuntime);
    res.json({ started: true, platform });
  });

  app.post("/api/playwright/check-session", async (req, res) => {
    const platform = req.body?.platform === "threads" ? "threads" : "instagram";
    const result = await playwrightEngine.checkSession(platform);
    syncRuntime();
    res.json(result);
  });

  app.post("/api/playwright/sync-stats", async (_req, res) => {
    const result = await playwrightEngine.syncStats({ isManual: true });
    syncRuntime();
    res.json(result);
  });

  app.patch("/api/settings", (req, res) => {
    const state = store.readState();
    const b = req.body || {};
    if (typeof b.autoPublish === "boolean") {
      state.settings.autoPublish = b.autoPublish;
    }
    const wasThreadsAuto = Boolean(state.settings.autoReply);
    if (typeof b.autoReply === "boolean") {
      state.settings.autoReply = b.autoReply;
    }
    if (typeof b.requireReplyApproval === "boolean") {
      state.settings.requireReplyApproval = b.requireReplyApproval;
    }
    const wasWaAuto = Boolean(state.settings.whatsappAutoReply);
    if (typeof b.whatsappAutoReply === "boolean") {
      state.settings.whatsappAutoReply = b.whatsappAutoReply;
    }
    if (b.maxRepliesPerHour !== undefined) {
      const n = Number(b.maxRepliesPerHour);
      if (Number.isFinite(n)) state.settings.maxRepliesPerHour = Math.min(20, Math.max(1, Math.round(n)));
    }
    if (b.maxRepliesPerPost !== undefined) {
      const n = Number(b.maxRepliesPerPost);
      if (Number.isFinite(n)) state.settings.maxRepliesPerPost = Math.min(50, Math.max(1, Math.round(n)));
    }
    if (b.replyIntervalMinutes !== undefined) {
      const n = Number(b.replyIntervalMinutes);
      if (Number.isFinite(n)) state.settings.replyIntervalMinutes = Math.min(120, Math.max(5, Math.round(n)));
    }
    if (typeof b.deepseekApiKey === "string" && b.deepseekApiKey.trim()) {
      state.settings.deepseekApiKey = b.deepseekApiKey.trim();
    }
    if (typeof b.deepseekModel === "string" && b.deepseekModel.trim()) {
      state.settings.deepseekModel = b.deepseekModel.trim();
    }
    state.settings.updatedAt = new Date().toISOString();
    store.writeState(state);
    if (!wasWaAuto && state.settings.whatsappAutoReply) {
      scheduler.triggerWhatsappCheckSoon();
    }
    if (!wasThreadsAuto && state.settings.autoReply) {
      scheduler.triggerThreadsCheckSoon();
    }
    syncRuntime();
    res.json({ settings: sanitizeSettingsForClient(state.settings) });
  });

  // ---- Partner Outreach & WhatsApp AI Sales Manager ----
  app.get("/api/partners", (_req, res) => {
    const state = store.readState();
    const liveWa = whatsappEngine.getStatus();
    res.json({
      partners: state.partners || [],
      whatsapp: {
        ...(state.playwrightState.whatsapp || {}),
        ...liveWa,
      },
      browserOpen: whatsappEngine.isReady(),
      busy: whatsappEngine.isBusy(),
      batchRunning: whatsappEngine.isBatchRunning(),
      whatsappAutoReply: Boolean(state.settings.whatsappAutoReply),
    });
  });

  app.post("/api/partners", async (req, res) => {
    const b = req.body || {};
    const name = String(b.name || "").trim();
    const rawPhone = String(b.phone || "").replace(/\D+/g, "");
    if (!name || rawPhone.length < 9) {
      return res.status(400).json({ error: "Укажите название магазина и номер телефона (+996...)" });
    }
    const phone = rawPhone.startsWith("996") ? rawPhone : `996${rawPhone.replace(/^0/, "")}`;
    const displayPhone = `+${phone}`;
    const stats = await kidoAdmin
      .getOverview()
      .then((o) => o.analytics?.traffic || {})
      .catch(() => ({}));
    const partner = store.upsertPartner({
      id: crypto.randomUUID(),
      name,
      category: String(b.category || "Детские товары").trim(),
      phone,
      displayPhone,
      websiteOrIg: String(b.websiteOrIg || "").trim(),
      notes: String(b.notes || "").trim(),
      status: "new",
      initialPitch: String(b.initialPitch || "").trim() || buildPartnerPitch({ name }, stats),
      messages: [],
      lastContactedAt: null,
      lastIncomingAt: null,
    });
    syncRuntime();
    res.status(201).json({ partner });
  });

  app.patch("/api/partners/:id", (req, res) => {
    const current = store.getPartners().find((p) => p.id === req.params.id);
    if (!current) return res.status(404).json({ error: "Магазин не найден" });
    const b = req.body || {};
    const patch = {};
    for (const k of ["name", "category", "websiteOrIg", "notes", "status", "initialPitch"]) {
      if (b[k] !== undefined) patch[k] = b[k];
    }
    if (typeof b.phone === "string" && b.phone.trim()) {
      const clean = b.phone.replace(/\D+/g, "");
      patch.phone = clean.startsWith("996") ? clean : `996${clean.replace(/^0/, "")}`;
      patch.displayPhone = `+${patch.phone}`;
    }
    const partner = store.upsertPartner({ ...current, ...patch });
    syncRuntime();
    res.json({ partner });
  });

  app.delete("/api/partners/:id", (req, res) => {
    const removed = store.deletePartner(req.params.id);
    if (!removed) return res.status(404).json({ error: "Магазин не найден" });
    syncRuntime();
    res.json({ deleted: true });
  });

  app.post("/api/partners/whatsapp/open", async (_req, res) => {
    try {
      const result = await whatsappEngine.openWhatsApp();
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, message: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/partners/whatsapp/check-session", async (_req, res) => {
    const result = await whatsappEngine.checkSession();
    res.json(result);
  });

  app.post("/api/partners/whatsapp/logout", async (_req, res) => {
    const result = await whatsappEngine.logout();
    res.json(result);
  });

  app.post("/api/partners/outreach-batch", async (req, res) => {
    const limit = Math.min(6, Math.max(1, Number(req.body?.limit) || 5));
    const result = await whatsappEngine.startOutreachBatch({ limit });
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post("/api/ai/stop-all", (req, res) => {
    const scope = req.body?.scope === "whatsapp" ? "whatsapp" : "all";
    const state = store.readState();
    state.settings.whatsappAutoReply = false;
    if (scope === "all") {
      state.settings.autoReply = false;
    }
    store.writeState(state);
    whatsappEngine.stopBatch();
    whatsappEngine.stopAiReplies();
    store.addLog(
      scope === "whatsapp"
        ? "[whatsapp] ИИ-агент WhatsApp остановлен (автопроверка Threads продолжает работать)."
        : "[ai] Глобальная остановка: все автоответы ИИ (WhatsApp + Threads) выключены.",
      "warn"
    );
    syncRuntime();
    res.json({
      ok: true,
      settings: sanitizeSettingsForClient(state.settings),
      message:
        scope === "whatsapp"
          ? "ИИ-агент WhatsApp остановлен. Автопроверка комментариев Threads продолжает работать."
          : "Все автоответы ИИ (WhatsApp и Threads) остановлены.",
    });
  });

  app.post("/api/partners/outreach-stop", (_req, res) => {
    res.json(whatsappEngine.stopBatch());
  });

  app.post("/api/partners/check-replies", async (req, res) => {
    const state = store.readState();
    const autoReply =
      typeof req.body?.autoReply === "boolean"
        ? req.body.autoReply
        : Boolean(state.settings.whatsappAutoReply);
    const siteStats = await kidoAdmin
      .getOverview()
      .then((o) => o.analytics?.traffic || {})
      .catch(() => ({}));
    const result = await whatsappEngine.checkIncomingReplies({ autoReply, siteStats });
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.get("/api/partners/pending-drafts", (_req, res) => {
    const drafts = store
      .getPartners()
      .filter((p) => p.pendingDraft)
      .map((p) => ({
        partnerId: p.id,
        name: p.name,
        category: p.category,
        displayPhone: p.displayPhone,
        status: p.status,
        pendingDraft: p.pendingDraft,
        messages: (p.messages || []).slice(-10),
      }));
    res.json({ drafts });
  });

  app.post("/api/partners/:id/send", async (req, res) => {
    const text = typeof req.body?.text === "string" ? req.body.text : "";
    const result = await whatsappEngine.sendMessage(req.params.id, text);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post("/api/partners/:id/draft-reply", async (req, res) => {
    const partner = store.getPartners().find((p) => p.id === req.params.id);
    if (!partner) return res.status(404).json({ ok: false, error: "Магазин не найден" });
    const siteStats = await kidoAdmin
      .getOverview()
      .then((o) => o.analytics?.traffic || {})
      .catch(() => ({}));
    const gen = await generatePartnerReply({
      partner,
      messages: partner.messages || [],
      siteStats,
      settings: store.readState().settings,
    });
    if (!gen.ok) return res.status(400).json(gen);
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
    store.upsertPartner({ ...partner, pendingDraft });
    syncRuntime();
    res.json({ ...gen, pendingDraft });
  });

  app.post("/api/partners/:id/approve-draft", async (req, res) => {
    const partner = store.getPartners().find((p) => p.id === req.params.id);
    if (!partner) return res.status(404).json({ ok: false, message: "Магазин не найден" });
    const bodyText = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    const finalText = bodyText || partner.pendingDraft?.text || "";
    if (!finalText) {
      return res.status(400).json({ ok: false, message: "Нет черновика для отправки" });
    }
    const nextStatus = req.body?.status || partner.pendingDraft?.suggestedStatus || null;
    const result = await whatsappEngine.sendMessage(partner.id, finalText, {
      by: "ai",
      nextStatus,
      clearPendingDraft: true,
    });
    syncRuntime();
    return res.status(result.ok ? 200 : 400).json(result);
  });

  app.post("/api/partners/:id/reject-draft", (req, res) => {
    const partner = store.getPartners().find((p) => p.id === req.params.id);
    if (!partner) return res.status(404).json({ ok: false, message: "Магазин не найден" });
    store.upsertPartner({ ...partner, pendingDraft: null });
    store.addLog(`[whatsapp] Черновик для ${partner.name} отклонён.`, "info");
    syncRuntime();
    res.json({ ok: true });
  });

  // ---- Kido Desk Admin Panel ----
  app.get("/api/kido-admin/overview", async (_req, res) => {
    try {
      const data = await kidoAdmin.getOverview();
      res.json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: message });
    }
  });

  app.get("/api/kido-admin/funnel", async (_req, res) => {
    try {
      const data = await kidoAdmin.getFunnel();
      res.json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: message });
    }
  });

  app.post("/api/kido-admin/funnel/run", async (req, res) => {
    try {
      const result = await kidoAdmin.runFunnel(req.body || {});
      res.status(result.status).json(result.data);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: message });
    }
  });

  app.patch("/api/kido-admin/users/:id/plan", async (req, res) => {
    try {
      const plan = req.body?.plan;
      const data = await kidoAdmin.setUserPlan(req.params.id, plan);
      res.json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(400).json({ error: message });
    }
  });

  app.patch("/api/kido-admin/users/:id/ban", async (req, res) => {
    try {
      const banned = Boolean(req.body?.banned);
      const reason = typeof req.body?.reason === "string" ? req.body.reason : "";
      const data = await kidoAdmin.setUserBan(req.params.id, banned, reason);
      res.json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(400).json({ error: message });
    }
  });

  app.delete("/api/kido-admin/users/:id", async (req, res) => {
    try {
      const data = await kidoAdmin.deleteUser(req.params.id);
      res.json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(400).json({ error: message });
    }
  });

  // ---- Serve built React / Material Design 3 frontend ----
  const distDir = path.join(PROJECT_ROOT, "dist");
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.path.startsWith("/api/") || req.path.startsWith("/media/")) {
        return next();
      }
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  scheduler.start();

  const syncTimer = supabaseSync.enabled
    ? setInterval(() => {
        supabaseSync.pullState(store).catch(() => {});
      }, 10_000)
    : null;

  const server = await new Promise((resolve) => {
    const s = app.listen(port, "0.0.0.0", () => resolve(s));
  });

  if (supabaseSync.enabled) {
    supabaseSync.pullState(store).catch(() => {});
  }

  // Stagger WhatsApp Chrome startup slightly so Threads & WhatsApp don't contend on boot
  setTimeout(() => {
    whatsappEngine.connectIfSaved().catch((err) => {
      store.addLog(`[whatsapp] Не удалось автоподключиться: ${err.message}`, "warn");
    });
  }, 3_500);

  // Keep Threads Chrome window persistently open on startup
  playwrightEngine.openBrowser("threads").catch((err) => {
    store.addLog(`[threads] Не удалось автооткрыть Chrome: ${err.message}`, "warn");
  });

  return {
    server,
    port,
    store,
    stop: () => {
      if (syncTimer) clearInterval(syncTimer);
      scheduler.stop();
      playwrightEngine.closeAll().catch(() => {});
      whatsappEngine.close().catch(() => {});
      server.close();
    },
  };
}

// Run standalone if executed directly (`node server/index.mjs`)
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.SMM_PORT || 4789);
  startServer({ port }).then(() => {
    console.log(`[Kido Desk SMM Studio] API + PWA listening on http://0.0.0.0:${port}`);
    const ips = getLanIps();
    if (ips[0]) console.log(`[Android LAN URL] http://${ips[0]}:${port}`);
  });
}
