import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { generateSeedContentPlan } from "./seed-content-plan.mjs";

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
    settings: {
      autoPublish: false,
      autoReply: true,
      replyIntervalMinutes: 20,
      maxRepliesPerHour: 6,
      maxRepliesPerPost: 10,
      deepseekApiKey: "",
      deepseekModel: "deepseek-flash",
      lastStatsSync: null,
      lastCommentCheck: null,
    },
    playwrightState: {
      instagram: { status: "unknown", lastCheckedAt: null, message: "Не проверялось" },
      threads: { status: "unknown", lastCheckedAt: null, message: "Не проверялось" },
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
      return {
        ...defaultState(),
        ...parsed,
        repliedComments: Array.isArray(parsed.repliedComments)
          ? parsed.repliedComments
          : [],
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
      postId &&
      state.notifications.find(
        (n) => n.postId === postId && n.type === type && !n.dismissed
      );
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

    const recommendations = [];
    if (publishedPosts.length === 0) {
      recommendations.push(
        "Опубликуйте первую неделю (2 поста + 1 Reels в Instagram и 4 текста в Threads), чтобы система собрала реальные охваты и переходы."
      );
      recommendations.push(
        "Начните с рубрик «Карта воздуха» и «Боли Бишкека» — они исторически дают лучший CTR в Бишкеке."
      );
    } else {
      const bestRubric = rubrics[0];
      if (bestRubric && bestRubric.views > 0) {
        recommendations.push(
          `Лучшая рубрика: «${bestRubric.rubric}» (${bestRubric.views} просмотров, ${bestRubric.clicks} кликов). Увеличьте её долю в следующем месяце.`
        );
      }
      const weakestRubric = [...rubrics].reverse().find((r) => r.views > 0);
      if (weakestRubric && weakestRubric.rubric !== bestRubric?.rubric) {
        recommendations.push(
          `Рубрика «${weakestRubric.rubric}» пока отстаёт (${weakestRubric.views} просмотров). Усильте первые 2 секунды хука или смените визуал.`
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
      lastStatsSync: state.settings.lastStatsSync,
    };
  }

  function hasRepliedComment(id) {
    const state = readState();
    return (state.repliedComments || []).some((r) => r.id === id);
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
    recordRepliedComment,
    countRepliesLastHour,
    countRepliesForPost,
  };
}
