import { useState, useEffect } from "react";
import {
  LogIn,
  ShieldCheck,
  BarChart3,
  Smartphone,
  BellRing,
  RefreshCw,
  Globe,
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
          <h1 className="editorial-greeting">
            Движок <em>Playwright,</em>
            <br />
            Сессии и Chrome
          </h1>
          <p className="studio-subtitle">
            Локальная авторизация, проверка 2FA и синхронизация с Android
          </p>
        </div>
        <M3Button variant="outlined" onClick={onRefresh} disabled={busy}>
          <RefreshCw size={15} />
          Обновить
        </M3Button>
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
            style={{ width: 18, height: 18, accentColor: "#111318" }}
          />
          Автопубликация готовых карточек
        </label>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <M3Button
            variant="yellow"
            disabled={busy}
            onClick={() =>
              runAction(
                () => api.syncStats(),
                "Сбор статистики с опубликованных постов завершён."
              )
            }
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

      {/* Analytics Notes */}
      {analytics && analytics.recommendations.length > 0 && (
        <div className="m3-card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <strong style={{ fontSize: 15 }}>Аналитика и корректировка</strong>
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
