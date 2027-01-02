import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");

function loadDotEnv() {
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

function postToRow(post) {
  const baseMetrics = post.metrics || {
    views: 0,
    likes: 0,
    comments: 0,
    saves: 0,
    clicks: 0,
    follows: 0,
    updatedAt: null,
  };
  const { _threadReply: _omitReply, _topic: _omitTopic, ...cleanMetrics } = baseMetrics;
  const threadReply = String(post.threadReply || "").trim();
  const topic = String(post.topic || "").trim();
  const storedMetrics = {
    ...cleanMetrics,
    ...(threadReply ? { _threadReply: threadReply } : {}),
    ...(topic ? { _topic: topic } : {}),
  };
  return {
    id: post.id,
    platform: post.platform,
    format: post.format,
    title: post.title,
    hook: post.hook || "",
    caption: post.caption || "",
    design_brief: post.designBrief || "",
    audience: post.audience || "parents",
    rubric: post.rubric || "Боли Бишкека",
    scheduled_at: post.scheduledAt,
    reminder_days_before: Number(post.reminderDaysBefore ?? (post.format === "reel" ? 4 : 3)),
    status: post.status || "needs_media",
    media: Array.isArray(post.media) ? post.media : [],
    published_url: post.publishedUrl ?? null,
    published_at: post.publishedAt ?? null,
    metrics: storedMetrics,
    created_at: post.createdAt || new Date().toISOString(),
    updated_at: post.updatedAt || new Date().toISOString(),
  };
}

function rowToPost(row) {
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
    id: row.id,
    platform: row.platform,
    format: row.format,
    title: row.title,
    hook: row.hook || "",
    caption: row.caption || "",
    topic: String(row.topic ?? _topic ?? ""),
    threadReply: String(row.thread_reply ?? _threadReply ?? ""),
    designBrief: row.design_brief || "",
    audience: row.audience || "parents",
    rubric: row.rubric || "Боли Бишкека",
    scheduledAt: row.scheduled_at,
    reminderDaysBefore: row.reminder_days_before === 4 ? 4 : 3,
    status: row.status || "needs_media",
    media: Array.isArray(row.media) ? row.media : [],
    publishedUrl: row.published_url ?? null,
    publishedAt: row.published_at ?? null,
    metrics: cleanMetrics,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function notifToRow(n) {
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    body: n.body,
    post_id: n.postId ?? null,
    platform: n.platform ?? null,
    priority: n.priority || "normal",
    dismissed: Boolean(n.dismissed),
    created_at: n.createdAt || new Date().toISOString(),
  };
}

function rowToNotif(row) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    postId: row.post_id ?? null,
    platform: row.platform ?? null,
    priority: row.priority || "normal",
    dismissed: Boolean(row.dismissed),
    createdAt: row.created_at,
  };
}

const DEFAULT_SUPABASE_URL = "https://ialvmeuqxmefmfxahdvd.supabase.co";
const DEFAULT_SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlhbHZtZXVxeG1lZm1meGFoZHZkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgwNDAyOTksImV4cCI6MjExMzYxNjI5OX0.w_TvphtZxeCewlNesO_W9yMekGBUbYv0pebnorIVFYQ";

