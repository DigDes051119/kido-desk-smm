import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Ban,
  BarChart3,
  Bell,
  Briefcase,
  CheckCircle2,
  Eye,
  Globe,
  Loader2,
  Mail,
  Monitor,
  Package,
  Play,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
  Tablet,
  Trash2,
  User,
  Users,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import type {
  KidoAdminAnalytics,
  KidoAdminBucket,
  KidoAdminUser,
  KidoFunnelChannels,
  KidoFunnelOverview,
  KidoUserPlan,
} from "../types";

export type AdminSubTab = "analytics" | "funnel" | "users";

interface KidoAdminPanelProps {
  activeTab: AdminSubTab;
  onTabChange: (tab: AdminSubTab) => void;
}

const DEVICE_LABELS: Record<string, string> = {
  mobile: "Телефон",
  tablet: "Планшет",
  desktop: "Компьютер",
};

function BarList({
  title,
  items,
  labelMap,
}: {
  title: string;
  items: KidoAdminBucket[];
  labelMap?: Record<string, string>;
}) {
  if (items.length === 0) return null;
  const max = items[0]?.count || 1;
  return (
    <div className="kido-card">
      <h2 className="kido-card-title">{title}</h2>
      <div className="kido-bar-list">
        {items.map((it) => (
          <div key={it.name} className="kido-bar-item">
            <div className="kido-bar-row">
              <span className="kido-bar-label">{labelMap?.[it.name] ?? it.name}</span>
              <span className="kido-bar-count">{it.count}</span>
            </div>
            <div className="kido-bar-track">
              <div
                className="kido-bar-fill"
                style={{ width: `${Math.round((it.count / max) * 100)}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function AdminFunnelSection() {
  const [funnel, setFunnel] = useState<KidoFunnelOverview | null>(null);
  const [channels, setChannels] = useState<KidoFunnelChannels | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [resultMsg, setResultMsg] = useState<string | null>(null);

  const [pushTitle, setPushTitle] = useState("Kido Desk · Бишкек");
  const [pushBody, setPushBody] = useState("");
  const [pushUrl, setPushUrl] = useState("/map");
  const [pushSegment, setPushSegment] = useState<"all" | "parent" | "business">("all");

  const loadFunnel = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const json = await api.getKidoAdminFunnel();
      setFunnel(json.funnel ?? null);
      setChannels(json.channels ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить данные воронки");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFunnel();
  }, [loadFunnel]);

  async function runMode(mode: "triggers" | "digest" | "push_broadcast") {
    setRunning(mode);
    setResultMsg(null);
    setError(null);
    try {
      const payload =
        mode === "push_broadcast"
          ? {
              mode,
              title: pushTitle.trim(),
              body: pushBody.trim(),
              url: pushUrl.trim() || "/",
              segment: pushSegment,
            }
          : { mode };

      const json = await api.runKidoFunnel(payload);
      if (mode === "push_broadcast") {
        setResultMsg(
          `Push отправлен: ${json.sent ?? 0} из ${json.targeted ?? 0} (ошибок: ${json.failed ?? 0})`
        );
        if ((json.sent ?? 0) > 0) setPushBody("");
      } else {
        setResultMsg(
          `Готово · Email: ${json.emailSent ?? 0}, TG: ${json.telegramSent ?? 0}, Push: ${json.pushSent ?? 0}, Спящих: ${json.dormantMarked ?? 0}`
        );
      }
      await loadFunnel();
    } catch (e) {
      setResultMsg(e instanceof Error ? e.message : "Ошибка запуска");
    } finally {
      setRunning(null);
    }
  }

  if (loading && !funnel) {
    return (
      <div className="kido-center-loader">
        <Loader2 size={24} className="kido-spin" />
      </div>
    );
  }

  return (
    <div className="kido-stack">
      {error && <div className="m3-banner m3-banner-error">{error}</div>}

      <div className="kido-grid-2-wide">
        <div className="kido-stack">
          {/* Channel Status */}
          <div className="kido-card">
            <div className="kido-card-head">
              <h2 className="kido-card-title">Каналы воронки</h2>
              <button
                type="button"
                onClick={() => void loadFunnel()}
                className="kido-icon-link"
                aria-label="Обновить воронку"
              >
                <RefreshCw size={15} className={loading ? "kido-spin" : ""} />
              </button>
            </div>
            <div className="kido-grid-3">
              {[
                { label: "Web Push", ok: channels?.pushConfigured, Icon: Bell },
                { label: "Email", ok: channels?.emailConfigured, Icon: Mail },
                { label: "Telegram", ok: channels?.telegramConfigured, Icon: Send },
              ].map(({ label, ok, Icon }) => (
                <div
                  key={label}
                  className={`kido-channel-tile ${ok ? "is-ok" : "is-idle"}`}
                >
                  <Icon size={16} />
                  <p className="kido-channel-name">{label}</p>
                  <p className="kido-channel-state">{ok ? "Активен" : "Нужен ключ"}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Funnel Stats */}
          {funnel && (
            <div className="kido-grid-2">
              <div className="kido-card kido-kpi-card">
                <div className="kido-icon-circle">
                  <Users size={17} />
                </div>
                <p className="kido-kpi-val">{funnel.activeSubscribers}</p>
                <p className="kido-kpi-label">
                  Активных (Род: {funnel.parentCount} · Биз: {funnel.businessCount})
                </p>
              </div>
              <div className="kido-card kido-kpi-card">
                <div className="kido-icon-circle">
                  <Smartphone size={17} />
                </div>
                <p className="kido-kpi-val">{funnel.pushActiveCount}</p>
                <p className="kido-kpi-label">
                  Push-подписок (PWA: {funnel.pushStandaloneCount})
                </p>
              </div>
              <div className="kido-card kido-kpi-card">
                <div className="kido-icon-circle">
                  <Mail size={17} />
                </div>
                <p className="kido-kpi-val">{funnel.emailCount}</p>
                <p className="kido-kpi-label">
                  Email · Приветствий: {funnel.welcomeSentCount}
                </p>
              </div>
              <div className="kido-card kido-kpi-card">
                <div className="kido-icon-circle">
                  <Send size={17} />
                </div>
                <p className="kido-kpi-val">{funnel.telegramCount}</p>
                <p className="kido-kpi-label">
                  Telegram · Спящих: {funnel.dormantCount}
                </p>
              </div>
            </div>
          )}

          {/* Automation Controls */}
          <div className="kido-card">
            <h2 className="kido-card-title">Автоматизация</h2>
            <div className="kido-grid-2">
              <button
                type="button"
                disabled={running !== null}
                onClick={() => void runMode("triggers")}
                className="kido-pill-btn is-primary"
              >
                {running === "triggers" ? (
                  <Loader2 size={14} className="kido-spin" />
                ) : (
                  <Play size={13} />
                )}
                Триггеры
              </button>
              <button
                type="button"
                disabled={running !== null}
                onClick={() => void runMode("digest")}
                className="kido-pill-btn is-soft"
              >
                {running === "digest" ? (
                  <Loader2 size={14} className="kido-spin" />
                ) : (
                  <Mail size={13} />
                )}
                Дайджест
              </button>
            </div>
            {resultMsg && <p className="kido-result-pill">{resultMsg}</p>}
          </div>
        </div>

        <div className="kido-stack">
          {/* Push Broadcast Form */}
          <div className="kido-card">
            <h2 className="kido-card-title">Отправить Push в приложение</h2>
            <input
              type="text"
              value={pushTitle}
              onChange={(e) => setPushTitle(e.target.value)}
              placeholder="Заголовок уведомления"
              className="m3-input"
            />
            <textarea
              rows={3}
              value={pushBody}
              onChange={(e) => setPushBody(e.target.value)}
              placeholder="Текст, например: Сегодня в парке Ынтымак чистый воздух, AQI 38!"
              className="m3-textarea"
            />
            <div className="kido-grid-2">
              <input
                type="text"
                value={pushUrl}
                onChange={(e) => setPushUrl(e.target.value)}
                placeholder="/map"
                className="m3-input"
              />
              <select
                value={pushSegment}
                onChange={(e) =>
                  setPushSegment(e.target.value as "all" | "parent" | "business")
                }
                className="m3-select"
              >
                <option value="all">Все подписчики</option>
                <option value="parent">Родители</option>
                <option value="business">Бизнес / услуги</option>
              </select>
            </div>
            <button
              type="button"
              disabled={running !== null || !pushBody.trim()}
              onClick={() => void runMode("push_broadcast")}
              className="kido-pill-btn is-primary kido-w-full"
            >
              {running === "push_broadcast" ? (
                <Loader2 size={14} className="kido-spin" />
              ) : (
                <Bell size={14} />
              )}
              Отправить Push сейчас
            </button>
          </div>

          {/* Recent Logs */}
          <div className="kido-card">
            <h2 className="kido-card-title">Последние отправки</h2>
            {!funnel || funnel.recentLogs.length === 0 ? (
              <p className="kido-caption">Пока нет записей об отправках.</p>
            ) : (
              <div className="kido-log-list">
                {funnel.recentLogs.slice(0, 12).map((log) => (
                  <div key={log.id} className="kido-log-row">
                    <div className="kido-log-left">
                      {log.status === "sent" ? (
                        <CheckCircle2 size={15} className="kido-text-green kido-shrink-0" />
                      ) : (
                        <XCircle size={15} className="kido-text-red kido-shrink-0" />
                      )}
                      <div className="kido-min-w-0">
                        <p className="kido-log-title">
                          {log.channel} · {log.event_type}
                        </p>
                        {log.detail && <p className="kido-log-detail">{log.detail}</p>}
                      </div>
                    </div>
                    <span className="kido-log-date">
                      {new Date(log.created_at).toLocaleDateString("ru-RU", {
                        day: "2-digit",
                        month: "2-digit",
                      })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function KidoAdminPanel({ activeTab, onTabChange }: KidoAdminPanelProps) {
  const [analytics, setAnalytics] = useState<KidoAdminAnalytics | null>(null);
  const [users, setUsers] = useState<KidoAdminUser[]>([]);
  const [search, setSearch] = useState("");
  const [planFilter, setPlanFilter] = useState<"all" | KidoUserPlan | "banned">("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [banReasons, setBanReasons] = useState<Record<string, string>>({});

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const json = await api.getKidoAdminOverview();
      setAnalytics(json.analytics ?? null);
      setUsers(json.users ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить данные Kido Desk");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handlePlanChange(userId: string, newPlan: KidoUserPlan) {
    setUpdatingId(userId);
    setError(null);
    try {
      await api.setKidoUserPlan(userId, newPlan);
      setUsers((prev) =>
        prev.map((u) => (u.id === userId ? { ...u, plan: newPlan } : u))
      );
      void loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка обновления тарифа");
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleBanToggle(u: KidoAdminUser) {
    const nextBanned = !u.is_banned;
    const reason = nextBanned ? (banReasons[u.id] ?? u.ban_reason ?? "").trim() : "";
    setUpdatingId(u.id);
    setError(null);
    try {
      await api.setKidoUserBan(u.id, nextBanned, reason);
      setUsers((prev) =>
        prev.map((item) =>
          item.id === u.id
            ? {
                ...item,
                is_banned: nextBanned,
                ban_reason: nextBanned ? reason || null : null,
                banned_at: nextBanned ? new Date().toISOString() : null,
              }
            : item
        )
      );
      if (!nextBanned) {
        setBanReasons((prev) => {
          const next = { ...prev };
          delete next[u.id];
          return next;
        });
      }
      void loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка блокировки пользователя");
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleDeleteUser(u: KidoAdminUser) {
    if (
      !window.confirm(
        `Удалить пользователя ${u.full_name || u.email} навсегда вместе с его объявлениями?`
      )
    ) {
      return;
    }
    setUpdatingId(u.id);
    setError(null);
    try {
      await api.deleteKidoUser(u.id);
      setUsers((prev) => prev.filter((item) => item.id !== u.id));
      void loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка удаления пользователя");
    } finally {
      setUpdatingId(null);
    }
  }

  const bannedCount = useMemo(
    () => users.filter((u) => Boolean(u.is_banned)).length,
    [users]
  );

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      const plan = u.plan ?? "free";
      if (planFilter === "banned" && !u.is_banned) return false;
      if (planFilter !== "all" && planFilter !== "banned" && plan !== planFilter) return false;
      if (!q) return true;
      return (
        (u.full_name ?? "").toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.phone ?? "").toLowerCase().includes(q)
      );
    });
  }, [users, search, planFilter]);

  const subtitle =
    activeTab === "analytics"
      ? "Аналитика и посещаемость"
      : activeTab === "funnel"
      ? "Воронка и Push-уведомления"
      : `Пользователи · ${users.length}`;

  return (
    <div key={activeTab} className="view-animate kido-stack">
      <header className="studio-header">
        <div>
          <h1 className="kido-page-title">Kido Desk · Админ</h1>
          <p className="studio-subtitle">{subtitle}</p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          aria-label="Обновить"
          className="kido-refresh-btn"
        >
          <RefreshCw size={18} className={loading ? "kido-spin" : ""} />
        </button>
      </header>

      {/* Mobile Sub-tab Segmented Switcher */}
      <div className="kido-mobile-subtabs" role="tablist" aria-label="Разделы админки">
        {(
          [
            { id: "analytics", label: "Аналитика", Icon: BarChart3 },
            { id: "funnel", label: "Воронка", Icon: Send },
            { id: "users", label: "Люди", Icon: Users },
          ] as const
        ).map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onTabChange(id)}
              className={`kido-subtab-btn ${isActive ? "active" : ""}`}
            >
              <Icon size={15} />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {error && <div className="m3-banner m3-banner-error">{error}</div>}

      {activeTab === "funnel" ? (
        <AdminFunnelSection />
      ) : loading && !analytics ? (
        <div className="kido-center-loader">
          <Loader2 size={26} className="kido-spin" />
        </div>
      ) : activeTab === "analytics" && analytics ? (
        <div className="kido-stack">
          {analytics.traffic && (
            <>
              <div className="kido-grid-2-wide">
                <div className="kido-card">
                  <div className="kido-card-title-row">
                    <div className="kido-icon-circle is-sm">
                      <Globe size={15} />
                    </div>
                    <h2 className="kido-card-title">Посещаемость сайта</h2>
                  </div>
                  <div className="kido-grid-2">
                    {[
                      { label: "Сегодня", value: analytics.traffic.visitorsToday },
                      { label: "За 7 дней", value: analytics.traffic.visitors7d },
                      { label: "За 30 дней", value: analytics.traffic.visitors30d },
                      { label: "Просмотров страниц", value: analytics.traffic.pageviews30d },
                    ].map((s) => (
                      <div key={s.label} className="kido-inner-tile">
                        <p className="kido-tile-val">{s.value}</p>
                        <p className="kido-tile-label">{s.label}</p>
                      </div>
                    ))}
                  </div>
                  <p className="kido-micro-caption">
                    Уникальные посетители по устройству (просмотры за 30 дней)
                  </p>
                </div>

                <div className="kido-card kido-flex-col">
                  <div className="kido-card-head">
                    <h2 className="kido-card-title">Посетители за 7 дней</h2>
                    <span className="kido-caption">уникальные</span>
                  </div>
                  <div className="kido-vchart is-tall">
                    {analytics.traffic.dailyVisits.map((day) => {
                      const maxVal = Math.max(
                        1,
                        ...analytics.traffic!.dailyVisits.map((d) => d.visitors)
                      );
                      const h = Math.max(8, Math.round((day.visitors / maxVal) * 100));
                      return (
                        <div key={day.label} className="kido-vchart-col">
                          <span className="kido-vchart-num">{day.visitors}</span>
                          <div
                            className="kido-vchart-bar"
                            style={{ height: `${h}%` }}
                            title={`${day.label}: ${day.visitors} уник., ${day.views} просм.`}
                          />
                          <span className="kido-vchart-label">{day.label}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {analytics.traffic.devices.length > 0 && (
                <div className="kido-card">
                  <h2 className="kido-card-title">Устройства</h2>
                  <div className="kido-grid-3">
                    {(["mobile", "tablet", "desktop"] as const).map((d) => {
                      const Icon =
                        d === "mobile" ? Smartphone : d === "tablet" ? Tablet : Monitor;
                      const count =
                        analytics.traffic!.devices.find((x) => x.name === d)?.count ?? 0;
                      const total =
                        analytics.traffic!.devices.reduce((s, x) => s + x.count, 0) || 1;
                      return (
                        <div key={d} className="kido-device-tile">
                          <Icon size={18} className="kido-text-blue" />
                          <p className="kido-device-pct">{Math.round((count / total) * 100)}%</p>
                          <p className="kido-micro-caption">
                            {DEVICE_LABELS[d]} · {count}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="kido-grid-2-wide">
                <BarList title="Операционные системы" items={analytics.traffic.os} />
                <BarList title="Браузеры и приложения" items={analytics.traffic.browsers} />
                <BarList title="Источники переходов" items={analytics.traffic.referrers} />
                <BarList title="Популярные страницы" items={analytics.traffic.topPages} />
              </div>
            </>
          )}

          <h2 className="kido-section-heading">Контент и пользователи</h2>

          <div className="kido-grid-4">
            <div className="kido-card kido-kpi-card">
              <div className="kido-icon-circle">
                <Users size={17} />
              </div>
              <p className="kido-kpi-val">{analytics.totalUsers}</p>
              <p className="kido-kpi-label">Пользователей</p>
            </div>
            <div className="kido-card kido-kpi-card">
              <div className="kido-icon-circle">
                <Package size={17} />
              </div>
              <p className="kido-kpi-val">{analytics.adsCount}</p>
              <p className="kido-kpi-label">Объявлений</p>
            </div>
            <div className="kido-card kido-kpi-card">
              <div className="kido-icon-circle">
                <Briefcase size={17} />
              </div>
              <p className="kido-kpi-val">{analytics.servicesCount}</p>
              <p className="kido-kpi-label">Услуг</p>
            </div>
            <div className="kido-card kido-kpi-card">
              <div className="kido-icon-circle">
                <Eye size={17} />
              </div>
              <p className="kido-kpi-val">{analytics.totalViews}</p>
              <p className="kido-kpi-label">Просмотров</p>
            </div>
          </div>

          {/* Tariffs Distribution */}
          <div className="kido-tariffs-bar">
            <span>
              Free: <b className="kido-text-ink">{analytics.freeUsers}</b>
            </span>
            <span>
              Pro: <b className="kido-text-blue">{analytics.proUsers}</b>
            </span>
            <span>
              Max: <b className="kido-text-green">{analytics.maxUsers}</b>
            </span>
          </div>

          <div className="kido-grid-2-wide">
            {/* 7-Day Activity Bar Chart */}
            <div className="kido-card kido-flex-col">
              <div className="kido-card-head">
                <h2 className="kido-card-title">Активность за 7 дней</h2>
                <span className="kido-caption">Юзеры + Объявления</span>
              </div>
              <div className="kido-vchart">
                {analytics.dailyActivity.map((day) => {
                  const total = day.users + day.listings;
                  const maxVal = Math.max(
                    1,
                    ...analytics.dailyActivity.map((d) => d.users + d.listings)
                  );
                  const heightPct = Math.max(12, Math.round((total / maxVal) * 100));
                  return (
                    <div key={day.label} className="kido-vchart-col">
                      <div
                        className="kido-vchart-bar"
                        style={{ height: `${heightPct}%` }}
                        title={`${day.label}: ${day.users} юз., ${day.listings} об.`}
                      />
                      <span className="kido-vchart-label">{day.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {analytics.citiesBreakdown.length > 0 && (
              <BarList title="География (города)" items={analytics.citiesBreakdown} />
            )}
          </div>

          {analytics.categoriesBreakdown.length > 0 && (
            <div className="kido-card">
              <h2 className="kido-card-title">Популярные категории</h2>
              <div className="kido-pill-wrap">
                {analytics.categoriesBreakdown.map((cat) => (
                  <span key={cat.name} className="kido-cat-pill">
                    {cat.name} <b className="kido-text-blue">{cat.count}</b>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : activeTab === "users" ? (
        <div className="kido-stack">
          <div className="kido-users-toolbar">
            <div className="kido-search-pill">
              <Search size={16} className="kido-text-muted kido-shrink-0" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Поиск по имени, email или телефону..."
              />
            </div>

            <div className="filter-pill-group">
              {(["all", "free", "pro", "max", "banned"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`filter-pill ${planFilter === p ? "active" : ""}`}
                  onClick={() => setPlanFilter(p)}
                >
                  {p === "all"
                    ? `Все (${users.length})`
                    : p === "banned"
                    ? `Бан (${bannedCount})`
                    : p.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          {filteredUsers.length === 0 ? (
            <div className="studio-empty-state">Пользователи не найдены.</div>
          ) : (
            <div className="kido-grid-2-wide">
              {filteredUsers.map((u) => (
                <div key={u.id} className="kido-card kido-user-card">
                  <div className="kido-user-head">
                    <div className="kido-user-avatar">
                      {u.avatar_url ? (
                        <img src={u.avatar_url} alt={u.full_name ?? "User"} />
                      ) : (
                        <User size={20} />
                      )}
                    </div>
                    <div className="kido-min-w-0 kido-flex-1">
                      <div className="kido-user-name-row">
                        <p className="kido-user-name">{u.full_name || "Без имени"}</p>
                        {(u.plan === "pro" || u.plan === "max") && (
                          <ShieldCheck size={14} className="kido-text-blue kido-shrink-0" />
                        )}
                        {u.is_banned && <span className="kido-banned-badge">Забанен</span>}
                      </div>
                      <p className="kido-user-meta">{u.email}</p>
                      {(u.phone || u.city) && (
                        <p className="kido-user-meta">
                          {[u.city, u.phone].filter(Boolean).join(" • ")}
                        </p>
                      )}
                    </div>
                  </div>

                  {u.is_banned && u.ban_reason && (
                    <div className="kido-ban-reason-box">Причина: {u.ban_reason}</div>
                  )}

                  <div className="kido-plan-switcher">
                    {(["free", "pro", "max"] as const).map((p) => {
                      const isActive = (u.plan ?? "free") === p;
                      return (
                        <button
                          key={p}
                          type="button"
                          disabled={updatingId === u.id}
                          onClick={() => void handlePlanChange(u.id, p)}
                          className={`kido-plan-btn ${isActive ? "active" : ""}`}
                        >
                          {p}
                        </button>
                      );
                    })}
                  </div>

                  <div className="kido-user-mod-row">
                    {!u.is_banned && (
                      <input
                        type="text"
                        value={banReasons[u.id] ?? ""}
                        onChange={(e) =>
                          setBanReasons((prev) => ({
                            ...prev,
                            [u.id]: e.target.value,
                          }))
                        }
                        placeholder="Причина бана..."
                        className="kido-ban-input"
                      />
                    )}
                    <button
                      type="button"
                      disabled={updatingId === u.id}
                      onClick={() => void handleBanToggle(u)}
                      className={`kido-mod-btn ${u.is_banned ? "is-unban" : "is-ban"}`}
                    >
                      {u.is_banned ? (
                        <>
                          <CheckCircle2 size={14} />
                          Разбанить
                        </>
                      ) : (
                        <>
                          <Ban size={14} />
                          Забанить
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={updatingId === u.id}
                      onClick={() => void handleDeleteUser(u)}
                      title="Удалить пользователя"
                      aria-label="Удалить пользователя"
                      className="kido-mod-delete-btn"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
