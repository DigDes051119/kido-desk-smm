import { useState, useEffect, useCallback, useRef } from "react";
import {
  BarChart3,
  Send,
  Users,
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
  }
}

type NavSection =
  | "admin_analytics"
  | "admin_funnel"
  | "admin_users"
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
  const [loading, setLoading] = useState(true);

  const [selectedPost, setSelectedPost] = useState<PostCard | null>(null);
  const [creatingNew, setCreatingNew] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateStatus | null>(null);
  const seenNotifIds = useRef<Set<string>>(new Set());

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
      const [postsRes, analyticsRes, notifRes, pwRes] = await Promise.all([
        api.listPosts(targetPlatform, range),
        api.getAnalytics(),
        api.getNotifications(),
        api.getPlaywrightStatus(),
      ]);
      setPosts(postsRes.posts);
      setAnalytics(analyticsRes);
      setNotifications(notifRes.notifications);
      setPwStatus(pwRes);

      for (const n of notifRes.notifications) {
        if (!n.dismissed && !seenNotifIds.current.has(n.id)) {
          seenNotifIds.current.add(n.id);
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
        }
      }
    } catch {
      // Ignore transient network errors when PC restarts
    } finally {
      setLoading(false);
    }
  }, [section, range]);

  useEffect(() => {
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }
    loadAll();
    const timer = setInterval(loadAll, 30_000);
    return () => clearInterval(timer);
  }, [loadAll]);

  const activeNotifs = notifications.filter((n) => !n.dismissed);
  const authAlerts = activeNotifs.filter((n) => n.type === "auth_required");

  const isAdminSection = section.startsWith("admin_");

  const adminNavItems: Array<{ id: NavSection; label: string; Icon: typeof BarChart3 }> = [
    { id: "admin_analytics", label: "Аналитика", Icon: BarChart3 },
    { id: "admin_funnel", label: "Воронка", Icon: Send },
    { id: "admin_users", label: "Люди", Icon: Users },
  ];

  const smmNavItems: Array<{ id: NavSection; label: string; Icon: typeof AtSign; badge?: number }> = [
    { id: "threads", label: "Threads", Icon: AtSign },
    { id: "comments", label: "Комменты", Icon: MessageSquareText },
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

          {adminNavItems.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              className={`m3-nav-item ${section === id ? "active" : ""}`}
              onClick={() => selectSection(id)}
            >
              <Icon size={18} strokeWidth={2} />
              <span>{label}</span>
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

          {isAdminSection ? (
            <KidoAdminPanel
              activeTab={sectionToAdminTab(section)}
              onTabChange={(tab) => selectSection(adminTabToSection(tab))}
            />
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
          />
        )}
      </div>
    </div>
  );
}
