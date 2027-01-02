import { useState, useEffect, useCallback, useRef } from "react";
import {
  BarChart3,
  Send,
  Users,
  Store,
  AtSign,
  Bot,
  AlertTriangle,
  Bell,
  MessageSquareText,
  Plus,
  Minus,
  Square,
  X,
} from "lucide-react";
import { api } from "./api";
import type {
  AnalyticsSummary,
  Platform,
  PlaywrightStatus,
  PostCard,
  StudioNotification,
} from "./types";
import { KidoAdminPanel, type AdminSubTab } from "./components/KidoAdminPanel";
import { PartnersPanel } from "./components/PartnersPanel";
import { CalendarBoard } from "./components/CalendarBoard";
import { PostDetailSheet } from "./components/PostDetailSheet";
import { PlaywrightPanel } from "./components/PlaywrightPanel";
import { CommentsPanel } from "./components/CommentsPanel";
import { NotificationsDrawer } from "./components/NotificationsDrawer";
import { M3Button } from "./components/M3Components";

declare const __APP_VERSION__: string;

interface UpdateStatus {
  state: "checking" | "up-to-date" | "downloading" | "downloaded" | "error";
  version?: string;
  percent?: number;
  message?: string;
}

declare global {
  interface Window {
    kidoDesktop?: {
      isDesktop: boolean;
      platform: string;
      minimize: () => void;
      toggleMaximize: () => void;
      close: () => void;
      checkForUpdates?: () => void;
      installUpdate?: () => void;
      onUpdateStatus?: (cb: (status: UpdateStatus) => void) => () => void;
    };
    Capacitor?: {
      isNativePlatform?: () => boolean;
      Plugins?: {
        LocalNotifications?: {
          checkPermissions: () => Promise<{ display: string }>;
          requestPermissions: () => Promise<{ display: string }>;
          createChannel: (opts: {
            id: string;
            name: string;
            description?: string;
            importance?: number;
            visibility?: number;
            vibration?: boolean;
          }) => Promise<void>;
          schedule: (opts: {
            notifications: Array<{
              id: number;
              title: string;
              body: string;
              channelId?: string;
              extra?: Record<string, unknown>;
            }>;
          }) => Promise<void>;
          addListener: (
            eventName: "localNotificationActionPerformed",
            listenerFunc: (event: {
              notification?: { extra?: { type?: string } };
            }) => void
          ) =>
            | { remove: () => void | Promise<void> }
            | Promise<{ remove: () => void | Promise<void> }>;
        };
      };
    };
  }
}

const SEEN_NOTIF_KEY = "kido_seen_notif_ids";

