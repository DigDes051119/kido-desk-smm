import { useEffect } from "react";
import { X, Check, AlertTriangle, Bell } from "lucide-react";
import type { StudioNotification } from "../types";
import { M3Button, M3Chip } from "./M3Components";

interface NotificationsDrawerProps {
  notifications: StudioNotification[];
  onClose: () => void;
  onDismiss: (id: string) => void;
  onOpenPlaywright: () => void;
  onOpenComments: () => void;
  onOpenPartners: () => void;
}

export function NotificationsDrawer({
  notifications,
  onClose,
  onDismiss,
  onOpenPlaywright,
  onOpenComments,
  onOpenPartners,
}: NotificationsDrawerProps) {
  const active = notifications.filter((n) => !n.dismissed);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div className="m3-scrim" onClick={onClose}>
      <div className="m3-sheet is-compact" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="m3-sheet-header">
          <div
            className="circle-icon-btn"
            style={{ width: 36, height: 36, cursor: "default" }}
          >
            <Bell size={16} strokeWidth={2.2} />
          </div>

          <h2 className="m3-sheet-title">Уведомления ({active.length})</h2>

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
          {active.length === 0 ? (
            <div className="studio-empty-state">
              Активных напоминаний нет. Система напомнит за 3 дня до поста, за 4 дня до Reels и при запросе 2FA.
            </div>
          ) : (
            active.map((n) => {
              const isAuth = n.type === "auth_required";
              const isReplyApproval = n.type === "reply_approval";
              const isPartnerReply = n.type === "partner_reply";
              return (
                <div
                  key={n.id}
                  className="m3-card"
                  style={{ display: "flex", flexDirection: "column", gap: 10 }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    {isAuth && <AlertTriangle size={16} color="#dc2626" />}
                    <M3Chip
                      tone={
                        isAuth
                          ? "error"
                          : isPartnerReply
                          ? "success"
                          : isReplyApproval
                          ? "primary"
                          : n.type === "reminder_reel"
                          ? "tertiary"
                          : "primary"
                      }
                    >
                      {isAuth
                        ? "2FA / Вход"
                        : isPartnerReply
                        ? "WhatsApp партнёр"
                        : isReplyApproval
                        ? "Одобрение ИИ"
                        : n.type === "reminder_reel"
                        ? "Reels (за 4 дн.)"
                        : "Пост (за 3 дн.)"}
                    </M3Chip>
                    <span style={{ fontSize: 11.5, color: "var(--ink-muted)", marginLeft: "auto" }}>
                      {new Date(n.createdAt).toLocaleString("ru-RU")}
                    </span>
                  </div>
                  <strong style={{ fontSize: 15 }}>{n.title}</strong>
                  <p style={{ margin: 0, fontSize: 13.5, color: "var(--ink-secondary)", lineHeight: 1.45 }}>
                    {n.body}
                  </p>
                  <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
                    {isPartnerReply && (
                      <M3Button
                        variant="filled"
                        onClick={() => {
                          onClose();
                          onOpenPartners();
                        }}
                      >
                        Открыть диалог
                      </M3Button>
                    )}
                    {isReplyApproval && (
                      <M3Button
                        variant="filled"
                        onClick={() => {
                          onClose();
                          onOpenComments();
                        }}
                      >
                        Открыть и одобрить
                      </M3Button>
                    )}
                    {isAuth && (
                      <M3Button
                        variant="danger"
                        onClick={() => {
                          onClose();
                          onOpenPlaywright();
                        }}
                      >
                        Открыть Playwright
                      </M3Button>
                    )}
                    <M3Button variant="tonal" onClick={() => onDismiss(n.id)}>
                      <Check size={14} />
                      Готово
                    </M3Button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
