import { useState, useEffect } from "react";
import {
  LogIn,
  ShieldCheck,
  BarChart3,
  Smartphone,
  BellRing,
  RefreshCw,
  Globe,
  MessageSquareText,
} from "lucide-react";
import { api, getApiBase, setApiBase } from "../api";
import type { AnalyticsSummary, Platform, PlaywrightStatus } from "../types";
import { M3Button, M3Chip } from "./M3Components";

interface PlaywrightPanelProps {
  status: PlaywrightStatus | null;
  analytics: AnalyticsSummary | null;
  onRefresh: () => Promise<void>;
}

function sessionTone(s: string): "success" | "error" | "secondary" {
  if (s === "logged_in") return "success";
  if (s === "needs_relogin") return "error";
  return "secondary";
}

function sessionLabel(s: string): string {
  if (s === "logged_in") return "Сессия активна";
  if (s === "needs_relogin") return "Нужен вход / 2FA";
  return "Не проверялось";
}

export function PlaywrightPanel({
  status,
  analytics,
  onRefresh,
}: PlaywrightPanelProps) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [lanUrl, setLanUrl] = useState<string>("");
  const [customServerUrl, setCustomServerUrl] = useState<string>(getApiBase());
  const [dsKeyInput, setDsKeyInput] = useState<string>("");
  const [dsModelInput, setDsModelInput] = useState<string>(
    status?.settings.deepseekModel || "deepseek-flash"
  );
  const [maxRepliesInput, setMaxRepliesInput] = useState<string>(
    String(status?.settings.maxRepliesPerHour ?? 6)
  );
  const [maxPerPostInput, setMaxPerPostInput] = useState<string>(
    String(status?.settings.maxRepliesPerPost ?? 10)
  );

  useEffect(() => {
    if (status?.settings.deepseekModel) setDsModelInput(status.settings.deepseekModel);
    if (status?.settings.maxRepliesPerHour !== undefined) {
      setMaxRepliesInput(String(status.settings.maxRepliesPerHour));
    }
    if (status?.settings.maxRepliesPerPost !== undefined) {
      setMaxPerPostInput(String(status.settings.maxRepliesPerPost));
    }
  }, [
    status?.settings.deepseekModel,
    status?.settings.maxRepliesPerHour,
    status?.settings.maxRepliesPerPost,
  ]);

  useEffect(() => {
    api
      .getServerInfo()
      .then((info) => setLanUrl(info.primaryUrl))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!status?.busy) return;
    const timer = setInterval(() => {
      onRefresh().catch(() => {});
    }, 3000);
    return () => clearInterval(timer);
  }, [status?.busy, onRefresh]);

  async function runAction(fn: () => Promise<unknown>, okMsg: string) {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
      setMessage(okMsg);
      await onRefresh();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setBusy(false);
    }
  }

  const pw = status?.playwrightState;

  return (
    <div className="view-animate" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <header className="studio-header">
        <div>
          <h1 className="kido-page-title">Playwright · Автоматизация</h1>
          <p className="studio-subtitle">
            Локальная авторизация, проверка 2FA и синхронизация с Android
          </p>
        </div>
        <button
          type="button"
          className="kido-refresh-btn"
          onClick={onRefresh}
          disabled={busy}
          aria-label="Обновить"
        >
          <RefreshCw size={18} className={busy ? "kido-spin" : ""} />
        </button>
      </header>

      {message && <div className="m3-banner m3-banner-info">{message}</div>}

      {/* Sessions */}
      <div className="editorial-card-grid">
        {(["threads"] as Platform[]).map((p) => {
          const info = pw?.[p];
          const label = p === "instagram" ? "Instagram" : "Threads";
          return (
            <div key={p} className="m3-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <strong style={{ fontSize: 18, letterSpacing: "-0.02em" }}>{label}</strong>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <M3Chip tone={status?.browserOpen?.[p] ? "success" : "secondary"}>
                    {status?.browserOpen?.[p] ? "Chrome открыт" : "Chrome закрыт"}
                  </M3Chip>
                  <M3Chip tone={sessionTone(info?.status || "unknown")}>
                    {sessionLabel(info?.status || "unknown")}
                  </M3Chip>
                </div>
              </div>
              <p style={{ margin: 0, fontSize: 13.5, color: "var(--ink-secondary)", lineHeight: 1.45 }}>
                {info?.message || "Войдите один раз вручную в открывшемся окне Chrome."}
                {info?.lastCheckedAt && (
                  <span style={{ display: "block", fontSize: 12, color: "var(--ink-muted)", marginTop: 4 }}>
                    Проверено: {new Date(info.lastCheckedAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}
                  </span>
                )}
              </p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <M3Button
                  variant="outlined"
                  disabled={busy}
                  onClick={() =>
                    runAction(
                      () => api.openBrowser(p),
                      `Браузер Chrome для ${label} открыт и будет оставаться активным.`
                    )
                  }
                >
                  <Globe size={15} />
                  Открыть Chrome
                </M3Button>
                <M3Button
                  variant="filled"
                  disabled={busy}
                  onClick={() =>
                    runAction(
                      () => api.startLogin(p),
                      `Открыто окно Chrome для входа в ${label}. Войдите и подтвердите 2FA.`
                    )
                  }
                >
                  <LogIn size={15} />
                  Войти вручную
                </M3Button>
                <M3Button
                  variant="tonal"
                  disabled={busy}
                  onClick={() =>
                    runAction(
                      () => api.checkSession(p),
                      `Проверка сессии ${label} завершена.`
                    )
                  }
                >
                  <ShieldCheck size={15} />
                  Проверить
                </M3Button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Controls */}
      <div
        className="m3-card"
        style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 14 }}
      >
        <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", fontSize: 14, fontWeight: 600 }}>
          <input
            type="checkbox"
            checked={Boolean(status?.settings.autoPublish)}
            onChange={(e) =>
              runAction(
                () => api.updateSettings({ autoPublish: e.target.checked }),
                e.target.checked
                  ? "Автопубликация по расписанию включена."
                  : "Автопубликация по расписанию выключена."
              )
            }
            style={{ width: 18, height: 18, accentColor: "#007de4" }}
          />
          Автопубликация готовых карточек
        </label>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <M3Button
            variant="yellow"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setMessage(null);
              try {
                const res = await api.syncStats();
                setMessage(
                  res.message ||
                    `Сбор статистики завершён (обновлено постов: ${res.updated ?? 0}).`
                );
                await onRefresh();
              } catch (e) {
                setMessage(e instanceof Error ? e.message : "Ошибка");
              } finally {
                setBusy(false);
              }
            }}
          >
            <BarChart3 size={15} />
            Собрать статистику
          </M3Button>
          <M3Button
            variant="tonal"
            disabled={busy}
            onClick={() =>
              runAction(
                () => api.testNotification(),
                "Тестовое уведомление отправлено на десктоп и Android."
              )
            }
          >
            <BellRing size={15} />
            Тест уведомления
          </M3Button>
        </div>
      </div>

      {/* DeepSeek Auto-Reply Card */}
      <div className="m3-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <MessageSquareText size={18} color="var(--ink-primary)" />
            <strong style={{ fontSize: 15 }}>Автоответчик на комментарии (DeepSeek)</strong>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <M3Chip tone={status?.settings.hasDeepseekKey ? "success" : "warning"}>
              {status?.settings.hasDeepseekKey
                ? `Ключ: ${status.settings.deepseekKeyMasked || "подключён"}`
                : "Нет ключа"}
            </M3Chip>
            <M3Chip tone="primary">{status?.settings.deepseekModel || "deepseek-flash"}</M3Chip>
          </div>
        </div>

        <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", fontSize: 14, fontWeight: 600 }}>
          <input
            type="checkbox"
            checked={Boolean(status?.settings.autoReply)}
            onChange={(e) =>
              runAction(
                () => api.updateSettings({ autoReply: e.target.checked }),
                e.target.checked
                  ? "Автоответ на комментарии Threads включён (полный автомат)."
                  : "Автоответ на комментарии Threads поставлен на паузу."
              )
            }
            style={{ width: 18, height: 18, accentColor: "#007de4" }}
          />
          Автоответ на комментарии Threads (DeepSeek)
        </label>

        <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", fontSize: 13.5, fontWeight: 500 }}>
          <input
            type="checkbox"
            checked={status?.settings.requireReplyApproval !== false}
            onChange={(e) =>
              runAction(
                () => api.updateSettings({ requireReplyApproval: e.target.checked }),
                e.target.checked
                  ? "Включено обязательное одобрение ответов ИИ перед отправкой."
                  : "Ответы ИИ будут отправляться без ручного одобрения."
              )
            }
            style={{ width: 18, height: 18, accentColor: "#007de4" }}
          />
          Спрашивать разрешение до генерации ответа ИИ (экономит токены)
        </label>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input
            type="password"
            className="m3-input"
            style={{ maxWidth: 260 }}
            value={dsKeyInput}
            onChange={(e) => setDsKeyInput(e.target.value)}
            placeholder="Новый DeepSeek API ключ (sk-...)"
          />
          <select
            className="m3-select"
            style={{ maxWidth: 180 }}
            value={dsModelInput}
            onChange={(e) => setDsModelInput(e.target.value)}
          >
            <option value="deepseek-flash">deepseek-flash (дешёвая)</option>
            <option value="deepseek-v4-pro">deepseek-v4-pro</option>
          </select>
          <input
            type="number"
            min={1}
            max={20}
            className="m3-input"
            style={{ width: 88 }}
            value={maxRepliesInput}
            onChange={(e) => setMaxRepliesInput(e.target.value)}
            title="Лимит ответов в час"
          />
          <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>отв./час</span>
          <input
            type="number"
            min={1}
            max={50}
            className="m3-input"
            style={{ width: 88 }}
            value={maxPerPostInput}
            onChange={(e) => setMaxPerPostInput(e.target.value)}
            title="Максимум первых комментариев на 1 пост"
          />
          <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>на пост</span>
          <M3Button
            variant="filled"
            disabled={busy}
            onClick={() =>
              runAction(async () => {
                await api.updateSettings({
                  ...(dsKeyInput.trim() ? { deepseekApiKey: dsKeyInput.trim() } : {}),
                  deepseekModel: dsModelInput,
                  maxRepliesPerHour: Math.max(1, Math.min(20, Number(maxRepliesInput) || 6)),
                  maxRepliesPerPost: Math.max(1, Math.min(50, Number(maxPerPostInput) || 10)),
                });
                setDsKeyInput("");
              }, "Настройки DeepSeek автоответчика сохранены.")
            }
          >
            Сохранить
          </M3Button>
          <M3Button
            variant="yellow"
            disabled={busy}
            onClick={() =>
              runAction(
                () => api.checkReplies(),
                "Проверка комментариев Threads завершена."
              )
            }
          >
            <MessageSquareText size={15} />
            Проверить сейчас
          </M3Button>
        </div>

        {(status?.repliedComments || []).length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 190, overflowY: "auto" }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-muted)" }}>
              Последние автоответы ({status?.repliedComments?.length}):
            </span>
            {(status?.repliedComments || []).slice(0, 8).map((rc) => (
              <div key={rc.id} className="studio-log-row" style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                  @{rc.author} · {new Date(rc.repliedAt).toLocaleString("ru-RU")}
                </span>
                <span style={{ fontSize: 12.5 }}>{rc.replyText}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Analytics Notes */}
      {analytics && (
        <div className="m3-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <strong style={{ fontSize: 15 }}>Аналитика и корректировка</strong>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, fontSize: 13, color: "var(--ink-secondary)" }}>
            <span>Подписчики: <strong>{analytics.accountStats?.followers ?? 0}</strong></span>
            <span>Просмотры: <strong>{analytics.byPlatform.threads.views}</strong></span>
            <span>Лайки: <strong>{analytics.byPlatform.threads.likes}</strong></span>
            <span>Комменты: <strong>{analytics.byPlatform.threads.comments}</strong></span>
            <span>Ср./пост: <strong>{analytics.accountStats?.avgViews ?? 0}</strong></span>
          </div>
          {analytics.topPosts && analytics.topPosts.some((tp) => (tp.metrics?.views || 0) > 0) && (
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-muted)" }}>
                Топ постов по просмотрам:
              </span>
              {analytics.topPosts.slice(0, 5).map((tp) => (
                <div key={tp.id} className="studio-log-row" style={{ fontSize: 12.5 }}>
                  <strong>{tp.title}</strong> · {tp.metrics?.views || 0} просм. · {tp.metrics?.likes || 0} лайк. · {tp.metrics?.comments || 0} комм.
                </div>
              ))}
            </div>
          )}
          {analytics.recommendations.map((rec, i) => (
            <div key={i} style={{ fontSize: 13.5, color: "var(--ink-secondary)", lineHeight: 1.45 }}>
              • {rec}
            </div>
          ))}
        </div>
      )}

      {/* Android Connection Card */}
      <div className="m3-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Smartphone size={18} color="var(--ink-primary)" />
          <strong style={{ fontSize: 15 }}>Подключение Android-приложения</strong>
        </div>
        <p style={{ margin: 0, fontSize: 13, color: "var(--ink-secondary)", lineHeight: 1.45 }}>
          Локальный адрес сервера в вашей Wi-Fi сети (APK также синхронизируется через облачный Supabase):
        </p>
        <code className="studio-code-box">{lanUrl || "http://127.0.0.1:4789"}</code>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input
            className="m3-input"
            style={{ maxWidth: 280 }}
            value={customServerUrl}
            onChange={(e) => setCustomServerUrl(e.target.value)}
            placeholder="http://192.168.x.x:4789"
          />
          <M3Button
            variant="filled"
            onClick={() => {
              setApiBase(customServerUrl);
              setMessage("Адрес сервера сохранён. Перезагрузите экран.");
            }}
          >
            Сохранить URL
          </M3Button>
        </div>
      </div>

      {/* Activity Log */}
      <div className="m3-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <strong style={{ fontSize: 15 }}>Журнал Playwright</strong>
        {(pw?.logs || []).length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: "var(--ink-secondary)" }}>
            Пока нет событий.
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 260, overflowY: "auto" }}>
            {(pw?.logs || []).map((log) => (
              <div
                key={log.id}
                className={`studio-log-row ${log.level === "error" || log.level === "warn" ? "is-alert" : ""}`}
              >
                <span style={{ opacity: 0.6, marginRight: 8 }}>
                  {new Date(log.at).toLocaleTimeString("ru-RU")}
                </span>
                {log.message}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