function loadSeenNotifIds(): Set<string> {
  try {
    const raw = localStorage.getItem(SEEN_NOTIF_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function saveSeenNotifIds(ids: Set<string>) {
  try {
    const arr = Array.from(ids).slice(-200);
    localStorage.setItem(SEEN_NOTIF_KEY, JSON.stringify(arr));
  } catch {
    // Ignore storage quota errors
  }
}

function notifNumericId(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return Math.max(1, Math.abs(hash) % 2_000_000_000);
}

type NavSection =
  | "admin_analytics"
  | "admin_funnel"
  | "admin_users"
  | "partners"
  | "threads"
  | "comments"
  | "playwright";

function sectionToAdminTab(section: NavSection): AdminSubTab {
  if (section === "admin_funnel") return "funnel";
  if (section === "admin_users") return "users";
  return "analytics";
}

function adminTabToSection(tab: AdminSubTab): NavSection {
  if (tab === "funnel") return "admin_funnel";
  if (tab === "users") return "admin_users";
  return "admin_analytics";
}

export default function App() {
  const isDesktop = Boolean(window.kidoDesktop?.isDesktop);
  const [section, setSection] = useState<NavSection>("admin_analytics");
  const [lastAdminTab, setLastAdminTab] = useState<AdminSubTab>("analytics");
  const [range, setRange] = useState<"week" | "month">("week");
  const [posts, setPosts] = useState<PostCard[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [notifications, setNotifications] = useState<StudioNotification[]>([]);
  const [pwStatus, setPwStatus] = useState<PlaywrightStatus | null>(null);
  const [pendingPartnerDrafts, setPendingPartnerDrafts] = useState(0);
  const [loading, setLoading] = useState(true);

  const [selectedPost, setSelectedPost] = useState<PostCard | null>(null);
  const [creatingNew, setCreatingNew] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateStatus | null>(null);
  const seenNotifIds = useRef<Set<string>>(loadSeenNotifIds());

  const deliverDeviceNotification = useCallback(
    (n: StudioNotification) => {
      if (n.dismissed || seenNotifIds.current.has(n.id)) return;
      seenNotifIds.current.add(n.id);
      saveSeenNotifIds(seenNotifIds.current);

      const localNotifs = window.Capacitor?.Plugins?.LocalNotifications;
      if (localNotifs) {
        try {
          Promise.resolve(
            localNotifs.schedule?.({
              notifications: [
                {
                  id: notifNumericId(n.id),
                  title: n.title,
                  body: n.body,
                  channelId: "kido-approvals",
                  extra: { type: n.type, notifId: n.id },
                },
              ],
            })
          ).catch(() => {});
        } catch {
          // Ignore native plugin errors on Android
        }
        return;
      }

      if (isDesktop) {
        // Electron main process already displays native Windows notifications
        return;
      }

      if (
        typeof Notification !== "undefined" &&
        Notification.permission === "granted"
      ) {
        navigator.serviceWorker?.ready
          .then((reg) =>
            reg.showNotification(n.title, {
              body: n.body,
              icon: "/icon.svg",
              tag: n.id,
            })
          )
          .catch(() => {
            new Notification(n.title, { body: n.body });
          });
      }
    },
    [isDesktop]
  );

  useEffect(() => {
    let resetTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = window.kidoDesktop?.onUpdateStatus?.((info) => {
      if (resetTimer) {
        clearTimeout(resetTimer);
        resetTimer = null;
      }
      setUpdateInfo((prev) => ({
        ...info,
        version: info.version || (info.state === "downloading" || info.state === "downloaded" ? prev?.version : undefined),
      }));
      if (info.state === "up-to-date" || info.state === "error") {
        resetTimer = setTimeout(() => setUpdateInfo(null), 5000);
      }
    });
    return () => {
      if (resetTimer) clearTimeout(resetTimer);
      unsubscribe?.();
    };
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const targetPlatform: Platform = "threads";
      const [postsRes, analyticsRes, notifRes, pwRes, partnersRes] = await Promise.all([
        api.listPosts(targetPlatform, range),
        api.getAnalytics(),
        api.getNotifications(),
        api.getPlaywrightStatus(),
        api.getPartners().catch(() => null),
      ]);
      setPosts(postsRes.posts);
      setAnalytics(analyticsRes);
      setNotifications(notifRes.notifications);
      setPwStatus(pwRes);
      if (partnersRes?.partners) {
        setPendingPartnerDrafts(
          partnersRes.partners.filter(
            (p) => p.pendingDraft && (!p.pendingDraft.status || p.pendingDraft.status === "pending")
          ).length
        );
      }

      for (const n of notifRes.notifications) {
        deliverDeviceNotification(n);
      }
    } catch {
      // Ignore transient network errors when PC restarts
    } finally {
      setLoading(false);
    }
  }, [section, range, deliverDeviceNotification]);

  useEffect(() => {
    const localNotifs = window.Capacitor?.Plugins?.LocalNotifications;
    let actionHandle: { remove: () => void | Promise<void> } | null = null;

    if (localNotifs) {
      try {
        Promise.resolve(
          localNotifs.createChannel?.({
            id: "kido-approvals",
            name: "Одобрения ИИ и напоминания",
            description: "Уведомления о новых ответах ИИ, публикациях и 2FA",
            importance: 5,
            visibility: 1,
            vibration: true,
          })
        ).catch(() => {});

        Promise.resolve(localNotifs.checkPermissions?.())
          .then((perm) => {
            if (perm && perm.display !== "granted") {
              return localNotifs.requestPermissions?.();
            }
            return perm;
          })
          .catch(() => {});

        const maybeHandle = localNotifs.addListener?.(
          "localNotificationActionPerformed",
          (ev) => {
            const t = ev?.notification?.extra?.type;
            if (t === "reply_approval") {
              setSection("comments");
            } else if (t === "partner_reply") {
              setSection("partners");
            } else if (t === "auth_required") {
              setSection("playwright");
            } else {
              setNotifOpen(true);
            }
          }
        );
        Promise.resolve(maybeHandle)
          .then((handle) => {
            if (handle && typeof handle.remove === "function") {
              actionHandle = handle;
            }
          })
          .catch(() => {});
      } catch {
        // Ignore Capacitor plugin init errors so UI never crashes
      }
    } else if (
      !isDesktop &&
      typeof Notification !== "undefined" &&
      Notification.permission === "default"
    ) {
      Notification.requestPermission().catch(() => {});
    }

    const unsubRealtime = api.subscribeNotifications((notif) => {
      deliverDeviceNotification(notif);
      loadAll();
    });
    const unsubRuntime = api.subscribeRuntimeState(() => {
      loadAll();
    });

    loadAll();
    const timer = setInterval(loadAll, 30_000);
    return () => {
      clearInterval(timer);
      unsubRealtime();
      unsubRuntime();
      try {
        Promise.resolve(actionHandle?.remove?.()).catch(() => {});
      } catch {
        // Ignore listener cleanup errors
      }
    };
  }, [loadAll, deliverDeviceNotification, isDesktop]);

  const activeNotifs = notifications.filter((n) => !n.dismissed);
  const authAlerts = activeNotifs.filter((n) => n.type === "auth_required");
  const aiActive = Boolean(pwStatus?.settings?.autoReply || pwStatus?.settings?.whatsappAutoReply);
  const pendingApprovalCount = (pwStatus?.pendingReplies || []).filter(
    (r) => r.status === "pending"
  ).length;
  const isAdminSection = section.startsWith("admin_");

  const adminNavItems: Array<{ id: NavSection; label: string; Icon: typeof BarChart3; badge?: number }> = [
    { id: "admin_analytics", label: "Аналитика", Icon: BarChart3 },
    { id: "admin_funnel", label: "Воронка", Icon: Send },
    { id: "admin_users", label: "Люди", Icon: Users },
    {
      id: "partners",
      label: "Партнёры",
      Icon: Store,
      badge: pendingPartnerDrafts > 0 ? pendingPartnerDrafts : undefined,
    },
  ];

  const smmNavItems: Array<{ id: NavSection; label: string; Icon: typeof AtSign; badge?: number }> = [
    { id: "threads", label: "Threads", Icon: AtSign },
    {
      id: "comments",
      label: "Комменты",
      Icon: MessageSquareText,
      badge: pendingApprovalCount > 0 ? pendingApprovalCount : undefined,
    },
    {
      id: "playwright",
      label: "Playwright",
      Icon: Bot,
      badge: authAlerts.length > 0 ? authAlerts.length : undefined,
    },
  ];

  function selectSection(next: NavSection) {
    if (next.startsWith("admin_")) {
      setLastAdminTab(sectionToAdminTab(next));
    }
    setSection(next);
  }

  function openNewPost() {
    setSelectedPost(null);
    setCreatingNew(true);
  }

  return (
    <div className="app-shell">
      {/* Custom Frameless Electron Titlebar (.exe only) */}
      {isDesktop && (
        <header className="desktop-titlebar">
          <div className="desktop-titlebar-brand">
            <img src="/icon.svg" alt="" className="desktop-titlebar-logo" aria-hidden="true" />
            <span>Kido Desk · Панель управления v{__APP_VERSION__}</span>
          </div>
          <div className="desktop-win-controls">
            <button
              type="button"
              className="desktop-win-btn"
              aria-label="Свернуть"
              onClick={() => window.kidoDesktop?.minimize()}
            >
              <Minus size={14} strokeWidth={2.2} />
            </button>
            <button
              type="button"
              className="desktop-win-btn"
              aria-label="Развернуть"
              onClick={() => window.kidoDesktop?.toggleMaximize()}
            >
              <Square size={11} strokeWidth={2.2} />
            </button>
            <button
              type="button"
              className="desktop-win-btn is-close"
              aria-label="Закрыть"
              onClick={() => window.kidoDesktop?.close()}
            >
              <X size={14} strokeWidth={2.2} />
            </button>
          </div>
        </header>
      )}

      <div className={`m3-app ${isDesktop ? "is-desktop-app" : ""}`}>
        {/* Desktop Floating White Navigation Rail */}
        <aside className="m3-nav-drawer">
          <div className="m3-brand">
            <div className="m3-brand-mark" aria-hidden="true">
              <img src="/icon.svg" alt="Kido Desk" className="brand-logo-img" />
            </div>
            <div>
              <div className="m3-brand-title">Kido Desk</div>
              <div className="m3-brand-sub">Панель управления · v{__APP_VERSION__}</div>
            </div>
          </div>

          <div className="m3-nav-section-label">Проект Kido Desk</div>

          {adminNavItems.map(({ id, label, Icon, badge }) => (
            <button
              key={id}
              type="button"
              className={`m3-nav-item ${section === id ? "active" : ""}`}
              onClick={() => selectSection(id)}
            >
              <Icon size={18} strokeWidth={2} />
              <span>{label}</span>
              {badge !== undefined && <span className="m3-nav-badge">{badge}</span>}
            </button>
          ))}

          <div className="m3-nav-section-label">SMM · Threads</div>

          {smmNavItems.map(({ id, label, Icon, badge }) => (
            <button
              key={id}
              type="button"
              className={`m3-nav-item ${section === id ? "active" : ""}`}
              onClick={() => selectSection(id)}
            >
              <Icon size={18} strokeWidth={2} />
              <span>{label}</span>
              {badge !== undefined && <span className="m3-nav-badge">{badge}</span>}
            </button>
          ))}

          <button
            type="button"
            className="m3-nav-item"
            onClick={() => setNotifOpen(true)}
          >
            <Bell size={18} strokeWidth={2} />
            <span>Уведомления</span>
            {activeNotifs.length > 0 && <span className="m3-nav-badge">{activeNotifs.length}</span>}
          </button>

          <div className="m3-sidebar-footer">
            {aiActive ? (
              <button
                type="button"
                className="m3-btn m3-btn-danger"
                style={{ width: "100%", height: 36, fontSize: 12.5, marginBottom: 8 }}
                onClick={async () => {
                  try {
                    await api.stopAllAi();
                    await loadAll();
                  } catch {
                    // ignore transient errors
                  }
                }}
              >
                <Square size={12} fill="currentColor" />
                <span>Остановить ИИ-агента</span>
              </button>
            ) : (
              <button
                type="button"
                className="m3-btn m3-btn-tonal"
                style={{ width: "100%", height: 36, fontSize: 12.5, marginBottom: 8 }}
                onClick={async () => {
                  try {
                    await api.updateSettings({ whatsappAutoReply: true });
                    await loadAll();
                  } catch {
                    // ignore transient errors
                  }
                }}
              >
                <span>Запустить ИИ-агента</span>
              </button>
            )}
            {isDesktop && (
              <button
                type="button"
                className="m3-btn m3-btn-tonal"
                style={{ width: "100%", height: 34, fontSize: 12, marginBottom: 10 }}
                disabled={updateInfo?.state === "checking" || updateInfo?.state === "downloading"}
                onClick={() => window.kidoDesktop?.checkForUpdates?.()}
              >
                {updateInfo?.state === "checking"
                  ? "Проверяю…"
                  : updateInfo?.state === "up-to-date"
                  ? "Актуальная версия"
                  : updateInfo?.state === "error"
                  ? "Ошибка проверки"
                  : updateInfo?.state === "downloading"
                  ? `Загрузка ${updateInfo.percent ?? 0}%…`
                  : "Проверить обновления"}
              </button>
            )}
            Бишкек · Kido Desk
            <br />
            Threads · напоминание за 3 дн.
          </div>
        </aside>

        {/* Main Content Scroll Container */}
        <div className="m3-main-scroll">
          <main className="m3-main">
          {/* Mobile Top Header Bar */}
          <div className="mobile-topbar">
            <img src="/icon.svg" alt="Kido Desk" className="mobile-topbar-logo" />
            <span className="mobile-topbar-loc">Kido Desk · v{__APP_VERSION__}</span>
            <button
              type="button"
              className="circle-icon-btn"
              style={{ width: 38, height: 38 }}
              aria-label="Уведомления"
              onClick={() => setNotifOpen(true)}
            >
              <Bell size={17} strokeWidth={2.2} />
              {activeNotifs.length > 0 && <span className="circle-badge-dot" />}
            </button>
          </div>

          {(updateInfo?.state === "downloading" || updateInfo?.state === "downloaded") && (
            <div className="m3-banner m3-banner-info">
              <span>
                {updateInfo.state === "downloading"
                  ? `Скачивается обновление${updateInfo.version ? ` v${updateInfo.version}` : ""} (${updateInfo.percent ?? 0}%)…`
                  : `Доступно обновление${updateInfo.version ? ` v${updateInfo.version}` : ""}`}
              </span>
              {updateInfo.state === "downloaded" && (
                <M3Button
                  variant="yellow"
                  onClick={() => window.kidoDesktop?.installUpdate?.()}
                >
                  {updateInfo.version ? `Обновить до ${updateInfo.version}` : "Перезапустить и обновить"}
                </M3Button>
              )}
            </div>
          )}

          {authAlerts.length > 0 && section !== "playwright" && (
            <div className="m3-banner m3-banner-error">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <AlertTriangle size={17} />
                {authAlerts[0].title}: {authAlerts[0].body}
              </span>
              <M3Button variant="filled" onClick={() => setSection("playwright")}>
                Войти вручную
              </M3Button>
            </div>
          )}

          {pendingApprovalCount > 0 && section !== "comments" && (
            <div className="m3-banner m3-banner-info">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <MessageSquareText size={17} color="#007de4" />
                Комментариев ждут разрешения на ответ ИИ: <strong>{pendingApprovalCount}</strong>
              </span>
              <M3Button variant="filled" onClick={() => selectSection("comments")}>
                Проверить и одобрить
              </M3Button>
            </div>
          )}

          {isAdminSection ? (
            <KidoAdminPanel
              activeTab={sectionToAdminTab(section)}
              onTabChange={(tab) => selectSection(adminTabToSection(tab))}
            />
          ) : section === "partners" ? (
            <PartnersPanel />
          ) : section === "playwright" ? (
            <PlaywrightPanel
              status={pwStatus}
              analytics={analytics}
              onRefresh={loadAll}
            />
          ) : section === "comments" ? (
            <CommentsPanel status={pwStatus} onRefresh={loadAll} />
          ) : (
            <CalendarBoard
              platform="threads"
              range={range}
              onRangeChange={setRange}
              posts={posts}
              analytics={analytics}
              loading={loading}
              onSelectPost={(p) => {
                setCreatingNew(false);
                setSelectedPost(p);
              }}
              onCreateNew={openNewPost}
              onOpenNotifications={() => setNotifOpen(true)}
              onSyncStats={async () => {
                const res = await api.syncStats();
                await loadAll();
                return res.message || `Обновлено постов: ${res.updated ?? 0}`;
              }}
              unreadCount={activeNotifs.length}
            />
          )}
          </main>
        </div>

        {/* Mobile Floating White Capsule Bottom Bar */}
        <nav className="m3-bottom-nav" aria-label="Разделы">
          <button
            type="button"
            className={`m3-bottom-nav-item ${isAdminSection ? "active" : ""}`}
            onClick={() => selectSection(adminTabToSection(lastAdminTab))}
          >
            <BarChart3 size={19} strokeWidth={isAdminSection ? 2.2 : 1.9} />
            <span className="nav-label">Админ</span>
          </button>

          <button
            type="button"
            className={`m3-bottom-nav-item ${section === "partners" ? "active" : ""}`}
            onClick={() => selectSection("partners")}
          >
            <Store size={19} strokeWidth={section === "partners" ? 2.2 : 1.9} />
            <span className="nav-label">Партнёры</span>
            {pendingPartnerDrafts > 0 && <span className="m3-bottom-nav-dot" aria-hidden="true" />}
          </button>

          {smmNavItems.map(({ id, label, Icon, badge }) => (
            <button
              key={id}
              type="button"
              className={`m3-bottom-nav-item ${section === id ? "active" : ""}`}
              onClick={() => selectSection(id)}
            >
              <Icon size={19} strokeWidth={section === id ? 2.2 : 1.9} />
              <span className="nav-label">{label}</span>
              {badge !== undefined && <span className="m3-bottom-nav-dot" aria-hidden="true" />}
            </button>
          ))}

          {section === "threads" && (
            <button
              type="button"
              className="m3-bottom-nav-add"
              onClick={openNewPost}
              aria-label="Добавить публикацию"
            >
              <Plus size={21} strokeWidth={2.5} />
            </button>
          )}
        </nav>

        {/* Post Detail / Create Modal */}
        {(selectedPost || creatingNew) && (
          <PostDetailSheet
            post={selectedPost}
            isNew={creatingNew}
            defaultPlatform="threads"
            onClose={() => {
              setSelectedPost(null);
              setCreatingNew(false);
            }}
            onUpdated={() => {
              loadAll();
            }}
            onAuthAlert={() => {
              setSelectedPost(null);
              setCreatingNew(false);
              setSection("playwright");
              loadAll();
            }}
          />
        )}

        {/* Notifications Modal */}
        {notifOpen && (
          <NotificationsDrawer
            notifications={notifications}
            onClose={() => setNotifOpen(false)}
            onDismiss={async (id) => {
              await api.dismissNotification(id);
              loadAll();
            }}
            onOpenPlaywright={() => setSection("playwright")}
            onOpenComments={() => selectSection("comments")}
            onOpenPartners={() => selectSection("partners")}
          />
        )}
      </div>
    </div>
  );
}
