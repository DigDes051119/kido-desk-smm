import { createClient } from "@supabase/supabase-js";
import type {
  AnalyticsSummary,
  Platform,
  PlaywrightStatus,
  PostCard,
  PostMetrics,
  StudioNotification,
} from "./types";

const BASE_KEY = "kido_smm_server_url";

const SUPABASE_URL = "https://ialvmeuqxmefmfxahdvd.supabase.co";
const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlhbHZtZXVxeG1lZm1meGFoZHZkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgwNDAyOTksImV4cCI6MjExMzYxNjI5OX0.w_TvphtZxeCewlNesO_W9yMekGBUbYv0pebnorIVFYQ";
const BUCKET = "smm-media";

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

export function getApiBase(): string {
  const custom = localStorage.getItem(BASE_KEY)?.trim();
  if (custom) return custom.replace(/\/+$/, "");
  return "";
}

export function setApiBase(url: string) {
  if (!url.trim()) localStorage.removeItem(BASE_KEY);
  else localStorage.setItem(BASE_KEY, url.trim().replace(/\/+$/, ""));
}

export function resolveMediaUrl(url: string): string {
  if (!url) return "";
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  return `${getApiBase()}${url}`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToPost(row: Record<string, any>): PostCard {
  return {
    id: String(row.id),
    platform: row.platform === "threads" ? "threads" : "instagram",
    format: row.format === "reel" ? "reel" : row.format === "thread" ? "thread" : "post",
    title: String(row.title ?? ""),
    hook: String(row.hook ?? ""),
    caption: String(row.caption ?? ""),
    designBrief: String(row.design_brief ?? ""),
    audience: row.audience || "parents",
    rubric: String(row.rubric ?? "Боли Бишкека"),
    scheduledAt: String(row.scheduled_at),
    reminderDaysBefore: row.reminder_days_before === 4 ? 4 : 3,
    status: row.status || "needs_media",
    media: Array.isArray(row.media) ? row.media : [],
    publishedUrl: row.published_url ?? null,
    publishedAt: row.published_at ?? null,
    metrics: row.metrics || {
      views: 0,
      likes: 0,
      comments: 0,
      saves: 0,
      clicks: 0,
      follows: 0,
      updatedAt: null,
    },
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function postToRow(post: Partial<PostCard> & { id?: string }) {
  const row: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (post.id !== undefined) row.id = post.id;
  if (post.platform !== undefined) row.platform = post.platform;
  if (post.format !== undefined) row.format = post.format;
  if (post.title !== undefined) row.title = post.title;
  if (post.hook !== undefined) row.hook = post.hook;
  if (post.caption !== undefined) row.caption = post.caption;
  if (post.designBrief !== undefined) row.design_brief = post.designBrief;
  if (post.audience !== undefined) row.audience = post.audience;
  if (post.rubric !== undefined) row.rubric = post.rubric;
  if (post.scheduledAt !== undefined) row.scheduled_at = post.scheduledAt;
  if (post.format !== undefined) row.reminder_days_before = post.format === "reel" ? 4 : 3;
  if (post.status !== undefined) row.status = post.status;
  if (post.media !== undefined) row.media = post.media;
  if (post.publishedUrl !== undefined) row.published_url = post.publishedUrl;
  if (post.metrics !== undefined) row.metrics = post.metrics;
  return row;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToNotif(row: Record<string, any>): StudioNotification {
  return {
    id: String(row.id),
    type: row.type,
    title: String(row.title ?? ""),
    body: String(row.body ?? ""),
    postId: row.post_id ?? null,
    platform: row.platform ?? null,
    priority: row.priority === "high" ? "high" : "normal",
    dismissed: Boolean(row.dismissed),
    createdAt: String(row.created_at),
  };
}

function buildAnalyticsFromPosts(posts: PostCard[], lastStatsSync: string | null): AnalyticsSummary {
  const byPlatform: AnalyticsSummary["byPlatform"] = {
    instagram: { total: 0, published: 0, ready: 0, needsMedia: 0, views: 0, likes: 0, comments: 0, saves: 0, clicks: 0, follows: 0 },
    threads: { total: 0, published: 0, ready: 0, needsMedia: 0, views: 0, likes: 0, comments: 0, saves: 0, clicks: 0, follows: 0 },
  };
  const rubricMap = new Map<string, { rubric: string; posts: number; views: number; clicks: number; follows: number }>();
  const audienceMap = new Map<string, { audience: string; posts: number; views: number; clicks: number }>();

  for (const p of posts) {
    const b = byPlatform[p.platform];
    b.total++;
    if (p.status === "published") b.published++;
    if (p.status === "ready") b.ready++;
    if (p.status === "needs_media" || p.status === "planned") b.needsMedia++;
    b.views += Number(p.metrics?.views || 0);
    b.likes += Number(p.metrics?.likes || 0);
    b.comments += Number(p.metrics?.comments || 0);
    b.saves += Number(p.metrics?.saves || 0);
    b.clicks += Number(p.metrics?.clicks || 0);
    b.follows += Number(p.metrics?.follows || 0);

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
  const published = posts.filter((p) => p.status === "published");
  const topPosts = [...published].sort((a, b) => (b.metrics?.views || 0) - (a.metrics?.views || 0)).slice(0, 5);

  const recommendations: string[] = [];
  if (published.length === 0) {
    recommendations.push(
      "Опубликуйте первую неделю (2 поста + 1 Reels в Instagram и 4 текста в Threads), чтобы система собрала реальные охваты и переходы."
    );
  } else if (rubrics[0] && rubrics[0].views > 0) {
    recommendations.push(
      `Лучшая рубрика: «${rubrics[0].rubric}» (${rubrics[0].views} просмотров, ${rubrics[0].clicks} кликов).`
    );
  }

  return {
    totalPosts: posts.length,
    byPlatform,
    rubrics,
    audiences,
    topPosts,
    recommendations,
    lastStatsSync,
  };
}

function isCloudOnlyRuntime(): boolean {
  if (getApiBase()) return false;
  if (typeof window === "undefined") return false;
  const port = window.location.port;
  return port !== "4789" && port !== "5173";
}

async function req<T>(path: string, init?: RequestInit, timeoutMs = 3500): Promise<T> {
  const signal =
    init?.signal ??
    (timeoutMs > 0 && typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(timeoutMs)
      : undefined);
  const res = await fetch(`${getApiBase()}${path}`, { ...init, signal });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(err.error || err.message || `HTTP ${res.status}`);
  }
  return res.json();
}

async function withCloudFallback<T>(
  localCall: () => Promise<T>,
  cloudCall: () => Promise<T>
): Promise<T> {
  if (isCloudOnlyRuntime()) {
    return await cloudCall();
  }
  try {
    return await localCall();
  } catch {
    return await cloudCall();
  }
}

export const api = {
  listPosts: (platform: Platform, range: "week" | "month") =>
    withCloudFallback(
      () => req<{ posts: PostCard[] }>(`/api/posts?platform=${platform}&range=${range}`),
      async () => {
        const now = new Date();
        const startMs =
          new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() -
          24 * 60 * 60 * 1000;
        const days = range === "week" ? 8 : 32;
        const endMs = startMs + days * 24 * 60 * 60 * 1000;

        const { data, error } = await sb
          .from("smm_posts")
          .select("*")
          .eq("platform", platform)
          .gte("scheduled_at", new Date(startMs).toISOString())
          .lte("scheduled_at", new Date(endMs).toISOString())
          .order("scheduled_at", { ascending: true });
        if (error) throw new Error(error.message);
        return { posts: (data ?? []).map(rowToPost) };
      }
    ),

  createPost: (payload: Partial<PostCard> & { imageUrl?: string }) =>
    withCloudFallback(
      () =>
        req<{ post: PostCard }>("/api/posts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
      async () => {
        const id = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const platform: Platform = payload.platform === "threads" ? "threads" : "instagram";
        const format = platform === "threads" ? "thread" : payload.format === "reel" ? "reel" : "post";
        const media = Array.isArray(payload.media)
          ? payload.media
          : payload.imageUrl
          ? [{ id: `web-${Date.now()}`, url: payload.imageUrl, mimeType: "image/jpeg", source: "web" }]
          : [];
        const row = {
          id,
          platform,
          format,
          title: (payload.title || "Новый пост").trim(),
          hook: (payload.hook || "").trim(),
          caption: (payload.caption || "").trim(),
          design_brief: (payload.designBrief || "").trim(),
          audience: payload.audience || "parents",
          rubric: (payload.rubric || "Боли Бишкека").trim(),
          scheduled_at: payload.scheduledAt || new Date(Date.now() + 2 * 86400000).toISOString(),
          reminder_days_before: format === "reel" ? 4 : 3,
          status: payload.status || (media.length > 0 ? "ready" : "needs_media"),
          media,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        const { data, error } = await sb.from("smm_posts").insert(row).select("*").single();
        if (error) throw new Error(error.message);
        return { post: rowToPost(data) };
      }
    ),

  updatePost: (id: string, payload: Partial<PostCard>) =>
    withCloudFallback(
      () =>
        req<{ post: PostCard }>(`/api/posts/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
      async () => {
        const { data, error } = await sb
          .from("smm_posts")
          .update(postToRow(payload))
          .eq("id", id)
          .select("*")
          .single();
        if (error) throw new Error(error.message);
        return { post: rowToPost(data) };
      }
    ),

  deletePost: (id: string) =>
    withCloudFallback(
      () => req<{ deleted: boolean }>(`/api/posts/${id}`, { method: "DELETE" }),
      async () => {
        const { error } = await sb.from("smm_posts").delete().eq("id", id);
        if (error) throw new Error(error.message);
        return { deleted: true };
      }
    ),

  uploadMedia: (id: string, files: File[]) =>
    withCloudFallback(
      () => {
        const fd = new FormData();
        files.forEach((f) => fd.append("files", f));
        return req<{ post: PostCard }>(
          `/api/posts/${id}/media`,
          {
            method: "POST",
            body: fd,
          },
          120_000
        );
      },
      async () => {
        const { data: existing, error: fetchErr } = await sb
          .from("smm_posts")
          .select("*")
          .eq("id", id)
          .single();
        if (fetchErr || !existing) throw new Error(fetchErr?.message || "Карточка не найдена");

        const uploaded = [];
        for (const f of files) {
          const ext = f.name.includes(".") ? f.name.slice(f.name.lastIndexOf(".")) : ".bin";
          const filename = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}${ext}`;
          const { error: upErr } = await sb.storage.from(BUCKET).upload(filename, f, {
            contentType: f.type || "application/octet-stream",
            upsert: true,
          });
          if (upErr) throw new Error(upErr.message);
          const { data: pub } = sb.storage.from(BUCKET).getPublicUrl(filename);
          uploaded.push({
            id: crypto.randomUUID?.() ?? filename,
            filename,
            url: pub.publicUrl,
            mimeType: f.type || "application/octet-stream",
            source: "upload" as const,
          });
        }

        const nextMedia = [...(Array.isArray(existing.media) ? existing.media : []), ...uploaded];
        const nextStatus =
          existing.status === "needs_media" || existing.status === "planned"
            ? "ready"
            : existing.status;

        const { data: updated, error: updErr } = await sb
          .from("smm_posts")
          .update({ media: nextMedia, status: nextStatus, updated_at: new Date().toISOString() })
          .eq("id", id)
          .select("*")
          .single();
        if (updErr) throw new Error(updErr.message);
        return { post: rowToPost(updated) };
      }
    ),

  deleteMedia: (id: string, mediaId: string) =>
    withCloudFallback(
      () =>
        req<{ post: PostCard }>(`/api/posts/${id}/media/${mediaId}`, {
          method: "DELETE",
        }),
      async () => {
        const { data: existing, error: fetchErr } = await sb
          .from("smm_posts")
          .select("*")
          .eq("id", id)
          .single();
        if (fetchErr || !existing) throw new Error(fetchErr?.message || "Карточка не найдена");
        const media = Array.isArray(existing.media) ? existing.media : [];
        const target = media.find((m: { id: string; filename?: string; source?: string }) => m.id === mediaId);
        if (target?.source === "upload" && target.filename) {
          await sb.storage.from(BUCKET).remove([target.filename]);
        }
        const nextMedia = media.filter((m: { id: string }) => m.id !== mediaId);
        const { data: updated, error: updErr } = await sb
          .from("smm_posts")
          .update({ media: nextMedia, updated_at: new Date().toISOString() })
          .eq("id", id)
          .select("*")
          .single();
        if (updErr) throw new Error(updErr.message);
        return { post: rowToPost(updated) };
      }
    ),

  saveMetrics: (id: string, metrics: Partial<PostMetrics>) =>
    withCloudFallback(
      () =>
        req<{ post: PostCard }>(`/api/posts/${id}/metrics`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(metrics),
        }),
      async () => {
        const nextMetrics: PostMetrics = {
          views: Number(metrics.views ?? 0),
          likes: Number(metrics.likes ?? 0),
          comments: Number(metrics.comments ?? 0),
          saves: Number(metrics.saves ?? 0),
          clicks: Number(metrics.clicks ?? 0),
          follows: Number(metrics.follows ?? 0),
          updatedAt: new Date().toISOString(),
        };
        const { data, error } = await sb
          .from("smm_posts")
          .update({ metrics: nextMetrics, updated_at: new Date().toISOString() })
          .eq("id", id)
          .select("*")
          .single();
        if (error) throw new Error(error.message);
        return { post: rowToPost(data) };
      }
    ),

  publishPost: (id: string) =>
    req<{ ok: boolean; authRequired?: boolean; message?: string; post?: PostCard }>(
      `/api/posts/${id}/publish`,
      { method: "POST" },
      180_000
    ),

  getAnalytics: () =>
    withCloudFallback(
      () => req<AnalyticsSummary>("/api/analytics"),
      async () => {
        const [postsRes, rtRes] = await Promise.all([
          sb.from("smm_posts").select("*"),
          sb.from("smm_runtime_state").select("settings").eq("id", "default").maybeSingle(),
        ]);
        if (postsRes.error) throw new Error(postsRes.error.message);
        const posts = (postsRes.data ?? []).map(rowToPost);
        return buildAnalyticsFromPosts(posts, rtRes.data?.settings?.lastStatsSync ?? null);
      }
    ),

  getNotifications: () =>
    withCloudFallback(
      () => req<{ notifications: StudioNotification[] }>("/api/notifications"),
      async () => {
        const { data, error } = await sb
          .from("smm_notifications")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(120);
        if (error) throw new Error(error.message);
        return { notifications: (data ?? []).map(rowToNotif) };
      }
    ),

  dismissNotification: (id: string) =>
    withCloudFallback(
      () => req<{ ok: boolean }>(`/api/notifications/${id}/dismiss`, { method: "POST" }),
      async () => {
        const { error } = await sb
          .from("smm_notifications")
          .update({ dismissed: true })
          .eq("id", id);
        if (error) throw new Error(error.message);
        return { ok: true };
      }
    ),

  testNotification: () =>
    req<{ notification: StudioNotification }>("/api/notifications/test", {
      method: "POST",
    }),

  getPlaywrightStatus: () =>
    withCloudFallback(
      () => req<PlaywrightStatus>("/api/playwright/status"),
      async () => {
        const { data } = await sb
          .from("smm_runtime_state")
          .select("settings, playwright_state")
          .eq("id", "default")
          .maybeSingle();
        return {
          busy: false,
          settings: data?.settings ?? { autoPublish: false, lastStatsSync: null },
          playwrightState: data?.playwright_state ?? {
            instagram: { status: "unknown", lastCheckedAt: null, message: "Ожидание синхронизации с ПК" },
            threads: { status: "unknown", lastCheckedAt: null, message: "Ожидание синхронизации с ПК" },
            logs: [],
          },
          repliedComments: Array.isArray(data?.playwright_state?.repliedComments)
            ? data.playwright_state.repliedComments
            : [],
        };
      }
    ),

  openBrowser: (platform: Platform) =>
    req<{ ok: boolean; open?: boolean; busy?: boolean }>("/api/playwright/open-browser", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ platform }),
    }),
  startLogin: (platform: Platform) =>
    req<{ started: boolean }>("/api/playwright/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ platform }),
    }),
  checkSession: (platform: Platform) =>
    req<{ ok: boolean; status?: string; reason?: string }>(
      "/api/playwright/check-session",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform }),
      },
      45_000
    ),
  syncStats: () =>
    req<{ ok: boolean; updated?: number }>(
      "/api/playwright/sync-stats",
      {
        method: "POST",
      },
      180_000
    ),
  checkReplies: () =>
    req<{ ok: boolean; replied?: number; checked?: number; message?: string }>(
      "/api/playwright/check-replies",
      {
        method: "POST",
      },
      180_000
    ),
  updateSettings: (settings: {
    autoPublish?: boolean;
    autoReply?: boolean;
    maxRepliesPerHour?: number;
    maxRepliesPerPost?: number;
    replyIntervalMinutes?: number;
    deepseekApiKey?: string;
    deepseekModel?: string;
  }) =>
    req<{ settings: PlaywrightStatus["settings"] }>("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    }),
  getServerInfo: () =>
    req<{ port: number; lanIps: string[]; primaryUrl: string; dataDir: string }>(
      "/api/server-info"
    ),
};
