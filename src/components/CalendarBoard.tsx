import { useMemo, useState } from "react";
import { Plus, ChevronRight, Instagram, AtSign, Video, Image as ImageIcon, RefreshCw } from "lucide-react";
import type { AnalyticsSummary, Platform, PostCard } from "../types";
import { AUDIENCE_META, FORMAT_META, STATUS_META, StatusDot } from "./M3Components";
import { resolveMediaUrl } from "../api";

interface CalendarBoardProps {
  platform: Platform;
  range: "week" | "month";
  onRangeChange: (r: "week" | "month") => void;
  posts: PostCard[];
  analytics: AnalyticsSummary | null;
  loading: boolean;
  onSelectPost: (post: PostCard) => void;
  onCreateNew: () => void;
  onOpenNotifications: () => void;
  onSyncStats?: () => Promise<string | void>;
  unreadCount: number;
}

function formatCardDateTime(iso: string): string {
  const dt = new Date(iso);
  const now = new Date();
  const key = dt.toISOString().slice(0, 10);
  const todayKey = now.toISOString().slice(0, 10);
  const tmrKey = new Date(now.getTime() + 86400000).toISOString().slice(0, 10);
  const timeStr = dt.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  if (key === todayKey) return `Сегодня · ${timeStr}`;
  if (key === tmrKey) return `Завтра · ${timeStr}`;
  const dayStr = dt.toLocaleDateString("ru-RU", { weekday: "short", day: "numeric", month: "short" });
  const cap = dayStr.charAt(0).toUpperCase() + dayStr.slice(1);
  return `${cap} · ${timeStr}`;
}

function pluralizePosts(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} публикация`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} публикации`;
  return `${n} публикаций`;
}

function daysUntil(iso: string): number {
  const diff = new Date(iso).getTime() - Date.now();
  return Math.ceil(diff / 86400000);
}

