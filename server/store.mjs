import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { generateSeedContentPlan, buildDefaultTopic } from "./seed-content-plan.mjs";
import { generateSeedPartners } from "./seed-partners.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");

export function resolveDataDir(customDir) {
  return customDir || process.env.SMM_DATA_DIR || path.join(PROJECT_ROOT, "data");
}

function defaultState() {
  return {
    version: 1,
    posts: generateSeedContentPlan(),
    notifications: [],
    repliedComments: [],
    pendingReplies: [],
    partners: generateSeedPartners(),
    settings: {
      autoPublish: false,
      autoReply: true,
      requireReplyApproval: true,
      whatsappAutoReply: false,
      replyIntervalMinutes: 55,
      maxRepliesPerHour: 6,
      maxRepliesPerPost: 10,
      deepseekApiKey: "",
      deepseekModel: "deepseek-flash",
      lastStatsSync: null,
      lastCommentCheck: null,
      updatedAt: null,
    },
    playwrightState: {
      instagram: { status: "unknown", lastCheckedAt: null, message: "Не проверялось" },
      threads: { status: "unknown", lastCheckedAt: null, message: "Не проверялось" },
      whatsapp: { status: "unknown", lastCheckedAt: null, message: "Откройте WhatsApp Web и отсканируйте QR-код" },
      logs: [],
    },
  };
}

