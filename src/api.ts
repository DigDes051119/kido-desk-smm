import { createClient } from "@supabase/supabase-js";
import type {
  AnalyticsSummary,
  KidoAdminFunnelResponse,
  KidoAdminOverviewResponse,
  KidoAdminUser,
  KidoFunnelRunPayload,
  KidoFunnelRunResponse,
  KidoUserPlan,
  PartnersStateResponse,
  PartnerStore,
  Platform,
  PlaywrightStatus,
  PostCard,
  PostMetrics,
  StudioNotification,
  ThreadsAccountStats,
} from "./types";

const BASE_KEY = "kido_smm_server_url";

const SUPABASE_URL = "https://ialvmeuqxmefmfxahdvd.supabase.co";
const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlhbHZtZXVxeG1lZm1meGFoZHZkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgwNDAyOTksImV4cCI6MjExMzYxNjI5OX0.w_TvphtZxeCewlNesO_W9yMekGBUbYv0pebnorIVFYQ";
const BUCKET = "smm-media";

const KIDO_SUPABASE_URL = "https://jviuszguhthelxwvkzkd.supabase.co";
const KIDO_SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imp2aXVzemd1aHRoZWx4d3ZremtkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY3NTIxOTEsImV4cCI6MjExMjMyODE5MX0.ww6eGSgYxuYhxh0Z385lfC-3eI6STMcVSXaWMumvJmY";
const KIDO_ADMIN_DB_SECRET = "kido_adm_051119_Dk_sec";
const BISHKEK_OFFSET_MS = 6 * 60 * 60 * 1000;

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const kidoSb = createClient(KIDO_SUPABASE_URL, KIDO_SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function toBishkekDateKey(date: Date | string): string {
  const ms = typeof date === "string" ? Date.parse(date) : date.getTime();
  return new Date(ms + BISHKEK_OFFSET_MS).toISOString().slice(0, 10);
}

function formatDayLabel(dateKey: string): string {
  const [, month, day] = dateKey.split("-");
  return `${day}.${month}`;
}

function buildKidoOverviewFromCloud(
  users: KidoAdminUser[],
  visits: Array<{
    visitor_id: string;
    path: string;
    device: string;
    os: string;
    browser: string;
    referrer: string | null;
    created_at: string;
  }>,
  listings: Array<{
    id: string;
    type: "ad" | "service";
    status: "active" | "draft" | "archived";
    location: string | null;
    created_at: string;
    category: { name: string } | { name: string }[] | null;
  }>
): KidoAdminOverviewResponse {
  const cityCounts = new Map<string, number>();
  for (const u of users) {
    const c = u.city?.trim() || "Не указан";
    cityCounts.set(c, (cityCounts.get(c) ?? 0) + 1);
  }
  for (const l of listings) {
    if (l.location?.trim()) {
      const c = l.location.trim();
      cityCounts.set(c, (cityCounts.get(c) ?? 0) + 1);
    }
  }
  const citiesBreakdown = Array.from(cityCounts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  const catCounts = new Map<string, number>();
  for (const l of listings) {
    const catName = Array.isArray(l.category) ? l.category[0]?.name : l.category?.name;
    const label = catName || "Другое";
    catCounts.set(label, (catCounts.get(label) ?? 0) + 1);
  }
  const categoriesBreakdown = Array.from(catCounts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  const dailyActivity: Array<{ label: string; users: number; listings: number }> = [];
  for (let i = 6; i >= 0; i--) {
    const key = toBishkekDateKey(new Date(Date.now() - i * 24 * 60 * 60 * 1000));
    dailyActivity.push({
      label: formatDayLabel(key),
      users: users.filter((u) => toBishkekDateKey(u.created_at) === key).length,
      listings: listings.filter((l) => toBishkekDateKey(l.created_at) === key).length,
    });
  }

  const countBy = (key: "device" | "os" | "browser" | "path" | "referrer", unique = true) => {
    const map = new Map<string, Set<string> | number>();
    for (const v of visits) {
      const k = (v[key] as string | null) || (key === "referrer" ? "Прямой заход" : "—");
      if (unique) {
        const s = (map.get(k) as Set<string>) ?? new Set<string>();
        s.add(v.visitor_id);
        map.set(k, s);
      } else {
        map.set(k, ((map.get(k) as number) ?? 0) + 1);
      }
    }
    return Array.from(map.entries())
      .map(([name, val]) => ({ name, count: typeof val === "number" ? val : val.size }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  };

  const todayKey = toBishkekDateKey(new Date());
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const uniq = (arr: typeof visits) => new Set(arr.map((v) => v.visitor_id)).size;

  const dailyVisits: Array<{ label: string; visitors: number; views: number }> = [];
  for (let i = 6; i >= 0; i--) {
    const key = toBishkekDateKey(new Date(Date.now() - i * 24 * 60 * 60 * 1000));
    const dayVisits = visits.filter((v) => toBishkekDateKey(v.created_at) === key);
    dailyVisits.push({
      label: formatDayLabel(key),
      visitors: uniq(dayVisits),
      views: dayVisits.length,
    });
  }

  return {
    analytics: {
      traffic: {
        visitorsToday: uniq(visits.filter((v) => toBishkekDateKey(v.created_at) === todayKey)),
        visitors7d: uniq(visits.filter((v) => new Date(v.created_at).getTime() >= weekAgo)),
        visitors30d: uniq(visits),
        pageviews30d: visits.length,
        devices: countBy("device"),
        os: countBy("os"),
        browsers: countBy("browser"),
        topPages: countBy("path", false),
        referrers: countBy("referrer"),
        dailyVisits,
      },
      totalUsers: users.length,
      freeUsers: users.filter((u) => !u.plan || u.plan === "free").length,
      proUsers: users.filter((u) => u.plan === "pro").length,
      maxUsers: users.filter((u) => u.plan === "max").length,
      totalListings: listings.length,
      activeListings: listings.filter((l) => l.status === "active").length,
      draftListings: listings.filter((l) => l.status === "draft").length,
      archivedListings: listings.filter((l) => l.status === "archived").length,
      adsCount: listings.filter((l) => l.type === "ad").length,
      servicesCount: listings.filter((l) => l.type === "service").length,
      totalViews: 0,
      citiesBreakdown,
      categoriesBreakdown,
      dailyActivity,
    },
    users,
  };
}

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
  const rawMetrics = row.metrics || {
    views: 0,
    likes: 0,
    comments: 0,
    saves: 0,
    clicks: 0,
    follows: 0,
    updatedAt: null,
  };
  const { _threadReply, _topic, ...cleanMetrics } = rawMetrics;
  return {
    id: String(row.id),
    platform: row.platform === "threads" ? "threads" : "instagram",
    format: row.format === "reel" ? "reel" : row.format === "thread" ? "thread" : "post",
    title: String(row.title ?? ""),
    hook: String(row.hook ?? ""),
    caption: String(row.caption ?? ""),
    topic: String(row.topic ?? _topic ?? ""),
    threadReply: String(row.thread_reply ?? _threadReply ?? ""),
    designBrief: String(row.design_brief ?? ""),
    audience: row.audience || "parents",
    rubric: String(row.rubric ?? "Боли Бишкека"),
    scheduledAt: String(row.scheduled_at),
    reminderDaysBefore: row.reminder_days_before === 4 ? 4 : 3,
    status: row.status || "needs_media",
    media: Array.isArray(row.media) ? row.media : [],
    publishedUrl: row.published_url ?? null,
    publishedAt: row.published_at ?? null,
    metrics: cleanMetrics,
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

function buildAnalyticsFromPosts(
  posts: PostCard[],
  lastStatsSync: string | null,
  accountStats: ThreadsAccountStats | null = null
): AnalyticsSummary {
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
    accountStats,
    lastStatsSync,
  };
}

function isCloudOnlyRuntime(): boolean {
  if (getApiBase()) return false;
  if (typeof window === "undefined") return false;
  const port = window.location.port;
  return port !== "4789" && port !== "5173";
}

export const isCloudMode = isCloudOnlyRuntime;

async function mutateCloudPartners(
  updater: (partners: PartnerStore[]) => PartnerStore[]
): Promise<PartnerStore[]> {
  const { data, error } = await sb
    .from("smm_runtime_state")
    .select("playwright_state")
    .eq("id", "default")
    .single();
  if (error || !data) throw new Error(error?.message || "Не удалось прочитать состояние из облака");
  const pwState = data.playwright_state || {};
  const list = Array.isArray(pwState.partners) ? (pwState.partners as PartnerStore[]) : [];
  const nextList = updater(list);
  const now = new Date().toISOString();
  const { error: updErr } = await sb
    .from("smm_runtime_state")
    .update({
      playwright_state: { ...pwState, partners: nextList },
      updated_at: now,
    })
    .eq("id", "default");
  if (updErr) throw new Error(updErr.message);
  return nextList;
}

async function mutateCloudSettings(
  patch: Record<string, unknown>
): Promise<PlaywrightStatus["settings"]> {
  const { data, error } = await sb
    .from("smm_runtime_state")
    .select("settings")
    .eq("id", "default")
    .single();
  if (error || !data) throw new Error(error?.message || "Не удалось прочитать настройки из облака");
  const nextSettings = { ...(data.settings || {}), ...patch };
  const now = new Date().toISOString();
  const { error: updErr } = await sb
    .from("smm_runtime_state")
    .update({ settings: nextSettings, updated_at: now })
    .eq("id", "default");
  if (updErr) throw new Error(updErr.message);
  return nextSettings as PlaywrightStatus["settings"];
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
          metrics: {
            views: 0,
            likes: 0,
            comments: 0,
            saves: 0,
            clicks: 0,
            follows: 0,
            updatedAt: null,
            ...((payload.threadReply || "").trim()
              ? { _threadReply: (payload.threadReply || "").trim() }
              : {}),
            ...((payload.topic || "").trim() ? { _topic: (payload.topic || "").trim() } : {}),
          },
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
        const updatePayload = postToRow(payload);
        if (
          payload.threadReply !== undefined ||
          payload.topic !== undefined ||
          payload.metrics !== undefined
        ) {
          const { data: existing } = await sb
            .from("smm_posts")
            .select("metrics")
            .eq("id", id)
            .maybeSingle();
          const prevMetrics = (existing?.metrics || {}) as Record<string, unknown>;
          const { _threadReply: prevReply, _topic: prevTopic, ...prevClean } = prevMetrics;
          const nextReply =
            payload.threadReply !== undefined
              ? payload.threadReply.trim()
              : String(prevReply || "").trim();
          const nextTopic =
            payload.topic !== undefined ? payload.topic.trim() : String(prevTopic || "").trim();
          const nextClean = payload.metrics !== undefined ? payload.metrics : prevClean;
          updatePayload.metrics = {
            ...nextClean,
            ...(nextReply ? { _threadReply: nextReply } : {}),
            ...(nextTopic ? { _topic: nextTopic } : {}),
          };
        }
        const { data, error } = await sb
          .from("smm_posts")
          .update(updatePayload)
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
        const { data: existing } = await sb
          .from("smm_posts")
          .select("metrics")
          .eq("id", id)
          .maybeSingle();
        const prevReply = String(existing?.metrics?._threadReply || "").trim();
        const prevTopic = String(existing?.metrics?._topic || "").trim();
        const nextMetrics: PostMetrics & { _threadReply?: string; _topic?: string } = {
          views: Number(metrics.views ?? 0),
          likes: Number(metrics.likes ?? 0),
          comments: Number(metrics.comments ?? 0),
          saves: Number(metrics.saves ?? 0),
          clicks: Number(metrics.clicks ?? 0),
          follows: Number(metrics.follows ?? 0),
          updatedAt: new Date().toISOString(),
          ...(prevReply ? { _threadReply: prevReply } : {}),
          ...(prevTopic ? { _topic: prevTopic } : {}),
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
          sb
            .from("smm_runtime_state")
            .select("settings, playwright_state")
            .eq("id", "default")
            .maybeSingle(),
        ]);
        if (postsRes.error) throw new Error(postsRes.error.message);
        const posts = (postsRes.data ?? []).map(rowToPost);
        const accountStats =
          (rtRes.data?.playwright_state?.threads?.accountStats as ThreadsAccountStats | null) ??
          null;
        return buildAnalyticsFromPosts(
          posts,
          rtRes.data?.settings?.lastStatsSync ?? null,
          accountStats
        );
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
          pendingReplies: Array.isArray(data?.playwright_state?.pendingReplies)
            ? data.playwright_state.pendingReplies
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
    req<{ ok: boolean; updated?: number; backfilled?: number; message?: string }>(
      "/api/playwright/sync-stats",
      {
        method: "POST",
      },
      180_000
    ),
  checkReplies: () =>
    req<{ ok: boolean; replied?: number; drafted?: number; checked?: number; message?: string }>(
      "/api/playwright/check-replies",
      {
        method: "POST",
      },
      180_000
    ),
  approvePendingReply: (id: string, replyText: string) =>
    withCloudFallback(
      () =>
        req<{ ok: boolean; queued?: boolean; replied?: number; message?: string }>(
          "/api/playwright/pending-replies/approve",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id, replyText }),
          },
          120_000
        ),
      async () => {
        const { data, error } = await sb
          .from("smm_runtime_state")
          .select("playwright_state")
          .eq("id", "default")
          .single();
        if (error || !data) throw new Error(error?.message || "Не удалось прочитать состояние");
        const pwState = data.playwright_state || {};
        const list = Array.isArray(pwState.pendingReplies) ? pwState.pendingReplies : [];
        const now = new Date().toISOString();
        const nextList = list.map((r: { id: string }) =>
          r.id === id
            ? { ...r, status: "approved", suggestedReply: replyText, updatedAt: now, error: null }
            : r
        );
        const { error: updErr } = await sb
          .from("smm_runtime_state")
          .update({
            playwright_state: { ...pwState, pendingReplies: nextList },
            updated_at: now,
          })
          .eq("id", "default");
        if (updErr) throw new Error(updErr.message);
        return {
          ok: true,
          queued: true,
          message: "Одобрено! ПК отправит ответ в Threads в течение минуты.",
        };
      }
    ),
  rejectPendingReply: (id: string) =>
    withCloudFallback(
      () =>
        req<{ ok: boolean }>("/api/playwright/pending-replies/reject", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id }),
        }),
      async () => {
        const { data, error } = await sb
          .from("smm_runtime_state")
          .select("playwright_state")
          .eq("id", "default")
          .single();
        if (error || !data) throw new Error(error?.message || "Не удалось прочитать состояние");
        const pwState = data.playwright_state || {};
        const list = Array.isArray(pwState.pendingReplies) ? pwState.pendingReplies : [];
        const now = new Date().toISOString();
        const nextList = list.map((r: { id: string }) =>
          r.id === id ? { ...r, status: "rejected", updatedAt: now } : r
        );
        const { error: updErr } = await sb
          .from("smm_runtime_state")
          .update({
            playwright_state: { ...pwState, pendingReplies: nextList },
            updated_at: now,
          })
          .eq("id", "default");
        if (updErr) throw new Error(updErr.message);
        return { ok: true };
      }
    ),
  updateSettings: (settings: {
    autoPublish?: boolean;
    autoReply?: boolean;
    requireReplyApproval?: boolean;
    whatsappAutoReply?: boolean;
    maxRepliesPerHour?: number;
    maxRepliesPerPost?: number;
    replyIntervalMinutes?: number;
    deepseekApiKey?: string;
    deepseekModel?: string;
  }) =>
    withCloudFallback(
      () =>
        req<{ settings: PlaywrightStatus["settings"] }>("/api/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(settings),
        }),
      async () => {
        const safePatch: Record<string, unknown> = { ...settings };
        delete safePatch.deepseekApiKey;
        const next = await mutateCloudSettings(safePatch);
        return { settings: next };
      }
    ),
  getServerInfo: () =>
    req<{ port: number; lanIps: string[]; primaryUrl: string; dataDir: string }>(
      "/api/server-info"
    ),

  getKidoAdminOverview: async (): Promise<KidoAdminOverviewResponse> => {
    try {
      return await req<KidoAdminOverviewResponse>("/api/kido-admin/overview", undefined, 12_000);
    } catch {
      const since30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      const [usersRes, visitsRes, listingsRes] = await Promise.all([
        kidoSb.rpc("admin_get_users", { p_secret: KIDO_ADMIN_DB_SECRET }),
        kidoSb.rpc("admin_get_visits", { p_secret: KIDO_ADMIN_DB_SECRET, p_since: since30 }),
        kidoSb
          .from("listings")
          .select("id, type, status, location, created_at, category:categories(name)"),
      ]);
      if (usersRes.error || listingsRes.error) {
        throw new Error(
          usersRes.error?.message ||
            listingsRes.error?.message ||
            "Не удалось загрузить аналитику Kido Desk"
        );
      }
      return buildKidoOverviewFromCloud(
        (usersRes.data ?? []) as KidoAdminUser[],
        (visitsRes.data ?? []) as Array<{
          visitor_id: string;
          path: string;
          device: string;
          os: string;
          browser: string;
          referrer: string | null;
          created_at: string;
        }>,
        (listingsRes.data ?? []) as unknown as Array<{
          id: string;
          type: "ad" | "service";
          status: "active" | "draft" | "archived";
          location: string | null;
          created_at: string;
          category: { name: string } | { name: string }[] | null;
        }>
      );
    }
  },

  getKidoAdminFunnel: async (): Promise<KidoAdminFunnelResponse> => {
    try {
      return await req<KidoAdminFunnelResponse>("/api/kido-admin/funnel", undefined, 12_000);
    } catch {
      const { data, error } = await kidoSb.rpc("admin_get_funnel_overview", {
        p_secret: KIDO_ADMIN_DB_SECRET,
      });
      if (error || !data) {
        throw new Error(error?.message || "Не удалось загрузить данные воронки");
      }
      return {
        funnel: data as KidoAdminFunnelResponse["funnel"],
        channels: {
          pushConfigured: false,
          emailConfigured: false,
          telegramConfigured: false,
          telegramBotUsername: null,
        },
      };
    }
  },

  runKidoFunnel: async (payload: KidoFunnelRunPayload): Promise<KidoFunnelRunResponse> => {
    if (isCloudOnlyRuntime()) {
      const res = await fetch("https://kido-desk-smm.vercel.app/api/kido-admin/funnel/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(err.error || err.message || `HTTP ${res.status}`);
      }
      return res.json();
    }
    return req<KidoFunnelRunResponse>(
      "/api/kido-admin/funnel/run",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      30_000
    );
  },

  setKidoUserPlan: async (userId: string, plan: KidoUserPlan): Promise<{ user: KidoAdminUser }> => {
    try {
      return await req<{ user: KidoAdminUser }>(
        `/api/kido-admin/users/${encodeURIComponent(userId)}/plan`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ plan }),
        },
        12_000
      );
    } catch {
      const { data, error } = await kidoSb.rpc("admin_set_user_plan", {
        p_secret: KIDO_ADMIN_DB_SECRET,
        p_user_id: userId,
        p_plan: plan,
      });
      if (error || !data || (Array.isArray(data) && data.length === 0)) {
        throw new Error(error?.message || "Не удалось обновить тариф пользователя");
      }
      return { user: (Array.isArray(data) ? data[0] : data) as KidoAdminUser };
    }
  },

  setKidoUserBan: async (
    userId: string,
    banned: boolean,
    reason?: string
  ): Promise<{ user: Partial<KidoAdminUser> }> => {
    try {
      return await req<{ user: Partial<KidoAdminUser> }>(
        `/api/kido-admin/users/${encodeURIComponent(userId)}/ban`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ banned, reason: reason?.trim() || null }),
        },
        12_000
      );
    } catch {
      const { data, error } = await kidoSb.rpc("admin_set_user_ban", {
        p_secret: KIDO_ADMIN_DB_SECRET,
        p_user_id: userId,
        p_banned: banned,
        p_reason: reason?.trim() || null,
      });
      if (error || !data || (Array.isArray(data) && data.length === 0)) {
        throw new Error(error?.message || "Не удалось обновить статус блокировки");
      }
      return { user: (Array.isArray(data) ? data[0] : data) as Partial<KidoAdminUser> };
    }
  },

  deleteKidoUser: async (userId: string): Promise<{ deleted: boolean }> => {
    try {
      return await req<{ deleted: boolean }>(
        `/api/kido-admin/users/${encodeURIComponent(userId)}`,
        { method: "DELETE" },
        12_000
      );
    } catch {
      const { data, error } = await kidoSb.rpc("admin_delete_user", {
        p_secret: KIDO_ADMIN_DB_SECRET,
        p_user_id: userId,
      });
      if (error) {
        throw new Error(error?.message || "Не удалось удалить пользователя");
      }
      if (!data) {
        throw new Error("Пользователь не найден");
      }
      return { deleted: true };
    }
  },

  subscribeNotifications: (onInsert: (notif: StudioNotification) => void): (() => void) => {
    const name = `smm-notifications-live-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const channel = sb
      .channel(name)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "smm_notifications" },
        (payload) => {
          if (payload.new && typeof payload.new === "object") {
            onInsert(rowToNotif(payload.new as Record<string, unknown>));
          }
        }
      )
      .subscribe();
    return () => {
      sb.removeChannel(channel).catch(() => {});
    };
  },

  subscribeRuntimeState: (onUpdate: () => void): (() => void) => {
    const name = `smm-runtime-live-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const channel = sb
      .channel(name)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "smm_runtime_state" },
        () => onUpdate()
      )
      .subscribe();
    return () => {
      sb.removeChannel(channel).catch(() => {});
    };
  },

  isCloudMode,

  getPartners: (): Promise<PartnersStateResponse> =>
    withCloudFallback(
      () => req<PartnersStateResponse>("/api/partners", undefined, 8_000),
      async () => {
        const { data } = await sb
          .from("smm_runtime_state")
          .select("settings, playwright_state")
          .eq("id", "default")
          .maybeSingle();
        return {
          partners: (Array.isArray(data?.playwright_state?.partners)
            ? data.playwright_state.partners
            : []) as PartnerStore[],
          whatsapp: data?.playwright_state?.whatsapp ?? {
            status: "unknown",
            lastCheckedAt: null,
            message: "Управление WhatsApp доступно с ПК",
          },
          browserOpen: false,
          busy: false,
          batchRunning: false,
          whatsappAutoReply: Boolean(data?.settings?.whatsappAutoReply),
        };
      }
    ),

  createPartner: (payload: {
    name: string;
    phone: string;
    category?: string;
    websiteOrIg?: string;
    notes?: string;
  }) =>
    req<{ partner: PartnerStore }>("/api/partners", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  updatePartner: (id: string, payload: Partial<PartnerStore>) =>
    withCloudFallback(
      () =>
        req<{ partner: PartnerStore }>(`/api/partners/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
      async () => {
        const now = new Date().toISOString();
        let updated: PartnerStore | undefined;
        await mutateCloudPartners((list) =>
          list.map((p) => {
            if (p.id !== id) return p;
            updated = { ...p, ...payload, updatedAt: now };
            return updated;
          })
        );
        if (!updated) throw new Error("Магазин не найден");
        return { partner: updated };
      }
    ),

  deletePartner: (id: string) =>
    req<{ deleted: boolean }>(`/api/partners/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  openWhatsApp: () =>
    req<{ ok: boolean; status?: string; message?: string }>(
      "/api/partners/whatsapp/open",
      { method: "POST" },
      60_000
    ),

  checkWhatsAppSession: () =>
    req<{ ok: boolean; status?: string; message?: string }>(
      "/api/partners/whatsapp/check-session",
      { method: "POST" },
      30_000
    ),

  logoutWhatsApp: () =>
    req<{ ok: boolean; status?: string; message?: string }>(
      "/api/partners/whatsapp/logout",
      { method: "POST" },
      15_000
    ),

  sendPartnerMessage: (id: string, text: string) =>
    withCloudFallback(
      () =>
        req<{ ok: boolean; invalidNumber?: boolean; authRequired?: boolean; message?: string }>(
          `/api/partners/${encodeURIComponent(id)}/send`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text }),
          },
          90_000
        ),
      async () => {
        const now = new Date().toISOString();
        const manualId =
          crypto.randomUUID?.() ?? `m-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        await mutateCloudPartners((list) =>
          list.map((p) =>
            p.id === id
              ? {
                  ...p,
                  pendingManualSend: { id: manualId, text, createdAt: now },
                  updatedAt: now,
                }
              : p
          )
        );
        return {
          ok: true,
          message: "Отправлено в очередь! ПК напечатает в WhatsApp в течение 15–20 сек.",
        };
      }
    ),

  draftPartnerReply: (id: string) =>
    req<{ ok: boolean; reply?: string; suggestedStatus?: string | null; error?: string }>(
      `/api/partners/${encodeURIComponent(id)}/draft-reply`,
      { method: "POST" },
      35_000
    ),

  approvePartnerDraft: (id: string, text?: string, status?: string) =>
    withCloudFallback(
      () =>
        req<{ ok: boolean; invalidNumber?: boolean; authRequired?: boolean; message?: string }>(
          `/api/partners/${encodeURIComponent(id)}/approve-draft`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text, status }),
          },
          90_000
        ),
      async () => {
        const now = new Date().toISOString();
        await mutateCloudPartners((list) =>
          list.map((p) => {
            if (p.id !== id) return p;
            const draftText = (text && text.trim()) || p.pendingDraft?.text || "";
            if (!draftText) throw new Error("Нет текста для отправки");
            return {
              ...p,
              pendingDraft: {
                ...(p.pendingDraft || {
                  id:
                    crypto.randomUUID?.() ??
                    `d-${Date.now()}-${Math.random().toString(36).slice(2)}`,
                  createdAt: now,
                }),
                text: draftText,
                suggestedStatus:
                  (status as "agreed" | "declined" | undefined) ??
                  p.pendingDraft?.suggestedStatus ??
                  null,
                status: "approved",
                updatedAt: now,
              },
              updatedAt: now,
            };
          })
        );
        return {
          ok: true,
          message: "Одобрено! ПК отправит в WhatsApp в течение 15–20 сек.",
        };
      }
    ),

  rejectPartnerDraft: (id: string) =>
    withCloudFallback(
      () =>
        req<{ ok: boolean; message?: string }>(
          `/api/partners/${encodeURIComponent(id)}/reject-draft`,
          { method: "POST" }
        ),
      async () => {
        const now = new Date().toISOString();
        await mutateCloudPartners((list) =>
          list.map((p) =>
            p.id === id && p.pendingDraft
              ? {
                  ...p,
                  pendingDraft: {
                    ...p.pendingDraft,
                    status: "rejected",
                    updatedAt: now,
                  },
                  updatedAt: now,
                }
              : p
          )
        );
        return { ok: true, message: "Черновик отклонён." };
      }
    ),

  startPartnerOutreachBatch: (limit = 5) =>
    req<{ ok: boolean; started?: number; message?: string }>(
      "/api/partners/outreach-batch",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limit }),
      },
      15_000
    ),

  stopAllAi: (scope: "all" | "whatsapp" = "all") =>
    withCloudFallback(
      () =>
        req<{ ok: boolean; message?: string }>("/api/ai/stop-all", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ scope }),
        }),
      async () => {
        await mutateCloudSettings(
          scope === "whatsapp"
            ? { whatsappAutoReply: false }
            : { whatsappAutoReply: false, autoReply: false }
        );
        return {
          ok: true,
          message:
            scope === "whatsapp"
              ? "ИИ-агент WhatsApp остановлен (синхронизируется с ПК)."
              : "ИИ-агент остановлен (синхронизируется с ПК).",
        };
      }
    ),

  stopPartnerOutreachBatch: () =>
    req<{ ok: boolean }>("/api/partners/outreach-stop", { method: "POST" }),

  checkPartnerReplies: (autoReply?: boolean) =>
    req<{ ok: boolean; checked?: number; newReplies?: number; draftsCreated?: number; aiRepliesSent?: number; message?: string }>(
      "/api/partners/check-replies",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(autoReply !== undefined ? { autoReply } : {}),
      },
      180_000
    ),
};
