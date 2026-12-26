function postJitterMs(postId) {
  const s = String(postId || "");
  let hash = 0;
  for (let i = 0; i < s.length; i++) {
    hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  }
  const minutes = 3 + (hash % 15); // 3..17 minutes natural delay
  return minutes * 60 * 1000;
}

export function createScheduler(store, playwrightEngine, { onNotify, onRuntimeChanged, onPostUpdated } = {}) {
  let timer = null;
  let running = false;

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

      // 2. Auto-publish ready posts whose scheduled time has arrived
      if (state.settings.autoPublish && !playwrightEngine.isBusy()) {
        const due = state.posts.find(
          (p) =>
            p.platform === "threads" &&
            p.status === "ready" &&
            new Date(p.scheduledAt).getTime() + postJitterMs(p.id) <= now
        );
        if (due) {
          const result = await playwrightEngine.publishPost(due);
          if (result.rateLimited) {
            // Keep status as "ready" so it retries after cooldown expires
            return;
          }
          const fresh = store.readState();
          const target = fresh.posts.find((p) => p.id === due.id);
          if (target) {
            if (result.ok) {
              target.status = "published";
              target.publishedAt = new Date().toISOString();
              target.publishedUrl = result.publishedUrl || null;
              target.updatedAt = new Date().toISOString();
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

      // 3. Auto-reply to Threads comments via DeepSeek (full auto)
      if (state.settings.autoReply && !playwrightEngine.isBusy()) {
        const intervalMs =
          Math.max(5, Number(state.settings.replyIntervalMinutes || 20)) * 60 * 1000;
        const lastCheckMs = state.settings.lastCommentCheck
          ? new Date(state.settings.lastCommentCheck).getTime()
          : 0;
        if (!lastCheckMs || now - lastCheckMs >= intervalMs) {
          await playwrightEngine.processAutoReplies({ maxToSend: 2 });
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
    timer = setInterval(tick, 60_000);
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return { start, stop, tick };
}
