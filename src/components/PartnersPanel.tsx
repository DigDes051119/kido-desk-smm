import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  CheckCheck,
  CheckCircle2,
  LogOut,
  MessageSquare,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Square,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import type { PartnerStatus, PartnerStore, PartnersStateResponse } from "../types";
import { M3Button, M3Chip } from "./M3Components";

const STATUS_LABEL: Record<
  PartnerStatus,
  { label: string; tone: "primary" | "secondary" | "success" | "warning" | "error" }
> = {
  new: { label: "Новый", tone: "secondary" },
  sent: { label: "Отправлено", tone: "primary" },
  replied: { label: "Ответили", tone: "warning" },
  agreed: { label: "Договорились", tone: "success" },
  declined: { label: "Отказ", tone: "error" },
  invalid_number: { label: "Нет WhatsApp", tone: "error" },
};

const AVATAR_PALETTES = [
  { bg: "#dbeafe", fg: "#1d4ed8" },
  { bg: "#dcfce7", fg: "#15803d" },
  { bg: "#fef3c7", fg: "#b45309" },
  { bg: "#fce7f3", fg: "#be185d" },
  { bg: "#e0e7ff", fg: "#4338ca" },
  { bg: "#cffafe", fg: "#0e7490" },
  { bg: "#ffedd5", fg: "#c2410c" },
  { bg: "#f3e8ff", fg: "#7e22ce" },
];

function getAvatarPalette(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTES[hash % AVATAR_PALETTES.length];
}