export function createStore(customDataDir) {
  const dataDir = resolveDataDir(customDataDir);
  const mediaDir = path.join(dataDir, "media");
  const profilesDir = path.join(dataDir, "playwright-profiles");
  const dbPath = path.join(dataDir, "smm-studio.json");

  fs.mkdirSync(mediaDir, { recursive: true });
  fs.mkdirSync(profilesDir, { recursive: true });

  function readState() {
    if (!fs.existsSync(dbPath)) {
      const initial = defaultState();
      writeState(initial);
      return initial;
    }
    try {
      const raw = fs.readFileSync(dbPath, "utf8");
      const parsed = JSON.parse(raw);
      const rawPosts = Array.isArray(parsed.posts) ? parsed.posts : defaultState().posts;
      const hydratedPosts = rawPosts.map((p) =>
        p && p.platform === "threads" && !String(p.topic || "").trim()
          ? { ...p, topic: buildDefaultTopic(p) }
          : p
      );
      return {
        ...defaultState(),
        ...parsed,
        posts: hydratedPosts,
        repliedComments: Array.isArray(parsed.repliedComments)
          ? parsed.repliedComments
          : [],
        pendingReplies: Array.isArray(parsed.pendingReplies)
          ? parsed.pendingReplies
          : [],
        partners:
          Array.isArray(parsed.partners) && parsed.partners.length > 0
            ? parsed.partners
            : generateSeedPartners(),
        settings: { ...defaultState().settings, ...(parsed.settings || {}) },
        playwrightState: {
          ...defaultState().playwrightState,
          ...(parsed.playwrightState || {}),
        },
      };
    } catch {
      const fallback = defaultState();
      writeState(fallback);
      return fallback;
    }
  }

  function writeState(state) {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = `${dbPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmp, dbPath);
  }

  function addLog(message, level = "info") {
    const state = readState();
    state.playwrightState.logs.unshift({
      id: crypto.randomUUID(),
      level,
      message,
      at: new Date().toISOString(),
    });
    state.playwrightState.logs = state.playwrightState.logs.slice(0, 80);
    writeState(state);
    return state.playwrightState.logs[0];
  }

  function setSessionStatus(platform, status, message) {
    const state = readState();
    state.playwrightState[platform] = {
      status,
      message,
      lastCheckedAt: new Date().toISOString(),
    };
    writeState(state);
    return state.playwrightState[platform];
  }

  function createNotification({ type, title, body, postId = null, platform = null, priority = "normal" }) {
    const state = readState();
    const duplicate =
      (postId &&
        state.notifications.find(
          (n) => n.postId === postId && n.type === type && !n.dismissed
        )) ||
      (type === "reply_approval" &&
        state.notifications.find(
          (n) => n.type === type && n.title === title && !n.dismissed
        ));
    if (duplicate) return null;

    const notif = {
      id: crypto.randomUUID(),
      type,
      title,
      body,
      postId,
      platform,
      priority,
      dismissed: false,
      createdAt: new Date().toISOString(),
    };
    state.notifications.unshift(notif);
    state.notifications = state.notifications.slice(0, 120);
    writeState(state);
    return notif;
  }

  function buildAnalytics() {
    const state = readState();
    const byPlatform = {
      instagram: { total: 0, published: 0, ready: 0, needsMedia: 0, views: 0, likes: 0, comments: 0, saves: 0, clicks: 0, follows: 0 },
      threads: { total: 0, published: 0, ready: 0, needsMedia: 0, views: 0, likes: 0, comments: 0, saves: 0, clicks: 0, follows: 0 },
    };
    const rubricMap = new Map();
    const audienceMap = new Map();

    for (const p of state.posts) {
      const bucket = byPlatform[p.platform];
      if (bucket) {
        bucket.total++;
        if (p.status === "published") bucket.published++;
        if (p.status === "ready") bucket.ready++;
        if (p.status === "needs_media" || p.status === "planned") bucket.needsMedia++;
        bucket.views += Number(p.metrics?.views || 0);
        bucket.likes += Number(p.metrics?.likes || 0);
        bucket.comments += Number(p.metrics?.comments || 0);
        bucket.saves += Number(p.metrics?.saves || 0);
        bucket.clicks += Number(p.metrics?.clicks || 0);
        bucket.follows += Number(p.metrics?.follows || 0);
      }

      const r = rubricMap.get(p.rubric) || { rubric: p.rubric, posts: 0, views: 0, clicks: 0, follows: 0 };
      r.posts++;
      r.views += Number(p.metrics?.views || 0);
      r.clicks += Number(p.metrics?.clicks || 0);
      r.follows += Number(p.metrics?.follows || 0);
      rubricMap.set(p.rubric, r);

      const a = audienceMap.get(p.audience) || { audience: p.audience, posts: 0, views: 0, clicks: 0 };
      a.posts++;
      a.views += Number(p.metrics?.views || 0);
      a.clicks += Number(p.metrics?.clicks || 0);
      audienceMap.set(p.audience, a);
    }

    const rubrics = Array.from(rubricMap.values()).sort((a, b) => b.views - a.views || b.posts - a.posts);
    const audiences = Array.from(audienceMap.values()).sort((a, b) => b.views - a.views || b.posts - a.posts);
    const publishedPosts = state.posts.filter((p) => p.status === "published");
    const topPosts = [...publishedPosts]
      .sort((a, b) => (b.metrics?.views || 0) - (a.metrics?.views || 0))
      .slice(0, 5);

    const accountStats = state.playwrightState?.threads?.accountStats || null;
    const totalThreadsComments = byPlatform.threads.comments || 0;
    const totalThreadsViews = byPlatform.threads.views || 0;
    const recommendations = [];
    if (publishedPosts.length === 0) {
      recommendations.push(
        "Опубликуйте первую неделю (2 поста + 1 Reels в Instagram и 4 текста в Threads), чтобы система собрала реальные охваты и переходы."
      );
      recommendations.push(
        "Начните с рубрик «Карта воздуха» и «Боли Бишкека» — они исторически дают лучший CTR в Бишкеке."
      );
    } else if (totalThreadsViews === 0 && totalThreadsComments === 0) {
      recommendations.push(
        "Статистика постов ещё не собрана. Нажмите «Собрать статистику» (или дождитесь автосбора), чтобы увидеть просмотры, лайки, комменты и подписчиков."
      );
    } else {
      const topByViews = topPosts[0];
      if (topByViews && (topByViews.metrics?.views || 0) > 0) {
        recommendations.push(
          `Лучший пост: «${topByViews.title}» (${topByViews.metrics.views} просмотров, ${topByViews.metrics.likes || 0} лайков, ${topByViews.metrics.comments || 0} комментов).`
        );
      }
      const bestRubric = rubrics[0];
      if (bestRubric && bestRubric.views > 0) {
        recommendations.push(
          `Лучшая рубрика: «${bestRubric.rubric}» (${bestRubric.views} просмотров, ${bestRubric.clicks} кликов). Увеличьте её долю в следующем месяце.`
        );
      }
      if (totalThreadsComments > 0) {
        recommendations.push(
          `Всего комментариев под опубликованными постами Threads: ${totalThreadsComments}. Продолжайте формат вопросов и живых споров.`
        );
      }
      const weakestRubric = [...rubrics].reverse().find((r) => r.views > 0);
      if (weakestRubric && weakestRubric.rubric !== bestRubric?.rubric) {
        recommendations.push(
          `Рубрика «${weakestRubric.rubric}» пока отстаёт (${weakestRubric.views} просмотров). Усильте первые 2 секунды хука или тему поста.`
        );
      }
    }

    return {
      totalPosts: state.posts.length,
      byPlatform,
      rubrics,
      audiences,
      topPosts,
      recommendations,
      accountStats,
      lastStatsSync: state.settings.lastStatsSync,
    };
  }

  function hasRepliedComment(id) {
    const state = readState();
    return (state.repliedComments || []).some((r) => r.id === id);
  }

  function hasHandledOrPendingComment(id) {
    const state = readState();
    return (
      (state.repliedComments || []).some((r) => r.id === id) ||
      (state.pendingReplies || []).some((r) => r.id === id)
    );
  }

  function addPendingReply(entry) {
    const state = readState();
    if (!Array.isArray(state.pendingReplies)) state.pendingReplies = [];
    const now = new Date().toISOString();
    const existingIdx = state.pendingReplies.findIndex((r) => r.id === entry.id);
    const nextItem = {
      id: entry.id,
      postUrl: entry.postUrl,
      parentPostUrl: entry.parentPostUrl || "",
      parentPostText: entry.parentPostText || "",
      author: entry.author || "user",
      commentText: entry.commentText || "",
      suggestedReply: entry.suggestedReply || "",
      status: entry.status || "pending",
      error: entry.error ?? null,
      createdAt: entry.createdAt || now,
      updatedAt: now,
    };
    if (existingIdx !== -1) {
      state.pendingReplies[existingIdx] = {
        ...state.pendingReplies[existingIdx],
        ...nextItem,
      };
    } else {
      state.pendingReplies.unshift(nextItem);
    }
    state.pendingReplies = state.pendingReplies.slice(0, 100);
    writeState(state);
    return nextItem;
  }

  function updatePendingReply(id, patch) {
    const state = readState();
    if (!Array.isArray(state.pendingReplies)) state.pendingReplies = [];
    const idx = state.pendingReplies.findIndex((r) => r.id === id);
    if (idx === -1) return null;
    state.pendingReplies[idx] = {
      ...state.pendingReplies[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    writeState(state);
    return state.pendingReplies[idx];
  }

  function removePendingReply(id) {
    const state = readState();
    if (!Array.isArray(state.pendingReplies)) return false;
    const before = state.pendingReplies.length;
    state.pendingReplies = state.pendingReplies.filter((r) => r.id !== id);
    if (state.pendingReplies.length === before) return false;
    writeState(state);
    return true;
  }

  function dismissNotificationsByTitle(type, title) {
    const state = readState();
    const ids = [];
    for (const n of state.notifications) {
      if (n.type === type && n.title === title && !n.dismissed) {
        n.dismissed = true;
        ids.push(n.id);
      }
    }
    if (ids.length > 0) {
      writeState(state);
    }
    return ids;
  }

  function recordRepliedComment(entry) {
    const state = readState();
    if (!Array.isArray(state.repliedComments)) state.repliedComments = [];
    state.repliedComments.unshift({
      ...entry,
      repliedAt: entry.repliedAt || new Date().toISOString(),
    });
    state.repliedComments = state.repliedComments.slice(0, 300);
    writeState(state);
    return state.repliedComments[0];
  }

  function countRepliesLastHour() {
    const state = readState();
    const cutoff = Date.now() - 60 * 60 * 1000;
    return (state.repliedComments || []).filter((r) => {
      const ts = new Date(r.repliedAt).getTime();
      return !Number.isNaN(ts) && ts >= cutoff;
    }).length;
  }

  function countRepliesForPost(parentPostUrl) {
    if (!parentPostUrl) return 0;
    const state = readState();
    return (state.repliedComments || []).filter(
      (r) =>
        r.parentPostUrl === parentPostUrl &&
        !String(r.replyText || "").startsWith("(пропущено:")
    ).length;
  }

  function getPartners() {
    const state = readState();
    return Array.isArray(state.partners) ? state.partners : [];
  }

  function upsertPartner(partner) {
    const state = readState();
    if (!Array.isArray(state.partners)) state.partners = [];
    const now = new Date().toISOString();
    const idx = state.partners.findIndex((p) => p.id === partner.id);
    const saved = {
      ...partner,
      updatedAt: now,
    };
    if (idx !== -1) {
      state.partners[idx] = { ...state.partners[idx], ...saved };
    } else {
      state.partners.unshift(saved);
    }
    writeState(state);
    return idx !== -1 ? state.partners[idx] : saved;
  }

  function deletePartner(id) {
    const state = readState();
    if (!Array.isArray(state.partners)) return false;
    const before = state.partners.length;
    state.partners = state.partners.filter((p) => p.id !== id);
    if (state.partners.length === before) return false;
    writeState(state);
    return true;
  }

  function appendPartnerMessage(id, msg, extraPatch = {}) {
    const state = readState();
    if (!Array.isArray(state.partners)) state.partners = [];
    const idx = state.partners.findIndex((p) => p.id === id);
    if (idx === -1) return null;
    const current = state.partners[idx];
    const messages = Array.isArray(current.messages) ? [...current.messages, msg] : [msg];
    state.partners[idx] = {
      ...current,
      ...extraPatch,
      messages: messages.slice(-100),
      updatedAt: new Date().toISOString(),
    };
    writeState(state);
    return state.partners[idx];
  }

  return {
    dataDir,
    mediaDir,
    profilesDir,
    dbPath,
    readState,
    writeState,
    addLog,
    setSessionStatus,
    createNotification,
    buildAnalytics,
    hasRepliedComment,
    hasHandledOrPendingComment,
    addPendingReply,
    updatePendingReply,
    removePendingReply,
    dismissNotificationsByTitle,
    recordRepliedComment,
    countRepliesLastHour,
    countRepliesForPost,
    getPartners,
    upsertPartner,
    deletePartner,
    appendPartnerMessage,
  };
}