export function createSupabaseSync() {
  loadDotEnv();
  const url = process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const key =
    process.env.SUPABASE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    DEFAULT_SUPABASE_ANON_KEY;

  if (!url || !key) {
    return {
      enabled: false,
      url,
      pullState: async () => false,
      pushAllPosts: async () => {},
      pushPost: async () => {},
      deletePost: async () => {},
      pushNotification: async () => {},
      dismissNotification: async () => {},
      pushRuntimeState: async () => {},
      uploadMedia: async () => null,
      deleteMedia: async () => {},
    };
  }

  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const BUCKET = "smm-media";

  async function pushAllPosts(posts) {
    if (!Array.isArray(posts) || posts.length === 0) return;
    await supabase.from("smm_posts").upsert(posts.map(postToRow), {
      onConflict: "id",
    });
  }

  async function pushPost(post) {
    if (!post) return;
    const { error } = await supabase
      .from("smm_posts")
      .upsert(postToRow(post), { onConflict: "id" });
    if (error) console.error("[supabase-sync] pushPost error:", error.message);
  }

  async function deletePost(id) {
    const { error } = await supabase.from("smm_posts").delete().eq("id", id);
    if (error) console.error("[supabase-sync] deletePost error:", error.message);
  }

  async function pushNotification(notif) {
    if (!notif) return;
    const { error } = await supabase
      .from("smm_notifications")
      .upsert(notifToRow(notif), { onConflict: "id" });
    if (error) {
      console.error("[supabase-sync] pushNotification error:", error.message);
    }
  }

  async function dismissNotification(id) {
    const { error } = await supabase
      .from("smm_notifications")
      .update({ dismissed: true })
      .eq("id", id);
    if (error) {
      console.error("[supabase-sync] dismissNotification error:", error.message);
    }
  }

  async function pushRuntimeState(settings, playwrightState) {
    const { deepseekApiKey: _omit, ...safeSettings } = settings || {};
    const { error } = await supabase.from("smm_runtime_state").upsert(
      {
        id: "default",
        settings: safeSettings,
        playwright_state: playwrightState,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" }
    );
    if (error) {
      console.error("[supabase-sync] pushRuntimeState error:", error.message);
    }
  }

  async function uploadMedia(localFilePath, filename, mimeType) {
    try {
      const buf = fs.readFileSync(localFilePath);
      const { error } = await supabase.storage
        .from(BUCKET)
        .upload(filename, buf, {
          contentType: mimeType || "application/octet-stream",
          upsert: true,
        });
      if (error) {
        console.error("[supabase-sync] uploadMedia error:", error.message);
        return null;
      }
      const { data } = supabase.storage.from(BUCKET).getPublicUrl(filename);
      return data?.publicUrl || null;
    } catch (err) {
      console.error("[supabase-sync] uploadMedia exception:", err);
      return null;
    }
  }

  async function deleteMedia(filename) {
    if (!filename) return;
    try {
      await supabase.storage.from(BUCKET).remove([filename]);
    } catch (err) {
      console.error("[supabase-sync] deleteMedia error:", err);
    }
  }

  function buildFullRuntimePayload(local) {
    const pw = { ...(local.playwrightState || {}) };
    if (pw.whatsapp && typeof pw.whatsapp === "object") {
      const { qrDataUrl: _omitQr, ...restWa } = pw.whatsapp;
      pw.whatsapp = restWa;
    }
    return {
      ...pw,
      repliedComments: (local.repliedComments || []).slice(0, 100),
      pendingReplies: (local.pendingReplies || []).slice(0, 100),
      partners: (local.partners || []).slice(0, 100),
    };
  }

  async function pullState(store) {
    try {
      const [postsRes, notifsRes, rtRes] = await Promise.all([
        supabase.from("smm_posts").select("*").order("scheduled_at", { ascending: true }),
        supabase
          .from("smm_notifications")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(120),
        supabase
          .from("smm_runtime_state")
          .select("*")
          .eq("id", "default")
          .maybeSingle(),
      ]);

      if (postsRes.error || notifsRes.error) {
        console.error("[supabase-sync] pullState error:", {
          postsError: postsRes.error?.message,
          notifsError: notifsRes.error?.message,
        });
        return false;
      }

      const local = store.readState();
      const remotePosts = Array.isArray(postsRes.data) ? postsRes.data : [];
      const remoteNotifs = Array.isArray(notifsRes.data) ? notifsRes.data : [];

      if (remotePosts.length === 0 && local.posts.length > 0) {
        await pushAllPosts(local.posts);
        await pushRuntimeState(local.settings, buildFullRuntimePayload(local));
        return true;
      }

      if (remotePosts.length > 0) {
        const localById = new Map((local.posts || []).map((p) => [p.id, p]));
        local.posts = remotePosts.map((row) => {
          const remotePost = rowToPost(row);
          const localPost = localById.get(remotePost.id);
          // Never let a stale remote pull overwrite a locally published post
          if (localPost && localPost.status === "published" && remotePost.status !== "published") {
            pushPost(localPost).catch(() => {});
            return localPost;
          }
          return remotePost;
        });
      }
      if (remoteNotifs.length > 0) {
        local.notifications = remoteNotifs.map(rowToNotif);
      }
      if (rtRes.data) {
        if (rtRes.data.settings) {
          const remoteSettings = { ...rtRes.data.settings };
          delete remoteSettings.deepseekApiKey;
          const localKey = local.settings.deepseekApiKey || "";
          const newerIso = (a, b) => {
            const ta = a ? new Date(a).getTime() : 0;
            const tb = b ? new Date(b).getTime() : 0;
            return ta >= tb ? a : b;
          };
          const localTs = local.settings.updatedAt
            ? new Date(local.settings.updatedAt).getTime()
            : 0;
          const remoteTs = remoteSettings.updatedAt
            ? new Date(remoteSettings.updatedAt).getTime()
            : 0;
          const preferRemote = localTs === 0 || remoteTs > localTs;

          if (preferRemote) {
            local.settings = {
              ...local.settings,
              ...remoteSettings,
              deepseekApiKey: localKey,
              lastCommentCheck: newerIso(
                local.settings.lastCommentCheck,
                remoteSettings.lastCommentCheck
              ),
              lastStatsSync: newerIso(
                local.settings.lastStatsSync,
                remoteSettings.lastStatsSync
              ),
            };
          } else {
            local.settings = {
              ...local.settings,
              deepseekApiKey: localKey,
              lastCommentCheck: newerIso(
                local.settings.lastCommentCheck,
                remoteSettings.lastCommentCheck
              ),
              lastStatsSync: newerIso(
                local.settings.lastStatsSync,
                remoteSettings.lastStatsSync
              ),
            };
            if (localTs > remoteTs) {
              pushRuntimeState(local.settings, buildFullRuntimePayload(local)).catch(() => {});
            }
          }
        }
        if (rtRes.data.playwright_state) {
          const remotePw = rtRes.data.playwright_state;
          if (
            Array.isArray(remotePw.repliedComments) &&
            remotePw.repliedComments.length > 0 &&
            (!Array.isArray(local.repliedComments) || local.repliedComments.length === 0)
          ) {
            local.repliedComments = remotePw.repliedComments;
          }
          if (Array.isArray(remotePw.pendingReplies)) {
            if (!Array.isArray(local.pendingReplies)) local.pendingReplies = [];
            if (local.pendingReplies.length === 0 && remotePw.pendingReplies.length > 0) {
              local.pendingReplies = remotePw.pendingReplies.filter(
                (r) => r && r.status !== "rejected"
              );
            } else {
              const remoteById = new Map(remotePw.pendingReplies.map((r) => [r.id, r]));
              for (let i = 0; i < local.pendingReplies.length; i++) {
                const loc = local.pendingReplies[i];
                const rem = remoteById.get(loc.id);
                if (!rem) continue;
                const locTs = loc.updatedAt ? new Date(loc.updatedAt).getTime() : 0;
                const remTs = rem.updatedAt ? new Date(rem.updatedAt).getTime() : 0;
                if (
                  loc.status === "pending" &&
                  (rem.status === "approved" || rem.status === "rejected") &&
                  remTs >= locTs
                ) {
                  local.pendingReplies[i] = {
                    ...loc,
                    status: rem.status,
                    suggestedReply: rem.suggestedReply ?? loc.suggestedReply,
                    updatedAt: rem.updatedAt || new Date().toISOString(),
                  };
                }
              }
            }
          }
          if (Array.isArray(remotePw.partners) && remotePw.partners.length > 0) {
            if (!Array.isArray(local.partners) || local.partners.length === 0) {
              local.partners = remotePw.partners;
            } else {
              const remById = new Map(remotePw.partners.map((p) => [p.id, p]));
              for (let i = 0; i < local.partners.length; i++) {
                const loc = local.partners[i];
                const rem = remById.get(loc.id);
                if (!rem) continue;

                // Merge approved / rejected draft actions initiated from Android APK
                const remDraft = rem.pendingDraft;
                const locDraft = loc.pendingDraft;
                if (
                  remDraft &&
                  (remDraft.status === "approved" || remDraft.status === "rejected")
                ) {
                  const remDraftTs = remDraft.updatedAt
                    ? new Date(remDraft.updatedAt).getTime()
                    : 0;
                  const locDraftTs = locDraft?.updatedAt
                    ? new Date(locDraft.updatedAt).getTime()
                    : 0;
                  const locUpdatedTs = loc.updatedAt
                    ? new Date(loc.updatedAt).getTime()
                    : 0;
                  const sameIdPending =
                    locDraft &&
                    locDraft.id === remDraft.id &&
                    (!locDraft.status || locDraft.status === "pending");
                  if (
                    sameIdPending ||
                    (!locDraft && remDraftTs > locUpdatedTs) ||
                    (locDraft && remDraftTs >= locDraftTs)
                  ) {
                    local.partners[i] = {
                      ...local.partners[i],
                      pendingDraft: {
                        ...locDraft,
                        ...remDraft,
                      },
                    };
                  }
                }

                // Merge queued manual message from Android APK
                if (
                  rem.pendingManualSend?.id &&
                  rem.pendingManualSend?.text &&
                  local.partners[i].pendingManualSend?.id !== rem.pendingManualSend.id
                ) {
                  local.partners[i] = {
                    ...local.partners[i],
                    pendingManualSend: rem.pendingManualSend,
                  };
                }

                // Merge explicit status changes (agreed / declined) from Android APK
                if (rem.status === "agreed" || rem.status === "declined") {
                  const remTs = rem.updatedAt ? new Date(rem.updatedAt).getTime() : 0;
                  const locTs = loc.updatedAt ? new Date(loc.updatedAt).getTime() : 0;
                  if (remTs > locTs && local.partners[i].status !== rem.status) {
                    local.partners[i] = {
                      ...local.partners[i],
                      status: rem.status,
                      updatedAt: rem.updatedAt,
                    };
                  }
                }
              }
            }
          }
          let localIsNewer = false;

          for (const platform of ["instagram", "threads", "whatsapp"]) {
            const loc = local.playwrightState[platform];
            const rem = remotePw[platform];
            const locTs = loc?.lastCheckedAt ? new Date(loc.lastCheckedAt).getTime() : 0;
            const remTs = rem?.lastCheckedAt ? new Date(rem.lastCheckedAt).getTime() : 0;

            if (!locTs && remTs) {
              local.playwrightState[platform] = rem;
            } else if (locTs > remTs) {
              localIsNewer = true;
            }
          }

          if (localIsNewer) {
            pushRuntimeState(local.settings, buildFullRuntimePayload(local)).catch(() => {});
          }
        }
      }

      store.writeState(local);
      return true;
    } catch (err) {
      console.error("[supabase-sync] pullState exception:", err);
      return false;
    }
  }

  return {
    enabled: true,
    url,
    pullState,
    pushAllPosts,
    pushPost,
    deletePost,
    pushNotification,
    dismissNotification,
    pushRuntimeState,
    uploadMedia,
    deleteMedia,
  };
}