function getInitials(name: string): string {
  const cleaned = String(name || "").trim();
  if (!cleaned) return "?";
  const parts = cleaned.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function formatChatTime(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  if (isSameDay(d, now)) {
    return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameDay(d, yesterday)) return "Вчера";
  return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
}

function formatBubbleTime(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

function formatDateDivider(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  if (isSameDay(d, now)) return "Сегодня";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameDay(d, yesterday)) return "Вчера";
  return d.toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
}

function hasPendingDraft(p: PartnerStore): boolean {
  return Boolean(
    p.pendingDraft &&
      p.pendingDraft.status !== "approved" &&
      p.pendingDraft.status !== "rejected"
  );
}

function getLastPreview(p: PartnerStore): string {
  const msgs = p.messages || [];
  if (msgs.length === 0) return p.category || p.displayPhone;
  const last = msgs[msgs.length - 1];
  const text = String(last.text || "").replace(/\s+/g, " ").trim();
  if (last.direction === "out") {
    return `${last.by === "ai" ? "ИИ: " : "Вы: "}${text}`;
  }
  return text;
}

type FilterKey = "all" | "approval" | PartnerStatus;

export function PartnersPanel() {
  const [data, setData] = useState<PartnersStateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey>("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const [composerText, setComposerText] = useState("");

  const [showAdd, setShowAdd] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newCategory, setNewCategory] = useState("");
  const [newIg, setNewIg] = useState("");

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const isCloud = api.isCloudMode();

  const load = useCallback(async () => {
    try {
      const res = await api.getPartners();
      setData(res);
      setSelectedId((prev) => {
        if (prev && res.partners.some((p: PartnerStore) => p.id === prev)) return prev;
        return res.partners[0]?.id ?? null;
      });
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Не удалось загрузить партнёров");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 15_000);
    const unsub = api.subscribeRuntimeState(() => void load());
    return () => {
      clearInterval(timer);
      unsub();
    };
  }, [load]);

  const partners = data?.partners || [];

  const counts = useMemo(() => {
    const c = {
      all: partners.length,
      approval: 0,
      new: 0,
      sent: 0,
      replied: 0,
      agreed: 0,
      declined: 0,
      invalid_number: 0,
    };
    for (const p of partners) {
      if (hasPendingDraft(p)) c.approval++;
      if (p.status in c) c[p.status]++;
    }
    return c;
  }, [partners]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rank = (p: PartnerStore) => {
      if (hasPendingDraft(p)) return 0;
      if (p.pendingDraft?.status === "approved" || p.pendingManualSend) return 1;
      if (p.status === "replied") return 2;
      if (p.status === "sent") return 3;
      if (p.status === "new") return 4;
      if (p.status === "agreed") return 5;
      if (p.status === "declined") return 6;
      return 7;
    };
    return partners
      .filter((p) => {
        if (filter === "approval") {
          if (!hasPendingDraft(p)) return false;
        } else if (filter !== "all" && p.status !== filter) {
          return false;
        }
        if (!q) return true;
        if (
          p.name.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          p.phone.includes(q) ||
          (p.websiteOrIg || "").toLowerCase().includes(q)
        ) {
          return true;
        }
        return (p.messages || []).some((m) =>
          String(m.text || "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const dr = rank(a) - rank(b);
        if (dr !== 0) return dr;
        const ta = new Date(
          a.lastIncomingAt || a.lastContactedAt || a.updatedAt || 0
        ).getTime();
        const tb = new Date(
          b.lastIncomingAt || b.lastContactedAt || b.updatedAt || 0
        ).getTime();
        return tb - ta;
      });
  }, [partners, filter, search]);

  const selected: PartnerStore | null = useMemo(
    () => partners.find((p) => p.id === selectedId) || filtered[0] || null,
    [partners, selectedId, filtered]
  );

  useEffect(() => {
    if (!selected) {
      setComposerText("");
      return;
    }
    if (selected.pendingDraft?.text && selected.pendingDraft.status !== "rejected") {
      setComposerText(selected.pendingDraft.text);
      return;
    }
    setComposerText(selected.messages.length === 0 ? selected.initialPitch : "");
  }, [selected?.id, selected?.pendingDraft?.id]);

  useEffect(() => {
    if (!selected) return;
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [selected?.id, selected?.messages.length, selected?.pendingDraft?.id, mobileChatOpen]);

  async function runAction(
    fn: () => Promise<{ message?: string } | unknown>,
    fallbackOk?: string
  ) {
    setBusy(true);
    setMessage(null);
    try {
      const res = (await fn()) as { message?: string } | undefined;
      setMessage(res?.message || fallbackOk || "Готово");
      await load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Ошибка выполнения");
    } finally {
      setBusy(false);
    }
  }

  async function handleDraftAi() {
    if (!selected) return;
    setDrafting(true);
    setMessage(null);
    try {
      const res = await api.draftPartnerReply(selected.id);
      if (res.ok && res.reply) {
        setComposerText(res.reply);
        if (
          res.suggestedStatus &&
          (res.suggestedStatus === "agreed" || res.suggestedStatus === "declined")
        ) {
          setMessage(
            `ИИ подготовил ответ (рекомендуемый статус: ${STATUS_LABEL[res.suggestedStatus].label}).`
          );
        } else {
          setMessage("Черновик готов — проверь и нажми «Одобрить и отправить».");
        }
        await load();
      } else {
        setMessage(res.error || "Не удалось сгенерировать ответ");
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Ошибка генерации ответа");
    } finally {
      setDrafting(false);
    }
  }

  async function handleSend() {
    if (!selected || !composerText.trim()) return;
    const textToSend = composerText.trim();
    if (hasPendingDraft(selected)) {
      await runAction(
        () =>
          api.approvePartnerDraft(
            selected.id,
            textToSend,
            selected.pendingDraft?.suggestedStatus || undefined
          ),
        isCloud
          ? "Одобрено! ПК отправит в WhatsApp в течение 15–20 сек."
          : `Ответ одобрен и отправлен в ${selected.name}!`
      );
    } else {
      await runAction(
        () => api.sendPartnerMessage(selected.id, textToSend),
        isCloud
          ? "Отправлено в очередь! ПК напечатает в WhatsApp в течение 15–20 сек."
          : `Сообщение отправлено в ${selected.name}!`
      );
    }
    setComposerText("");
  }

  async function handleAddPartner(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim() || !newPhone.trim()) return;
    setBusy(true);
    try {
      const res = await api.createPartner({
        name: newName.trim(),
        phone: newPhone.trim(),
        category: newCategory.trim() || "Детские товары",
        websiteOrIg: newIg.trim(),
      });
      setNewName("");
      setNewPhone("");
      setNewCategory("");
      setNewIg("");
      setShowAdd(false);
      setSelectedId(res.partner.id);
      setMobileChatOpen(true);
      setMessage(`Магазин «${res.partner.name}» добавлен.`);
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Ошибка добавления");
    } finally {
      setBusy(false);
    }
  }

  function handleSelectPartner(p: PartnerStore) {
    setSelectedId(p.id);
    setMobileChatOpen(true);
  }

  const waStatus = data?.whatsapp?.status || "unknown";
  const waConnectedPhone = data?.whatsapp?.connectedPhone || null;
  const waQrDataUrl = data?.whatsapp?.qrDataUrl || null;

  useEffect(() => {
    if (isCloud) return;
    if (waStatus !== "needs_qr" && waStatus !== "connecting") return;
    const fastTimer = setInterval(() => void load(), 3_000);
    return () => clearInterval(fastTimer);
  }, [isCloud, waStatus, load]);

  const waTone =
    waStatus === "logged_in"
      ? "success"
      : waStatus === "needs_qr" || waStatus === "connecting"
      ? "warning"
      : "secondary";
  const waLabel =
    waStatus === "logged_in"
      ? waConnectedPhone
        ? `WhatsApp Chrome · ${waConnectedPhone}`
        : "WhatsApp Chrome в сети"
      : waStatus === "needs_qr"
      ? "Отсканируйте QR"
      : waStatus === "connecting"
      ? "Подключение…"
      : "Не подключён";

  const selectedPalette = selected ? getAvatarPalette(selected.id) : AVATAR_PALETTES[0];

  return (
    <div className={`view-animate messenger-page ${mobileChatOpen ? "is-chat-open" : ""}`}>
      {/* Compact Top Control Bar (hidden on mobile while a chat is open) */}
      <div className="messenger-topbar">
        <div className="messenger-topbar-left">
          <div>
            <h1 className="messenger-page-title">Чаты · Партнёры</h1>
            <div className="messenger-kpi-strip">
              <M3Chip tone={counts.approval > 0 ? "warning" : "secondary"}>
                Ждут одобрения: {counts.approval}
              </M3Chip>
              <M3Chip tone="primary">Ответили: {counts.replied}</M3Chip>
              <M3Chip tone="success">Согласны: {counts.agreed}</M3Chip>
              <M3Chip tone={isCloud ? "primary" : waTone}>
                {isCloud ? "Синхронизация с ПК" : waLabel}
              </M3Chip>
            </div>
          </div>
        </div>

        <div className="messenger-topbar-actions">
          {!isCloud &&
            (waStatus !== "logged_in" ? (
              <M3Button
                variant="tonal"
                disabled={busy}
                onClick={() =>
                  runAction(
                    () => api.openWhatsApp(),
                    "Открывается Google Chrome с WhatsApp Web — отсканируйте QR-код."
                  )
                }
              >
                <QrCode size={14} />
                Открыть WhatsApp (Chrome)
              </M3Button>
            ) : (
              <>
                <M3Button
                  variant="tonal"
                  disabled={busy}
                  onClick={() => runAction(() => api.checkPartnerReplies())}
                >
                  <MessageSquare size={14} />
                  Синхр. чаты
                </M3Button>
                <M3Button
                  variant="tonal"
                  disabled={busy}
                  onClick={() => {
                    if (
                      window.confirm(
                        "Отключить текущую сессию WhatsApp Chrome? Потребуется снова отсканировать QR-код."
                      )
                    ) {
                      void runAction(() => api.logoutWhatsApp(), "WhatsApp отключён.");
                    }
                  }}
                >
                  <LogOut size={14} />
                  Выйти
                </M3Button>
              </>
            ))}
          {data?.whatsappAutoReply ? (
            <M3Button
              variant="danger"
              disabled={busy}
              onClick={() =>
                runAction(
                  () => api.stopAllAi("whatsapp"),
                  "ИИ-агент WhatsApp остановлен (проверка комментариев Threads продолжает работать)."
                )
              }
            >
              <Square size={13} />
              Остановить ИИ
            </M3Button>
          ) : (
            <M3Button
              variant="filled"
              disabled={busy}
              onClick={() =>
                runAction(
                  () => api.updateSettings({ whatsappAutoReply: true }),
                  "ИИ-агент запущен: сам пишет новым магазинам (09:00–21:30, до 8/день) и готовит черновики на одобрение."
                )
              }
            >
              <Play size={13} />
              Запустить ИИ
            </M3Button>
          )}
          <button
            type="button"
            className="kido-refresh-btn"
            onClick={() => setShowAdd((v) => !v)}
            title="Добавить магазин"
            aria-label="Добавить магазин"
          >
            {showAdd ? <X size={18} /> : <Plus size={18} />}
          </button>
          <button
            type="button"
            className="kido-refresh-btn"
            onClick={() => void load()}
            title="Обновить"
            aria-label="Обновить"
          >
            <RefreshCw size={17} className={loading ? "kido-spin" : ""} />
          </button>
        </div>
      </div>

      {message && (
        <div className="m3-banner m3-banner-info messenger-toast">
          <span>{message}</span>
          <button
            type="button"
            className="messenger-toast-close"
            onClick={() => setMessage(null)}
            aria-label="Закрыть"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {!isCloud && (waStatus === "needs_qr" || waStatus === "connecting") && (
        <div className="messenger-qr-card">
          <div className="messenger-qr-frame">
            {waQrDataUrl ? (
              <img
                src={waQrDataUrl}
                alt="WhatsApp QR-код"
                className="messenger-qr-img"
              />
            ) : (
              <RefreshCw size={28} className="kido-spin kido-text-muted" />
            )}
          </div>
          <div className="messenger-qr-info">
            <h2>
              {waQrDataUrl
                ? "Подключите WhatsApp по QR-коду"
                : "Подключение к WhatsApp…"}
            </h2>
            <ol className="messenger-qr-steps">
              <li>Откройте WhatsApp на телефоне</li>
              <li>Настройки → Связанные устройства → Привязать устройство</li>
              <li>
                Открыто окно Google Chrome с официальным WhatsApp Web — отсканируйте
                QR-код прямо в Chrome или здесь выше
              </li>
            </ol>
            <span className="messenger-qr-note">
              {data?.whatsapp?.message ||
                "Сессия сохраняется на ПК и переподключается автоматически."}
            </span>
          </div>
        </div>
      )}

      {showAdd && (
        <form onSubmit={handleAddPartner} className="kido-card messenger-add-form">
          <h2 className="kido-card-title">Добавить детский магазин</h2>
          <div className="kido-grid-2-wide">
            <input
              className="m3-input"
              placeholder="Название магазина *"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              required
            />
            <input
              className="m3-input"
              placeholder="WhatsApp (+996...) *"
              value={newPhone}
              onChange={(e) => setNewPhone(e.target.value)}
              required
            />
            <input
              className="m3-input"
              placeholder="Категория (одежда, игрушки...)"
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value)}
            />
            <input
              className="m3-input"
              placeholder="Сайт / Instagram / адрес"
              value={newIg}
              onChange={(e) => setNewIg(e.target.value)}
            />
          </div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <M3Button type="button" variant="tonal" onClick={() => setShowAdd(false)}>
              Отмена
            </M3Button>
            <M3Button type="submit" variant="filled" disabled={busy}>
              Добавить
            </M3Button>
          </div>
        </form>
      )}

      {/* Full Messenger Split Shell */}
      <div className={`messenger-shell ${mobileChatOpen ? "is-chat-open" : ""}`}>
        {/* Left Pane: Chat List */}
        <aside className="messenger-sidebar">
          <div className="messenger-sidebar-head">
            <div className="kido-search-pill messenger-search">
              <Search size={15} className="kido-text-muted kido-shrink-0" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Поиск чата или сообщения..."
              />
              {search && (
                <button
                  type="button"
                  className="messenger-search-clear"
                  onClick={() => setSearch("")}
                  aria-label="Очистить поиск"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            <div className="messenger-filter-row">
              {(
                [
                  ["all", `Все ${counts.all}`],
                  ["approval", `Одобрить ${counts.approval}`],
                  ["replied", `Ответили ${counts.replied}`],
                  ["sent", `В работе ${counts.sent}`],
                  ["new", `Новые ${counts.new}`],
                  ["agreed", `Согласны ${counts.agreed}`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`messenger-filter-chip ${filter === id ? "active" : ""} ${
                    id === "approval" && counts.approval > 0 ? "is-alert" : ""
                  }`}
                  onClick={() => setFilter(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="messenger-chat-list">
            {filtered.length === 0 ? (
              <div className="messenger-empty-list">Чаты не найдены</div>
            ) : (
              filtered.map((p) => {
                const active = selected?.id === p.id;
                const palette = getAvatarPalette(p.id);
                const pending = hasPendingDraft(p);
                const sending = p.pendingDraft?.status === "approved" || Boolean(p.pendingManualSend);
                const lastIso =
                  p.messages[p.messages.length - 1]?.at || p.lastIncomingAt || p.lastContactedAt;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleSelectPartner(p)}
                    className={`messenger-chat-row ${active ? "active" : ""}`}
                  >
                    <div
                      className="messenger-avatar"
                      style={{ background: palette.bg, color: palette.fg }}
                    >
                      {getInitials(p.name)}
                      {p.status === "agreed" && (
                        <span className="messenger-avatar-dot is-agreed" aria-hidden="true" />
                      )}
                      {p.status === "replied" && !pending && (
                        <span className="messenger-avatar-dot is-replied" aria-hidden="true" />
                      )}
                    </div>

                    <div className="messenger-row-body">
                      <div className="messenger-row-top">
                        <span className="messenger-row-name">{p.name}</span>
                        <span className="messenger-row-time">{formatChatTime(lastIso)}</span>
                      </div>
                      <div className="messenger-row-bottom">
                        <span className="messenger-row-preview">{getLastPreview(p)}</span>
                        {pending ? (
                          <span className="messenger-badge is-warning">Одобрить</span>
                        ) : sending ? (
                          <span className="messenger-badge is-sending">Отпр…</span>
                        ) : p.status === "agreed" ? (
                          <span className="messenger-badge is-success">Согласен</span>
                        ) : p.status === "invalid_number" ? (
                          <span className="messenger-badge is-error">Нет WA</span>
                        ) : null}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Pane: Active Chat */}
        <section className="messenger-chat">
          {!selected ? (
            <div className="messenger-empty-chat">
              <MessageSquare size={34} strokeWidth={1.6} />
              <strong>Выберите чат слева</strong>
              <span>Здесь откроется переписка с магазином и готовые ответы ИИ.</span>
            </div>
          ) : (
            <>
              {/* Sticky Chat Header */}
              <header className="messenger-chat-header">
                <button
                  type="button"
                  className="messenger-back-btn"
                  onClick={() => setMobileChatOpen(false)}
                  aria-label="Назад к списку чатов"
                >
                  <ArrowLeft size={19} />
                </button>

                <div
                  className="messenger-avatar is-sm"
                  style={{ background: selectedPalette.bg, color: selectedPalette.fg }}
                >
                  {getInitials(selected.name)}
                </div>

                <div className="messenger-chat-title-wrap">
                  <div className="messenger-chat-title-row">
                    <h2 className="messenger-chat-name">{selected.name}</h2>
                    <M3Chip tone={STATUS_LABEL[selected.status].tone}>
                      {STATUS_LABEL[selected.status].label}
                    </M3Chip>
                  </div>
                  <p className="messenger-chat-sub">
                    {selected.displayPhone}
                    {selected.websiteOrIg ? ` · ${selected.websiteOrIg}` : ""}
                    {selected.category ? ` · ${selected.category}` : ""}
                  </p>
                </div>

                <div className="messenger-header-actions">
                  <button
                    type="button"
                    className="messenger-icon-action is-ok"
                    title="Договорились"
                    aria-label="Договорились"
                    onClick={() =>
                      void runAction(
                        () => api.updatePartner(selected.id, { status: "agreed" }),
                        `${selected.name}: статус «Договорились».`
                      )
                    }
                  >
                    <CheckCircle2 size={17} />
                  </button>
                  <button
                    type="button"
                    className="messenger-icon-action is-warn"
                    title="Отказ"
                    aria-label="Отказ"
                    onClick={() =>
                      void runAction(
                        () => api.updatePartner(selected.id, { status: "declined" }),
                        `${selected.name}: статус «Отказ».`
                      )
                    }
                  >
                    <XCircle size={17} />
                  </button>
                  {!isCloud && (
                    <button
                      type="button"
                      className="messenger-icon-action is-del"
                      title="Удалить магазин"
                      aria-label="Удалить магазин"
                      onClick={() => {
                        if (window.confirm(`Удалить ${selected.name} из списка?`)) {
                          void runAction(
                            () => api.deletePartner(selected.id),
                            "Магазин удалён."
                          );
                        }
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>
              </header>

              {/* Scrollable Message Feed */}
              <div className="messenger-messages">
                {selected.notes && (
                  <div className="messenger-note-pill">{selected.notes}</div>
                )}

                {selected.messages.length === 0 ? (
                  <div className="messenger-empty-chat is-inline">
                    <MessageSquare size={28} strokeWidth={1.6} />
                    <strong>Переписка ещё не начата</strong>
                    <span>Ниже уже готово короткое приветствие от лица Акимхана.</span>
                  </div>
                ) : (
                  selected.messages.map((m, idx) => {
                    const prev = idx > 0 ? selected.messages[idx - 1] : null;
                    const showDivider =
                      !prev || !isSameDay(new Date(prev.at), new Date(m.at));
                    const isAuto = Boolean(
                      (m as { isAutoGreeting?: boolean }).isAutoGreeting
                    );
                    return (
                      <div key={m.id} className="messenger-msg-group">
                        {showDivider && (
                          <div className="messenger-date-divider">
                            <span>{formatDateDivider(m.at)}</span>
                          </div>
                        )}
                        <div
                          className={`messenger-bubble ${
                            m.direction === "out" ? "is-out" : "is-in"
                          }`}
                        >
                          <div className="messenger-bubble-text">{m.text}</div>
                          <div className="messenger-bubble-meta">
                            {m.direction === "out" ? (
                              <span>{m.by === "ai" ? "ИИ" : "Вы"}</span>
                            ) : isAuto ? (
                              <span className="messenger-auto-tag">Автоответчик</span>
                            ) : null}
                            <span>{formatBubbleTime(m.at)}</span>
                            {m.direction === "out" && <CheckCheck size={13} />}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Queued / Sending Indicator */}
              {(selected.pendingDraft?.status === "approved" ||
                selected.pendingManualSend) && (
                <div className="messenger-sending-strip">
                  Одобрено — ПК печатает и отправляет сообщение в WhatsApp…
                </div>
              )}

              {/* Pending AI Draft Approval Card */}
              {hasPendingDraft(selected) && selected.pendingDraft && (
                <div className="messenger-draft-card">
                  <div className="messenger-draft-head">
                    <strong>Готовый ответ ИИ — отправка после одобрения</strong>
                    {selected.pendingDraft.suggestedStatus &&
                      (selected.pendingDraft.suggestedStatus === "agreed" ||
                        selected.pendingDraft.suggestedStatus === "declined") && (
                        <M3Chip tone={STATUS_LABEL[selected.pendingDraft.suggestedStatus].tone}>
                          Статус: {STATUS_LABEL[selected.pendingDraft.suggestedStatus].label}
                        </M3Chip>
                      )}
                  </div>
                  <div className="messenger-draft-actions">
                    <M3Button
                      variant="filled"
                      disabled={busy || !composerText.trim()}
                      onClick={() => void handleSend()}
                    >
                      <CheckCircle2 size={15} />
                      Одобрить и отправить
                    </M3Button>
                    <M3Button
                      variant="tonal"
                      disabled={busy}
                      onClick={async () => {
                        await runAction(
                          () => api.rejectPartnerDraft(selected.id),
                          `Черновик для ${selected.name} отклонён.`
                        );
                        setComposerText("");
                      }}
                    >
                      <XCircle size={15} />
                      Отклонить
                    </M3Button>
                  </div>
                </div>
              )}

              {/* Bottom Composer Bar */}
              <div className="messenger-composer">
                {!isCloud && (
                  <button
                    type="button"
                    className="messenger-composer-ai"
                    disabled={drafting || busy}
                    title="Сгенерировать ответ от ИИ (DeepSeek)"
                    aria-label="Сгенерировать ответ от ИИ"
                    onClick={() => void handleDraftAi()}
                  >
                    <Sparkles size={18} className={drafting ? "kido-spin" : ""} />
                  </button>
                )}
                <textarea
                  className="messenger-composer-input"
                  rows={2}
                  value={composerText}
                  onChange={(e) => setComposerText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !isCloud) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  placeholder={
                    hasPendingDraft(selected)
                      ? "Отредактируйте ответ ИИ перед отправкой..."
                      : "Написать сообщение в WhatsApp..."
                  }
                />
                <button
                  type="button"
                  className="messenger-send-btn"
                  disabled={busy || !composerText.trim()}
                  aria-label="Отправить"
                  onClick={() => void handleSend()}
                >
                  <Send size={18} />
                </button>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
