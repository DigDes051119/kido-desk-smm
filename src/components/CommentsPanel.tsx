import { useMemo, useState } from "react";
import {
  RefreshCw,
  MessageSquareText,
  ExternalLink,
  Search,
  Sparkles,
  Check,
  X,
  Clock,
} from "lucide-react";
import { api } from "../api";
import type { PlaywrightStatus } from "../types";
import { M3Button, M3Chip } from "./M3Components";

interface CommentsPanelProps {
  status: PlaywrightStatus | null;
  onRefresh: () => Promise<void>;
}

function isSkippedReply(replyText: string): boolean {
  return String(replyText || "").startsWith("(пропущено:");
}

export function CommentsPanel({ status, onRefresh }: CommentsPanelProps) {
  const [filter, setFilter] = useState<"all" | "replied" | "skipped">("all");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [actingId, setActingId] = useState<string | null>(null);
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);

  const pendingItems = useMemo(
    () => (status?.pendingReplies || []).filter((r) => r.status !== "rejected"),
    [status?.pendingReplies]
  );

  const allComments = status?.repliedComments || [];
  const lastHourCount = useMemo(() => {
    const cutoff = Date.now() - 60 * 60 * 1000;
    return allComments.filter((c) => {
      if (isSkippedReply(c.replyText)) return false;
      const ts = new Date(c.repliedAt).getTime();
      return !Number.isNaN(ts) && ts >= cutoff;
    }).length;
  }, [allComments]);

  const answeredCount = useMemo(
    () => allComments.filter((c) => !isSkippedReply(c.replyText)).length,
    [allComments]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allComments.filter((c) => {
      const skipped = isSkippedReply(c.replyText);
      if (filter === "replied" && skipped) return false;
      if (filter === "skipped" && !skipped) return false;
      if (!q) return true;
      return (
        c.author.toLowerCase().includes(q) ||
        c.commentText.toLowerCase().includes(q) ||
        c.replyText.toLowerCase().includes(q)
      );
    });
  }, [allComments, filter, query]);

  async function handleCheckNow() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await api.checkReplies();
      setMessage(
        res.message ||
          (res.drafted
            ? `Создано черновиков на одобрение: ${res.drafted}.`
            : `Проверка завершена: новых ответов отправлено — ${res.replied ?? 0}.`)
      );
      await onRefresh();
    } catch (e) {
      setMessage(
        e instanceof Error
          ? e.message
          : "Проверка комментариев доступна с ПК, где запущен Chrome."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleApprove(id: string, fallbackText: string) {
    const text = (draftEdits[id] ?? fallbackText ?? "").trim();
    setActingId(id);
    setMessage(null);
    try {
      const res = await api.approvePendingReply(id, text);
      setMessage(
        res.message ||
          (text
            ? "Ваш ответ отправлен в Threads!"
            : "Разрешено! DeepSeek сгенерирует и отправит ответ в Threads.")
      );
      await onRefresh();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Ошибка отправки ответа");
    } finally {
      setActingId(null);
    }
  }

  async function handleReject(id: string) {
    setActingId(id);
    setMessage(null);
    try {
      await api.rejectPendingReply(id);
      setMessage("Черновик отклонён.");
      await onRefresh();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Ошибка отклонения");
    } finally {
      setActingId(null);
    }
  }

  const lastCheckLabel = status?.settings.lastCommentCheck
    ? new Date(status.settings.lastCommentCheck).toLocaleTimeString("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

  const autoReplyEnabled = Boolean(status?.settings.autoReply);

  async function handleToggleAutoCheck() {
    setBusy(true);
    setMessage(null);
    try {
      const next = !autoReplyEnabled;
      await api.updateSettings({ autoReply: next });
      setMessage(
        next
          ? "Автопроверка комментариев Threads включена (с антибаном: плавающие интервалы, ночной сон 23:30–08:30)."
          : "Автопроверка комментариев Threads поставлена на паузу."
      );
      await onRefresh();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Не удалось переключить автопроверку");
    } finally {
      setBusy(false);
    }
  }

  const modeLabel = autoReplyEnabled
    ? status?.settings.requireReplyApproval !== false
      ? `Одобрение · ${status?.settings.deepseekModel || "deepseek-flash"}`
      : `Авто · ${status?.settings.deepseekModel || "deepseek-flash"}`
    : "Пауза";

  return (
    <div
      className="view-animate"
      style={{ display: "flex", flexDirection: "column", gap: 18 }}
    >
      <header className="studio-header">
        <div>
          <h1 className="kido-page-title">Комменты · Ответы ИИ</h1>
          <p className="studio-subtitle">
            Комментарии зрителей и автоответы DeepSeek (синхронизация с Android)
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            className="kido-refresh-btn"
            onClick={onRefresh}
            disabled={busy}
            aria-label="Обновить"
          >
            <RefreshCw size={18} className={busy ? "kido-spin" : ""} />
          </button>
          <M3Button
            variant={autoReplyEnabled ? "tonal" : "danger"}
            onClick={handleToggleAutoCheck}
            disabled={busy}
          >
            <Clock size={15} />
            {autoReplyEnabled ? "Автопроверка: ВКЛ" : "Автопроверка: Пауза"}
          </M3Button>
          <M3Button variant="filled" onClick={handleCheckNow} disabled={busy}>
            <Sparkles size={15} />
            Проверить сейчас
          </M3Button>
        </div>
      </header>

      <div className="metrics-strip" aria-label="Сводка комментариев">
        <span className="metric-item">
          Ответов ИИ <strong>{answeredCount}</strong>
        </span>
        <span className="metric-sep">·</span>
        <span className="metric-item">
          За час{" "}
          <strong>
            {lastHourCount}/{status?.settings.maxRepliesPerHour ?? 6}
          </strong>
        </span>
        <span className="metric-sep">·</span>
        <span className="metric-item">
          Лимит <strong>до {status?.settings.maxRepliesPerPost ?? 10}/пост</strong>
        </span>
        <span className="metric-sep">·</span>
        <span className="metric-item">
          Режим <strong>{modeLabel}</strong>
        </span>
        <span className="metric-sep">·</span>
        <span className="metric-item">
          Проверка <strong>{lastCheckLabel}</strong>
        </span>
      </div>

      {message && <div className="m3-banner m3-banner-info">{message}</div>}

      {/* Pending Approval Queue */}
      {pendingItems.length > 0 && (
        <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Clock size={17} color="#007de4" />
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 650, color: "var(--ink-primary)" }}>
              Ждут разрешения ({pendingItems.length})
            </h2>
          </div>

          {pendingItems.map((item) => {
            const postLink = item.postUrl?.startsWith("http")
              ? item.postUrl
              : `https://www.threads.com${item.postUrl || ""}`;
            const currentText = draftEdits[item.id] ?? item.suggestedReply;
            const isWorking = actingId === item.id;
            return (
              <article
                key={item.id}
                className="m3-card"
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                  border: "1.5px solid rgba(0, 125, 228, 0.25)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <strong style={{ fontSize: 15 }}>@{item.author}</strong>
                    <M3Chip
                      tone={
                        item.status === "failed"
                          ? "error"
                          : item.status === "approved"
                          ? "primary"
                          : "warning"
                      }
                    >
                      {item.status === "failed"
                        ? "Ошибка отправки"
                        : item.status === "approved"
                        ? "ИИ отвечает…"
                        : "Ждёт разрешения (0 токенов)"}
                    </M3Chip>
                    <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                      {new Date(item.createdAt).toLocaleString("ru-RU", {
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>

                  {item.postUrl && (
                    <a
                      href={postLink}
                      target="_blank"
                      rel="noreferrer"
                      className="m3-btn m3-btn-tonal"
                      style={{ height: 32, padding: "0 12px", fontSize: 12, textDecoration: "none" }}
                    >
                      <ExternalLink size={13} />
                      Открыть в Threads
                    </a>
                  )}
                </div>

                {item.error && (
                  <div className="m3-banner m3-banner-error" style={{ padding: "8px 12px", fontSize: 12.5 }}>
                    {item.error}
                  </div>
                )}

                <div
                  style={{
                    background: "var(--bg-pill-card)",
                    borderRadius: 16,
                    padding: "12px 14px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <span style={{ fontSize: 11, fontWeight: 700, color: "var(--ink-muted)", textTransform: "uppercase", letterSpacing: "0.03em" }}>
                    Комментарий зрителя
                  </span>
                  <div style={{ fontSize: 14, lineHeight: 1.45, color: "var(--ink-primary)", whiteSpace: "pre-wrap" }}>
                    {item.commentText || "—"}
                  </div>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: "#007de4", textTransform: "uppercase", letterSpacing: "0.03em", paddingLeft: 4 }}>
                    Свой ответ (необязательно — если пусто, напишет DeepSeek)
                  </span>
                  <textarea
                    className="m3-textarea"
                    rows={3}
                    value={currentText}
                    disabled={isWorking}
                    placeholder="Оставьте пустым — после одобрения DeepSeek сам напишет и отправит ответ. Или введите свой текст вручную..."
                    onChange={(e) =>
                      setDraftEdits((prev) => ({
                        ...prev,
                        [item.id]: e.target.value,
                      }))
                    }
                  />
                </div>

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
                  <M3Button
                    variant="danger"
                    disabled={isWorking}
                    onClick={() => void handleReject(item.id)}
                  >
                    <X size={15} />
                    Отклонить
                  </M3Button>
                  <M3Button
                    variant="filled"
                    disabled={isWorking}
                    onClick={() => void handleApprove(item.id, item.suggestedReply)}
                  >
                    {currentText.trim() ? <Check size={15} /> : <Sparkles size={15} />}
                    {isWorking
                      ? "Отправляю…"
                      : currentText.trim()
                      ? "Отправить свой ответ"
                      : "Разрешить ИИ ответить"}
                  </M3Button>
                </div>
              </article>
            );
          })}
        </section>
      )}

      <div className="filter-pill-row" style={{ flexWrap: "wrap", gap: 10 }}>
        <div className="filter-pill-group">
          <button
            type="button"
            className={`filter-pill ${filter === "all" ? "active" : ""}`}
            onClick={() => setFilter("all")}
          >
            Все ({allComments.length})
          </button>
          <button
            type="button"
            className={`filter-pill ${filter === "replied" ? "active" : ""}`}
            onClick={() => setFilter("replied")}
          >
            Отвечено ИИ ({answeredCount})
          </button>
          <button
            type="button"
            className={`filter-pill ${filter === "skipped" ? "active" : ""}`}
            onClick={() => setFilter("skipped")}
          >
            Пропущено ({allComments.length - answeredCount})
          </button>
        </div>

        <div style={{ position: "relative", minWidth: 220, flex: "1 1 220px", maxWidth: 320 }}>
          <Search
            size={15}
            style={{
              position: "absolute",
              left: 14,
              top: "50%",
              transform: "translateY(-50%)",
              color: "var(--ink-muted)",
              pointerEvents: "none",
            }}
          />
          <input
            className="m3-input"
            style={{ paddingLeft: 36, height: 38, borderRadius: 999 }}
            placeholder="Поиск по @автору или тексту"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="studio-empty-state">
          <MessageSquareText
            size={28}
            style={{ marginBottom: 8, opacity: 0.45 }}
          />
          <div>
            {allComments.length === 0
              ? "Пока нет обработанных комментариев. Как только зрители напишут под постами в Threads, автоответчик DeepSeek ответит и отобразит переписку здесь и в Android APK."
              : "По выбранному фильтру или поиску ничего не найдено."}
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {filtered.map((item) => {
            const skipped = isSkippedReply(item.replyText);
            const postLink = item.postUrl?.startsWith("http")
              ? item.postUrl
              : `https://www.threads.com${item.postUrl || ""}`;
            return (
              <article
                key={item.id}
                className="m3-card"
                style={{ display: "flex", flexDirection: "column", gap: 12 }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <strong style={{ fontSize: 15 }}>@{item.author}</strong>
                    <M3Chip tone={skipped ? "secondary" : "success"}>
                      {skipped ? "Пропущено" : "Ответ ИИ"}
                    </M3Chip>
                    <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                      {new Date(item.repliedAt).toLocaleString("ru-RU", {
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>

                  {item.postUrl && (
                    <a
                      href={postLink}
                      target="_blank"
                      rel="noreferrer"
                      className="m3-btn m3-btn-tonal"
                      style={{ height: 32, padding: "0 12px", fontSize: 12, textDecoration: "none" }}
                    >
                      <ExternalLink size={13} />
                      Открыть в Threads
                    </a>
                  )}
                </div>

                {/* Viewer Comment */}
                <div
                  style={{
                    background: "var(--bg-pill-card)",
                    borderRadius: 16,
                    padding: "12px 14px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <span style={{ fontSize: 11, fontWeight: 700, color: "var(--ink-muted)", textTransform: "uppercase", letterSpacing: "0.03em" }}>
                    Комментарий зрителя
                  </span>
                  <div style={{ fontSize: 14, lineHeight: 1.45, color: "var(--ink-primary)", whiteSpace: "pre-wrap" }}>
                    {item.commentText || "—"}
                  </div>
                </div>

                {/* AI Reply */}
                <div
                  style={{
                    background: skipped ? "#f4f5f7" : "#e5f2ff",
                    borderRadius: 16,
                    padding: "12px 14px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      color: skipped ? "var(--ink-muted)" : "#007de4",
                      textTransform: "uppercase",
                      letterSpacing: "0.03em",
                    }}
                  >
                    {skipped ? "Статус" : "Ответ ИИ (DeepSeek)"}
                  </span>
                  <div style={{ fontSize: 14, lineHeight: 1.45, color: "var(--ink-primary)", whiteSpace: "pre-wrap" }}>
                    {item.replyText}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
