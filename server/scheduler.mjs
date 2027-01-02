function postJitterMs(postId) {
  const s = String(postId || "");
  let hash = 0;
  for (let i = 0; i < s.length; i++) {
    hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  }
  const minutes = 3 + (hash % 15); // 3..17 minutes natural delay
  return minutes * 60 * 1000;
}

function isNightTimeBishkek(nowMs) {
  // Bishkek is UTC+6 (no DST). Quiet hours: 23:30 – 08:30 local time.
  const bishkek = new Date(nowMs + 6 * 60 * 60 * 1000);
  const mins = bishkek.getUTCHours() * 60 + bishkek.getUTCMinutes();
  return mins >= 23 * 60 + 30 || mins < 8 * 60 + 30;
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function createScheduler(
  store,
  playwrightEngine,
  { whatsappEngine, kidoAdmin, onNotify, onRuntimeChanged, onPostUpdated } = {}
) {
  let timer = null;
  let running = false;
  let nextReplyCheckAtMs = Date.now() + randomInt(2, 5) * 60 * 1000;
  let nextStatsSyncAtMs = Date.now() + 8 * 60 * 1000;
  let nextWhatsappCheckAtMs = Date.now() + 25 * 1000;
  let nextAgentOutreachAtMs = Date.now() + 3 * 60 * 1000;

  function triggerWhatsappCheckSoon() {
    nextWhatsappCheckAtMs = 0;
  }

  function triggerThreadsCheckSoon() {
    nextReplyCheckAtMs = Date.now() + 20 * 1000;
  }

  async function tick() {
    if (running) return;
    running = true;
    try {
      const state = store.readState();
      const now = Date.now();

      // 1. Advance reminders: Threads only (3 days before publish; Instagram temporarily paused)
      for (const post of state.posts) {
        if (post.platform !== "threads") continue;
        if (!["planned", "needs_media", "ready"].includes(post.status)) continue;
        const scheduledMs = new Date(post.scheduledAt).getTime();
        if (Number.isNaN(scheduledMs) || scheduledMs <= now) continue;

        const leadDays = post.format === "reel" ? 4 : 3;
        const leadMs = leadDays * 24 * 60 * 60 * 1000;
        const diffMs = scheduledMs - now;

        if (diffMs <= leadMs) {
          const daysLeft = Math.max(1, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));
          const formatLabel =
            post.format === "reel"
              ? "Reels"
              : post.platform === "threads"
              ? "Пост Threads"
              : "Пост Instagram";
          const mediaNote =
            (post.media || []).length === 0
              ? " Нужно прикрепить дизайн / видео!"
              : " Медиа уже прикреплено.";

          const notif = store.createNotification({
            type: post.format === "reel" ? "reminder_reel" : "reminder_post",
            platform: post.platform,
            postId: post.id,
            priority: "normal",
            title: `Напоминание (за ${daysLeft} дн.): ${formatLabel}`,
            body: `«${post.title}».${mediaNote}`,
          });
          if (notif && onNotify) {
            onNotify(notif);
          }
        }
      }

      // 2. Auto-publish ready posts whose scheduled time has arrived (oldest first)
      if (state.settings.autoPublish && !playwrightEngine.isBusy()) {
        const isNight = isNightTimeBishkek(now);
        const dueList = state.posts
          .filter((p) => {
            if (p.platform !== "threads" || p.status !== "ready") return false;
            const schedMs = new Date(p.scheduledAt).getTime();
            if (Number.isNaN(schedMs)) return false;
            if (schedMs + postJitterMs(p.id) > now) return false;
            // Don't dump daytime posts at 00:01 AM Bishkek; wait until 08:30+ unless explicitly scheduled at night
            if (isNight && !isNightTimeBishkek(schedMs)) return false;
            return true;
          })
          .sort(
            (a, b) =>
              new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()
          );
        const due = dueList[0];
        if (due) {
          const result = await playwrightEngine.publishPost(due);
          if (!result.rateLimited) {
            const fresh = store.readState();
            const target = fresh.posts.find((p) => p.id === due.id);
            if (target) {
              if (result.ok) {
                target.status = "published";
                target.publishedAt = new Date().toISOString();
                target.publishedUrl = result.publishedUrl || null;
                target.updatedAt = new Date().toISOString();
                // Pull next comment check into the golden-hour 12–20 min window after a new post
                nextReplyCheckAtMs = Math.min(
                  nextReplyCheckAtMs,
                  now + randomInt(12, 20) * 60 * 1000
                );
              } else if (result.authRequired) {
                target.status = "paused_auth";
                target.updatedAt = new Date().toISOString();
              } else {
                target.status = "failed";
                target.updatedAt = new Date().toISOString();
              }
              store.writeState(fresh);
              await onPostUpdated?.(target);
              onRuntimeChanged?.();
            }
          }
        }
      }

      // 2.5 Process approved AI comment replies (including approvals made from Android APK)
      if (!playwrightEngine.isBusy()) {
        const pendingList = Array.isArray(state.pendingReplies) ? state.pendingReplies : [];
        const rejectedItem = pendingList.find((r) => r.status === "rejected");
        if (rejectedItem) {
          const key = `${rejectedItem.postUrl}::${rejectedItem.author}`;
          if (!store.hasRepliedComment(key)) {
            store.recordRepliedComment({
              id: key,
              postUrl: rejectedItem.postUrl,
              parentPostUrl: rejectedItem.parentPostUrl,
              author: rejectedItem.author,
              commentText: String(rejectedItem.commentText || "").slice(0, 240),
              replyText: "(пропущено: отклонено админом)",
            });
          }
          store.removePendingReply(rejectedItem.id);
          store.dismissNotificationsByTitle("reply_approval", `Ответить на коммент @${rejectedItem.author}?`);
          store.dismissNotificationsByTitle("reply_approval", `Одобрить ответ ИИ для @${rejectedItem.author}`);
          onRuntimeChanged?.();
        } else {
          const approvedItem = pendingList.find((r) => r.status === "approved");
          if (approvedItem) {
            await playwrightEngine.sendApprovedReply(approvedItem.id);
            store.dismissNotificationsByTitle("reply_approval", `Ответить на коммент @${approvedItem.author}?`);
            store.dismissNotificationsByTitle("reply_approval", `Одобрить ответ ИИ для @${approvedItem.author}`);
            onRuntimeChanged?.();
          }
        }
      }

      // 3. Auto-reply to Threads comments via DeepSeek (quiet hours + adaptive randomized human intervals)
      if (state.settings.autoReply && !playwrightEngine.isBusy()) {
        if (!isNightTimeBishkek(now) && now >= nextReplyCheckAtMs) {
          const res = await playwrightEngine.processAutoReplies({
            maxToSend: 1,
            isManual: false,
          });
          onRuntimeChanged?.();
          const hasFreshPost = state.posts.some((p) => {
            if (p.platform !== "threads" || p.status !== "published" || !p.publishedAt) {
              return false;
            }
            const pubMs = new Date(p.publishedAt).getTime();
            return !Number.isNaN(pubMs) && now - pubMs < 2 * 60 * 60 * 1000;
          });
          if (res?.hasMorePending) {
            // More unanswered comments or changed posts waiting — gentle 8–18 min pause
            nextReplyCheckAtMs = now + randomInt(8, 18) * 60 * 1000;
          } else if (hasFreshPost) {
            // Hot window within 2h of a new post — check every random 20–35 min
            nextReplyCheckAtMs = now + randomInt(20, 35) * 60 * 1000;
          } else {
            // Caught up — calm daytime interval 40–68 min
            nextReplyCheckAtMs = now + randomInt(40, 68) * 60 * 1000;
          }
        }
      }

      // 3.5 Automatic daytime Threads posts & account analytics sync (every 3.5–4.5h)
      if (!isNightTimeBishkek(now) && !playwrightEngine.isBusy() && now >= nextStatsSyncAtMs) {
        const lastSyncMs = state.settings.lastStatsSync
          ? Date.parse(state.settings.lastStatsSync)
          : 0;
        if (!lastSyncMs || Number.isNaN(lastSyncMs) || now - lastSyncMs >= 3.5 * 60 * 60 * 1000) {
          await playwrightEngine.syncStats({ isManual: false });
          onRuntimeChanged?.();
        }
        nextStatsSyncAtMs = now + randomInt(210, 270) * 60 * 1000;
      }

      // 4. Process approved WhatsApp actions from Android/PC & lightweight catch-up draft check
      if (whatsappEngine && !whatsappEngine.isBusy() && !whatsappEngine.isBatchRunning()) {
        const waReady = Boolean(whatsappEngine.isReady?.() ?? whatsappEngine.isBrowserOpen?.());
        if (waReady) {
          await whatsappEngine.processApprovedPartnerActions();
        }

        const hasActiveUnanswered =
          Boolean(state.settings.whatsappAutoReply) &&
          (state.partners || []).some((item) => {
            if (item.status !== "sent" && item.status !== "replied") return false;
            if (item.pendingDraft && item.pendingDraft.status !== "rejected") return false;
            const msgs = Array.isArray(item.messages) ? item.messages : [];
            return msgs.length > 0 && msgs[msgs.length - 1].direction === "in";
          });

        if (
          waReady &&
          hasActiveUnanswered &&
          !isNightTimeBishkek(now) &&
          now >= nextWhatsappCheckAtMs &&
          !whatsappEngine.isBusy() &&
          !whatsappEngine.isBatchRunning()
        ) {
          const siteStats = kidoAdmin
            ? await kidoAdmin
                .getOverview()
                .then((o) => o.analytics?.traffic || {})
                .catch(() => ({}))
            : {};
          await whatsappEngine.checkIncomingReplies({
            autoReply: true,
            siteStats,
          });
          nextWhatsappCheckAtMs = now + 5 * 60 * 1000;
          onRuntimeChanged?.();
        }
      }

      // 5. Autonomous AI Agent outreach to new stores (09:00–21:30 Bishkek, max 10/day, 8–15 min spacing)
      if (
        whatsappEngine &&
        state.settings.whatsappAutoReply &&
        !isNightTimeBishkek(now) &&
        now >= nextAgentOutreachAtMs &&
        !whatsappEngine.isBusy() &&
        !whatsappEngine.isBatchRunning()
      ) {
        const waReady = Boolean(whatsappEngine.isReady?.() ?? whatsappEngine.isBrowserOpen?.());
        const hasNewPartners = (state.partners || []).some((item) => item.status === "new");
        if (waReady && hasNewPartners) {
          await whatsappEngine.reachOutToNextPartner();
          nextAgentOutreachAtMs = now + randomInt(8, 15) * 60 * 1000;
          onRuntimeChanged?.();
        }
      }
    } catch (err) {
      console.error("[scheduler] tick error:", err);
    } finally {
      running = false;
    }
  }

  function start() {
    tick();
    timer = setInterval(tick, 15_000);
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return { start, stop, tick, triggerWhatsappCheckSoon, triggerThreadsCheckSoon };
}