function startOfWeekKey(iso: string): { key: string; start: Date; end: Date } {
  const d = new Date(iso);
  const local = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = (local.getDay() + 6) % 7; // Monday = 0
  const start = new Date(local);
  start.setDate(local.getDate() - day);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  const key = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`;
  return { key, start, end };
}

function formatWeekLabel(start: Date, end: Date, index: number): string {
  const sameMonth = start.getMonth() === end.getMonth();
  const sStr = sameMonth
    ? String(start.getDate())
    : start.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
  const eStr = end.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
  return `Неделя ${index + 1} · ${sStr}–${eStr}`;
}

export function CalendarBoard({
  platform,
  range,
  onRangeChange,
  posts,
  analytics,
  loading,
  onSelectPost,
  onCreateNew,
  onSyncStats,
}: CalendarBoardProps) {
  const [formatFilter, setFormatFilter] = useState<"all" | "post" | "reel">("all");
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const pStats = analytics?.byPlatform[platform];
  const accountStats = analytics?.accountStats;

  async function handleSyncStats() {
    if (!onSyncStats || syncing) return;
    setSyncing(true);
    setSyncMsg(null);
    try {
      const msg = await onSyncStats();
      if (msg) setSyncMsg(msg);
    } catch (e) {
      setSyncMsg(e instanceof Error ? e.message : "Ошибка сбора статистики");
    } finally {
      setSyncing(false);
    }
  }

  const filteredPosts = useMemo(() => {
    const sorted = [...posts].sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
    if (platform === "threads" || formatFilter === "all") return sorted;
    return sorted.filter((p) => p.format === formatFilter);
  }, [posts, platform, formatFilter]);

  const weeklyGroups = useMemo(() => {
    if (range !== "month") return [];
    const map = new Map<string, { start: Date; end: Date; posts: PostCard[] }>();
    for (const p of filteredPosts) {
      const { key, start, end } = startOfWeekKey(p.scheduledAt);
      const existing = map.get(key);
      if (existing) existing.posts.push(p);
      else map.set(key, { start, end, posts: [p] });
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value], idx) => ({
        key,
        label: formatWeekLabel(value.start, value.end, idx),
        posts: value.posts,
      }));
  }, [filteredPosts, range]);

  function renderCard(post: PostCard, idx: number) {
    const st = STATUS_META[post.status];
    const left = daysUntil(post.scheduledAt);
    const isVideo = post.media?.[0]?.mimeType?.startsWith("video/");
    const thumb = post.media?.[0]?.url ? resolveMediaUrl(post.media[0].url) : "";
    const showReminder = left > 0 && post.status !== "published";
    const isUrgent = showReminder && left <= post.reminderDaysBefore;
    const delay = `${Math.min(idx, 6) * 40}ms`;

    return (
      <article
        key={post.id}
        className="editorial-card"
        style={{ animationDelay: delay }}
        onClick={() => onSelectPost(post)}
      >
        <div className="editorial-card-head">
          <div className="editorial-card-icon">
            {post.platform === "threads" ? (
              <AtSign size={18} strokeWidth={2.2} />
            ) : post.format === "reel" ? (
              <Video size={18} strokeWidth={2.2} />
            ) : (
              <Instagram size={18} strokeWidth={2.2} />
            )}
          </div>
          <div className="editorial-card-title-wrap">
            <div className="editorial-card-title">{post.title}</div>
            <div className="editorial-card-sub">
              {formatCardDateTime(post.scheduledAt)} · {post.rubric || "Kido Desk"}
            </div>
          </div>
          <StatusDot color={st.dot} title={st.label} />
        </div>

        <div className="editorial-card-tags">
          <span className="editorial-card-tag">{FORMAT_META[post.format]}</span>
          <span className="editorial-card-tag">{AUDIENCE_META[post.audience]}</span>
          <span className="editorial-card-tag">{st.label}</span>
          {post.platform === "threads" && post.topic?.trim() && (
            <span className="editorial-card-tag">#{post.topic.trim()}</span>
          )}
          {post.platform === "threads" && post.threadReply?.trim() && (
            <span className="editorial-card-tag">+ ветка</span>
          )}
          {post.status === "published" &&
            ((post.metrics?.views || 0) > 0 ||
              (post.metrics?.likes || 0) > 0 ||
              (post.metrics?.comments || 0) > 0) && (
              <span className="editorial-card-tag">
                👁 {post.metrics?.views || 0} · ❤ {post.metrics?.likes || 0} · 💬 {post.metrics?.comments || 0}
              </span>
            )}
          {showReminder && (
            <span className={`editorial-card-tag ${isUrgent ? "is-urgent" : ""}`}>
              За {post.reminderDaysBefore} дн.
            </span>
          )}
        </div>

        <div className="editorial-card-media">
          {thumb && !isVideo ? (
            <img src={thumb} alt={post.title} />
          ) : (
            <div className="editorial-card-placeholder">
              <div style={{ color: "var(--ink-muted)" }}>
                {isVideo ? <Video size={22} /> : <ImageIcon size={22} />}
              </div>
              {(post.hook || post.caption) && (
                <div className="editorial-card-hook">{post.hook || post.caption}</div>
              )}
            </div>
          )}

          <button
            type="button"
            className="yellow-details-pill"
            onClick={(e) => {
              e.stopPropagation();
              onSelectPost(post);
            }}
          >
            Детали
            <span className="yellow-details-arrow">
              <ChevronRight size={14} strokeWidth={2.6} />
            </span>
          </button>
        </div>
      </article>
    );
  }

  return (
    <div key={`${platform}-${range}`} className="view-animate" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Header */}
      <header className="studio-header">
        <div>
          <h1 className="kido-page-title">
            {platform === "instagram" ? "Instagram · Контент-план" : "Threads · Контент-план"}
          </h1>
          <p className="studio-subtitle">
            План публикаций, черновики и статус автопостинга
          </p>
        </div>

        {pStats && (
          <div className="metrics-strip" aria-label="Сводка показателей">
            {accountStats && (
              <>
                <span className="metric-item">
                  Подписчики <strong>{accountStats.followers}</strong>
                </span>
                <span className="metric-sep">·</span>
              </>
            )}
            <span className="metric-item">
              Просмотры <strong>{pStats.views}</strong>
            </span>
            <span className="metric-sep">·</span>
            <span className="metric-item">
              Лайки <strong>{pStats.likes}</strong>
            </span>
            <span className="metric-sep">·</span>
            <span className="metric-item">
              Комменты <strong>{pStats.comments}</strong>
            </span>
          </div>
        )}
      </header>

      {platform === "threads" && (
        <div
          className="m3-card"
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            padding: "14px 18px",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <strong style={{ fontSize: 14.5 }}>
              Аналитика аккаунта @{accountStats?.username || "kido_desk"}
            </strong>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, fontSize: 12.5, color: "var(--ink-secondary)" }}>
              <span>Подписчики: <strong>{accountStats?.followers ?? 0}</strong></span>
              <span>Просмотры: <strong>{pStats?.views ?? 0}</strong></span>
              <span>Ср./пост: <strong>{accountStats?.avgViews ?? 0}</strong></span>
              <span>Лайки: <strong>{pStats?.likes ?? 0}</strong></span>
              <span>Комменты: <strong>{pStats?.comments ?? 0}</strong></span>
              {accountStats?.topPostTitle && (accountStats.topPostViews || 0) > 0 && (
                <span>
                  Топ: «{accountStats.topPostTitle}» ({accountStats.topPostViews} просм.)
                </span>
              )}
              {analytics?.lastStatsSync && (
                <span style={{ color: "var(--ink-muted)" }}>
                  Обновлено: {new Date(analytics.lastStatsSync).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                </span>
              )}
            </div>
            {syncMsg && (
              <span style={{ fontSize: 12.5, color: "var(--ink-primary)", marginTop: 2 }}>
                {syncMsg}
              </span>
            )}
          </div>
          {onSyncStats && (
            <button
              type="button"
              className="filter-pill"
              onClick={handleSyncStats}
              disabled={syncing}
              style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
            >
              <RefreshCw size={14} className={syncing ? "kido-spin" : ""} />
              {syncing ? "Собираю…" : "Обновить анализ"}
            </button>
          )}
        </div>
      )}

      {/* Filter Pill Row (scrollable single line on mobile) */}
      <div className="filter-pill-row">
        <div className="filter-pill-group">
          <button
            type="button"
            className={`filter-pill ${range === "week" ? "active" : ""}`}
            onClick={() => onRangeChange("week")}
          >
            Неделя
          </button>
          <button
            type="button"
            className={`filter-pill ${range === "month" ? "active" : ""}`}
            onClick={() => onRangeChange("month")}
          >
            Месяц
          </button>

          {platform === "instagram" && (
            <>
              <span className="filter-divider" aria-hidden="true" />
              <button
                type="button"
                className={`filter-pill ${formatFilter === "all" ? "active" : ""}`}
                onClick={() => setFormatFilter("all")}
              >
                Все
              </button>
              <button
                type="button"
                className={`filter-pill ${formatFilter === "post" ? "active" : ""}`}
                onClick={() => setFormatFilter("post")}
              >
                Посты
              </button>
              <button
                type="button"
                className={`filter-pill ${formatFilter === "reel" ? "active" : ""}`}
                onClick={() => setFormatFilter("reel")}
              >
                Reels
              </button>
            </>
          )}
        </div>

        <button type="button" className="filter-pill is-add desktop-only-add" onClick={onCreateNew}>
          <Plus size={15} strokeWidth={2.6} />
          Добавить
        </button>
      </div>

      {/* Cards Area */}
      {loading ? (
        <div className="studio-empty-state">Загрузка контент-плана…</div>
      ) : filteredPosts.length === 0 ? (
        <div className="studio-empty-state">
          На выбранный период публикаций нет. Нажмите «Добавить», чтобы создать карточку.
        </div>
      ) : range === "week" ? (
        <div className="editorial-card-grid">
          {filteredPosts.map((post, idx) => renderCard(post, idx))}
        </div>
      ) : (
        weeklyGroups.map((wg) => (
          <section key={wg.key} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="week-group-header">
              <h2 className="day-group-title">{wg.label}</h2>
              <span className="week-count-pill">{pluralizePosts(wg.posts.length)}</span>
            </div>
            <div className="editorial-card-grid">
              {wg.posts.map((post, idx) => renderCard(post, idx))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
