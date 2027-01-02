import { useState, useRef, useEffect } from "react";
import {
  X,
  Upload,
  Trash2,
  Send,
  Save,
  CheckCircle2,
  Instagram,
  AtSign,
  Video,
  Image as ImageIcon,
  Calendar,
} from "lucide-react";
import type { Audience, Platform, PostCard, PostFormat, PostStatus } from "../types";
import { api, resolveMediaUrl } from "../api";
import { AUDIENCE_META, FORMAT_META, M3Button, STATUS_META } from "./M3Components";

interface PostDetailSheetProps {
  post: PostCard | null;
  isNew?: boolean;
  defaultPlatform?: Platform;
  onClose: () => void;
  onUpdated: (post: PostCard | null, deletedId?: string) => void;
  onAuthAlert: () => void;
}

function toDatetimeLocal(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

function formatReadableDate(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "Дата не задана";
  return dt.toLocaleString("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function PostDetailSheet({
  post,
  isNew = false,
  defaultPlatform = "threads",
  onClose,
  onUpdated,
  onAuthAlert,
}: PostDetailSheetProps) {
  const initialDate = post?.scheduledAt || new Date(Date.now() + 2 * 86400000).toISOString();
  const [platform, setPlatform] = useState<Platform>(post?.platform || defaultPlatform);
  const [format, setFormat] = useState<PostFormat>(
    post?.format || (defaultPlatform === "threads" ? "thread" : "post")
  );
  const [title, setTitle] = useState(post?.title || "");
  const [hook, setHook] = useState(post?.hook || "");
  const [caption, setCaption] = useState(post?.caption || "");
  const [topic, setTopic] = useState(post?.topic || "");
  const [threadReply, setThreadReply] = useState(post?.threadReply || "");
  const [designBrief, setDesignBrief] = useState(post?.designBrief || "");
  const [audience, setAudience] = useState<Audience>(post?.audience || "parents");
  const [rubric, setRubric] = useState(post?.rubric || "Боли Бишкека");
  const [scheduledLocal, setScheduledLocal] = useState(toDatetimeLocal(initialDate));
  const [status, setStatus] = useState<PostStatus>(post?.status || "needs_media");
  const [media, setMedia] = useState(post?.media || []);
  const [webImageUrl, setWebImageUrl] = useState("");

  const [views, setViews] = useState(String(post?.metrics?.views ?? 0));
  const [likes, setLikes] = useState(String(post?.metrics?.likes ?? 0));
  const [comments, setComments] = useState(String(post?.metrics?.comments ?? 0));
  const [saves, setSaves] = useState(String(post?.metrics?.saves ?? 0));
  const [clicks, setClicks] = useState(String(post?.metrics?.clicks ?? 0));
  const [follows, setFollows] = useState(String(post?.metrics?.follows ?? 0));

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function handleSave() {
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const scheduledAt = scheduledLocal ? new Date(scheduledLocal).toISOString() : initialDate;
      const effectiveFormat: PostFormat = platform === "threads" ? "thread" : format;
      if (isNew || !post) {
        const res = await api.createPost({
          platform,
          format: effectiveFormat,
          title,
          hook,
          caption,
          topic,
          threadReply,
          designBrief,
          audience,
          rubric,
          scheduledAt,
          status,
          imageUrl: webImageUrl.trim() || undefined,
        });
        setFeedback("Карточка создана!");
        onUpdated(res.post);
      } else {
        const res = await api.updatePost(post.id, {
          platform,
          format: effectiveFormat,
          title,
          hook,
          caption,
          topic,
          threadReply,
          designBrief,
          audience,
          rubric,
          scheduledAt,
          status,
          media,
        });
        await api.saveMetrics(post.id, {
          views: Number(views) || 0,
          likes: Number(likes) || 0,
          comments: Number(comments) || 0,
          saves: Number(saves) || 0,
          clicks: Number(clicks) || 0,
          follows: Number(follows) || 0,
        });
        setFeedback("Изменения сохранены");
        onUpdated(res.post);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка сохранения");
    } finally {
      setBusy(false);
    }
  }

  async function handleUpload(files: FileList | null) {
    if (!files || !post || isNew) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.uploadMedia(post.id, Array.from(files));
      setMedia(res.post.media);
      setStatus(res.post.status);
      onUpdated(res.post);
      setFeedback("Файл прикреплён — карточка готова к публикации!");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить файл");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function handleDeleteMedia(mediaId: string) {
    if (!post) return;
    setBusy(true);
    try {
      const res = await api.deleteMedia(post.id, mediaId);
      setMedia(res.post.media);
      onUpdated(res.post);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка удаления файла");
    } finally {
      setBusy(false);
    }
  }

  async function handlePublish() {
    if (!post) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      await handleSave();
      const res = await api.publishPost(post.id);
      if (res.post) {
        setStatus(res.post.status);
        onUpdated(res.post);
      }
      if (res.ok) {
        setFeedback("Успешно опубликовано через Playwright!");
      } else if (res.authRequired) {
        setError(res.message || "Требуется повторный вход / 2FA");
        onAuthAlert();
      } else {
        setError(res.message || "Не удалось опубликовать");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка публикации");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!post) return;
    if (!confirm("Удалить эту карточку из контент-плана?")) return;
    setBusy(true);
    try {
      await api.deletePost(post.id);
      onUpdated(null, post.id);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка удаления");
    } finally {
      setBusy(false);
    }
  }

  const st = STATUS_META[status];
  const heroMedia = media[0];
  const heroUrl = heroMedia?.url ? resolveMediaUrl(heroMedia.url) : "";
  const heroIsVideo = Boolean(heroMedia?.mimeType?.startsWith("video/"));

  return (
    <div className="m3-scrim" onClick={onClose}>
      <div className="m3-sheet is-wide" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        {/* Modal Header */}
        <div className="m3-sheet-header">
          <div
            className="circle-icon-btn"
            style={{ width: 36, height: 36, cursor: "default" }}
            title={st.label}
          >
            {platform === "threads" ? (
              <AtSign size={16} strokeWidth={2.2} />
            ) : format === "reel" ? (
              <Video size={16} strokeWidth={2.2} />
            ) : (
              <Instagram size={16} strokeWidth={2.2} />
            )}
          </div>

          <h2 className="m3-sheet-title">
            {isNew ? "Новая карточка" : "Детали публикации"}
          </h2>

          <button
            type="button"
            className="circle-icon-btn is-dark"
            style={{ width: 36, height: 36 }}
            onClick={onClose}
            aria-label="Закрыть"
          >
            <X size={17} strokeWidth={2.4} />
          </button>
        </div>

        <div className="m3-sheet-body">
          {error && <div className="m3-banner m3-banner-error">{error}</div>}
          {feedback && (
            <div className="m3-banner m3-banner-success">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <CheckCircle2 size={16} />
                {feedback}
              </span>
            </div>
          )}

          <div className="modal-desktop-grid">
            {/* Left Column: Hero, Title, Parameters, Gallery */}
            <div className="modal-col">
              {/* Hero Media Card */}
              {!isNew && (
                <div className="detail-hero">
                  {heroUrl && !heroIsVideo ? (
                    <img src={heroUrl} alt={title} />
                  ) : heroUrl && heroIsVideo ? (
                    <video src={heroUrl} controls />
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, color: "var(--ink-muted)" }}>
                      <ImageIcon size={32} />
                      <span style={{ fontSize: 13, fontWeight: 500 }}>Дизайн ещё не загружен</span>
                    </div>
                  )}

                  <div className="detail-hero-top-icon">
                    {platform === "threads" ? (
                      <AtSign size={18} strokeWidth={2.2} />
                    ) : format === "reel" ? (
                      <Video size={18} strokeWidth={2.2} />
                    ) : (
                      <Instagram size={18} strokeWidth={2.2} />
                    )}
                  </div>

                  <div className="detail-hero-date-pill">
                    <Calendar size={14} strokeWidth={2.2} />
                    {formatReadableDate(scheduledLocal || initialDate)}
                  </div>

                  <div className="detail-hero-actions">
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/*,video/*"
                      multiple
                      style={{ display: "none" }}
                      onChange={(e) => handleUpload(e.target.files)}
                    />
                    <button
                      type="button"
                      className="circle-icon-btn is-yellow"
                      title="Загрузить дизайн / Reels"
                      disabled={busy}
                      onClick={() => fileRef.current?.click()}
                    >
                      <Upload size={18} strokeWidth={2.2} />
                    </button>
                    <button
                      type="button"
                      className="circle-icon-btn is-yellow"
                      title="Опубликовать через Playwright"
                      disabled={busy}
                      onClick={handlePublish}
                    >
                      <Send size={17} strokeWidth={2.2} />
                    </button>
                  </div>
                </div>
              )}

              {/* Editorial Title + Canvas Pills */}
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <h1 className="detail-main-heading">
                  {title || (isNew ? "Новая публикация" : "Без заголовка")}
                </h1>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
                  <span className="m3-chip m3-chip-on-canvas">{FORMAT_META[format]}</span>
                  <span className="m3-chip m3-chip-on-canvas">{AUDIENCE_META[audience]}</span>
                  <span className="m3-chip m3-chip-on-canvas">{st.label}</span>
                  {rubric && <span className="m3-chip m3-chip-on-canvas">{rubric}</span>}
                </div>
              </div>

              {/* Card 1: Parameters */}
              <div className="m3-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div className="modal-form-row">
                  <div className="m3-field">
                    <label>Площадка</label>
                    <select
                      className="m3-select"
                      value={platform}
                      onChange={(e) => {
                        const p = e.target.value as Platform;
                        setPlatform(p);
                        if (p === "threads") setFormat("thread");
                        else if (format === "thread") setFormat("post");
                      }}
                    >
                      <option value="threads">Threads</option>
                      {!isNew && platform === "instagram" && (
                        <option value="instagram">Instagram</option>
                      )}
                    </select>
                  </div>

                  <div className="m3-field">
                    <label>Формат</label>
                    <select
                      className="m3-select"
                      value={platform === "threads" ? "thread" : format}
                      disabled={platform === "threads"}
                      onChange={(e) => setFormat(e.target.value as PostFormat)}
                    >
                      {platform === "instagram" ? (
                        <>
                          <option value="post">Пост (за 3 дн.)</option>
                          <option value="reel">Reels (за 4 дн.)</option>
                        </>
                      ) : (
                        <option value="thread">Threads (за 3 дн.)</option>
                      )}
                    </select>
                  </div>
                </div>

                <div className="modal-form-row">
                  <div className="m3-field">
                    <label>Дата и время</label>
                    <input
                      type="datetime-local"
                      className="m3-input"
                      value={scheduledLocal}
                      onChange={(e) => setScheduledLocal(e.target.value)}
                    />
                  </div>
                  <div className="m3-field">
                    <label>Статус</label>
                    <select
                      className="m3-select"
                      value={status}
                      onChange={(e) => setStatus(e.target.value as PostStatus)}
                    >
                      <option value="planned">Запланировано</option>
                      <option value="needs_media">Нужен дизайн</option>
                      <option value="ready">Готово</option>
                      <option value="published">Опубликовано</option>
                      <option value="paused_auth">Нужен вход / 2FA</option>
                    </select>
                  </div>
                </div>

                <div className="modal-form-row">
                  <div className="m3-field">
                    <label>Аудитория</label>
                    <select
                      className="m3-select"
                      value={audience}
                      onChange={(e) => setAudience(e.target.value as Audience)}
                    >
                      <option value="parents">Родители</option>
                      <option value="kids_shops">Магазины одежды/игрушек</option>
                      <option value="furniture_shops">Детская мебель</option>
                    </select>
                  </div>
                  <div className="m3-field">
                    <label>Рубрика</label>
                    <input
                      className="m3-input"
                      value={rubric}
                      onChange={(e) => setRubric(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              {/* Card 3: Gallery / Attachments */}
              <div className="m3-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <strong style={{ fontSize: 14 }}>Галерея медиа ({media.length})</strong>
                  {!isNew && (
                    <M3Button
                      variant="tonal"
                      onClick={() => fileRef.current?.click()}
                      disabled={busy}
                    >
                      <Upload size={14} />
                      Загрузить
                    </M3Button>
                  )}
                </div>

                {isNew && (
                  <div className="m3-field">
                    <label>Ссылка на фото из интернета (для Threads, опционально)</label>
                    <input
                      className="m3-input"
                      value={webImageUrl}
                      onChange={(e) => setWebImageUrl(e.target.value)}
                      placeholder="https://images.unsplash.com/..."
                    />
                  </div>
                )}

                {media.length > 0 ? (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {media.map((m) => (
                      <div key={m.id} className="studio-media-tile">
                        {m.mimeType?.startsWith("video/") ? (
                          <video
                            src={resolveMediaUrl(m.url)}
                            style={{ width: "100%", height: "100%", objectFit: "cover" }}
                          />
                        ) : (
                          <img
                            src={resolveMediaUrl(m.url)}
                            alt=""
                            style={{ width: "100%", height: "100%", objectFit: "cover" }}
                          />
                        )}
                        <button
                          type="button"
                          className="studio-media-del"
                          onClick={() => handleDeleteMedia(m.id)}
                          aria-label="Удалить медиа"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p style={{ margin: 0, fontSize: 12.5, color: "var(--ink-secondary)" }}>
                    {isNew
                      ? "Сначала сохраните карточку, затем прикрепите готовый дизайн или видео."
                      : "Пока нет файлов. Нажмите кнопку загрузки, чтобы прикрепить дизайн или видео Reels."}
                  </p>
                )}
              </div>
            </div>

            {/* Right Column: Text & Brief, Metrics */}
            <div className="modal-col">
              {/* Card 2: Text & Brief */}
              <div className="m3-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div className="m3-field">
                  <label>Заголовок (тема)</label>
                  <input
                    className="m3-input"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Например: Топ-5 парков Бишкека с коляской"
                  />
                </div>

                <div className="m3-field">
                  <label>Хук (первая строка / 2 секунды)</label>
                  <input
                    className="m3-input"
                    value={hook}
                    onChange={(e) => setHook(e.target.value)}
                  />
                </div>

                <div className="m3-field">
                  <label>Текст публикации</label>
                  <textarea
                    className="m3-textarea"
                    rows={7}
                    value={caption}
                    onChange={(e) => setCaption(e.target.value)}
                  />
                </div>

                {platform === "threads" && (
                  <>
                    <div className="m3-field">
                      <label>Тема в Threads (сообщество)</label>
                      <input
                        className="m3-input"
                        value={topic}
                        onChange={(e) => setTopic(e.target.value)}
                        placeholder="Например: Бишкек, Мамы Бишкека, Кыргызстан"
                      />
                    </div>
                    <div className="m3-field">
                      <label>Дополнить ветку (2-й пост со ссылкой на сайт)</label>
                      <textarea
                        className="m3-textarea"
                        rows={3}
                        value={threadReply}
                        onChange={(e) => setThreadReply(e.target.value)}
                        placeholder="Этот текст Playwright автоматически добавит через кнопку «Дополните ветку» под основным постом."
                      />
                    </div>
                  </>
                )}

                <div className="m3-field">
                  <label>ТЗ для дизайна / Сценарий Reels</label>
                  <textarea
                    className="m3-textarea"
                    rows={7}
                    value={designBrief}
                    onChange={(e) => setDesignBrief(e.target.value)}
                  />
                </div>
              </div>

              {/* Card 4: Metrics */}
              {!isNew && (
                <div className="m3-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <strong style={{ fontSize: 14 }}>Статистика публикации</strong>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
                    {[
                      { label: "Просмотры", v: views, s: setViews },
                      { label: "Лайки", v: likes, s: setLikes },
                      { label: "Комменты", v: comments, s: setComments },
                      { label: "Сохранения", v: saves, s: setSaves },
                      { label: "Клики", v: clicks, s: setClicks },
                      { label: "Подписки", v: follows, s: setFollows },
                    ].map((f) => (
                      <div key={f.label} className="m3-field">
                        <label>{f.label}</label>
                        <input
                          type="number"
                          className="m3-input"
                          value={f.v}
                          onChange={(e) => f.s(e.target.value)}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Floating White Pill Footer Bar */}
        <div className="m3-sheet-footer-wrap">
          <div className="m3-sheet-footer">
            {!isNew && (
              <button
                type="button"
                className="circle-icon-btn"
                style={{ width: 38, height: 38, background: "#fee2e2", color: "#991b1b" }}
                onClick={handleDelete}
                disabled={busy}
                title="Удалить карточку"
                aria-label="Удалить карточку"
              >
                <Trash2 size={16} />
              </button>
            )}
            <div style={{ flex: 1 }} />
            <M3Button variant="filled" onClick={handleSave} disabled={busy}>
              <Save size={14} />
              Сохранить
            </M3Button>
            {!isNew && (
              <M3Button variant="yellow" onClick={handlePublish} disabled={busy}>
                <Send size={14} />
                Выложить
              </M3Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
