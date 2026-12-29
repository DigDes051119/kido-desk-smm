import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  MessageSquare,
  Phone,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Store,
  Trash2,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import type { PartnerStatus, PartnerStore, PartnersStateResponse } from "../types";
import { M3Button, M3Chip } from "./M3Components";

const STATUS_LABEL: Record<PartnerStatus, { label: string; tone: "primary" | "secondary" | "success" | "warning" | "error" }> = {
  new: { label: "Новый", tone: "secondary" },
  sent: { label: "Отправлено", tone: "primary" },
  replied: { label: "Ответили", tone: "warning" },
  agreed: { label: "Договорились", tone: "success" },
  declined: { label: "Отказ", tone: "error" },
  invalid_number: { label: "Нет WhatsApp", tone: "error" },
};

export function PartnersPanel() {
  const [data, setData] = useState<PartnersStateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | PartnerStatus>("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [composerText, setComposerText] = useState("");

  const [showAdd, setShowAdd] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newCategory, setNewCategory] = useState("");
  const [newIg, setNewIg] = useState("");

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
    return () => clearInterval(timer);
  }, [load]);

  const partners = data?.partners || [];

  const counts = useMemo(() => {
    const c = { all: partners.length, new: 0, sent: 0, replied: 0, agreed: 0, declined: 0, invalid_number: 0 };
    for (const p of partners) {
      if (p.status in c) c[p.status]++;
    }
    return c;
  }, [partners]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return partners.filter((p) => {
      if (filter !== "all" && p.status !== filter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.phone.includes(q) ||
        (p.websiteOrIg || "").toLowerCase().includes(q)
      );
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
    if (selected.pendingDraft?.text) {
      setComposerText(selected.pendingDraft.text);
      return;
    }
    setComposerText(selected.messages.length === 0 ? selected.initialPitch : "");
  }, [selected?.id, selected?.pendingDraft?.id]);

  async function runAction(fn: () => Promise<{ message?: string } | unknown>, fallbackOk?: string) {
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
        if (res.suggestedStatus && (res.suggestedStatus === "agreed" || res.suggestedStatus === "declined")) {
          setMessage(`ИИ подготовил ответ (рекомендуемый статус: ${STATUS_LABEL[res.suggestedStatus].label}).`);
        } else {
          setMessage("Черновик ответа от лица Акимхана готов — проверь и нажми «Отправить».");
        }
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
    await runAction(
      () => api.sendPartnerMessage(selected.id, composerText.trim()),
      `Сообщение отправлено в ${selected.name}!`
    );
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
      setMessage(`Магазин «${res.partner.name}» добавлен.`);
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Ошибка добавления");
    } finally {
      setBusy(false);
    }
  }

  const waStatus = data?.whatsapp?.status || "unknown";
  const waTone = waStatus === "logged_in" ? "success" : waStatus === "needs_qr" ? "warning" : "secondary";
  const waLabel =
    waStatus === "logged_in"
      ? "WhatsApp подключён"
      : waStatus === "needs_qr"
      ? "Нужен QR-код"
      : "Не подключён";

  return (
    <div className="view-animate kido-stack">
      <header className="studio-header">
        <div>
          <h1 className="kido-page-title">Партнёры · WhatsApp</h1>
          <p className="studio-subtitle">
            20 детских магазинов Бишкека · переписка от лица Акимхана через Playwright + DeepSeek
          </p>
        </div>
        <button
          type="button"
          className="kido-refresh-btn"
          onClick={() => void load()}
          aria-label="Обновить"
        >
          <RefreshCw size={18} className={loading ? "kido-spin" : ""} />
        </button>
      </header>

      {/* WhatsApp Control Card */}
      <div className="kido-card">
        <div className="kido-card-head" style={{ flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div className="kido-icon-circle">
              <QrCode size={17} />
            </div>
            <div>
              <p className="kido-card-title" style={{ margin: 0 }}>WhatsApp Web (Playwright)</p>
              <p className="kido-caption" style={{ marginTop: 2 }}>
                {data?.whatsapp?.message || "Откройте Chrome и отсканируйте QR-код с телефона"}
              </p>
            </div>
          </div>
          <M3Chip tone={waTone}>{waLabel}</M3Chip>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <M3Button
            variant="filled"
            disabled={busy}
            onClick={() => runAction(() => api.openWhatsApp(), "Окно WhatsApp Web открыто.")}
          >
            <QrCode size={15} />
            Открыть WhatsApp (QR)
          </M3Button>
          <M3Button
            variant="tonal"
            disabled={busy}
            onClick={() => runAction(() => api.checkWhatsAppSession())}
          >
            <ShieldCheck size={15} />
            Проверить вход
          </M3Button>
          <M3Button
            variant="tonal"
            disabled={busy}
            onClick={() => runAction(() => api.checkPartnerReplies())}
          >
            <MessageSquare size={15} />
            Проверить ответы
          </M3Button>
          {data?.whatsappAutoReply ? (
            <M3Button
              variant="danger"
              disabled={busy}
              onClick={() => runAction(() => api.stopAllAi(), "Все автоответы ИИ остановлены.")}
            >
              <Square size={14} />
              Остановить ИИ
            </M3Button>
          ) : (
            <M3Button
              variant="tonal"
              disabled={busy}
              onClick={() =>
                runAction(
                  () => api.updateSettings({ whatsappAutoReply: true }),
                  "Автономные ответы DeepSeek включены."
                )
              }
            >
              <Play size={14} />
              Включить ИИ
            </M3Button>
          )}
          {data?.batchRunning ? (
            <M3Button
              variant="danger"
              onClick={() => runAction(() => api.stopPartnerOutreachBatch(), "Останавливаю рассылку...")}
            >
              <Square size={14} />
              Остановить рассылку
            </M3Button>
          ) : (
            <M3Button
              variant="outlined"
              disabled={busy || counts.new === 0}
              onClick={() => {
                if (
                  window.confirm(
                    "Запустить безопасную рассылку (до 5 новых магазинов, пауза 2.5–5 мин, лимит 10/день, с 09:00 до 21:30 по Бишкеку)?"
                  )
                ) {
                  void runAction(() => api.startPartnerOutreachBatch(5));
                }
              }}
            >
              <Play size={14} />
              Рассылка (5 шт.)
            </M3Button>
          )}
        </div>

        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            cursor: "pointer",
            fontSize: 13,
            fontWeight: 500,
            color: "var(--ink-primary)",
            paddingTop: 2,
          }}
        >
          <input
            type="checkbox"
            checked={Boolean(data?.whatsappAutoReply)}
            onChange={(e) =>
              void runAction(
                () => api.updateSettings({ whatsappAutoReply: e.target.checked }),
                e.target.checked
                  ? "Автономные ответы DeepSeek включены (с антибан-паузами и пропуском автоответчиков)."
                  : "Автономные ответы DeepSeek выключены."
              )
            }
            style={{ width: 17, height: 17, accentColor: "#007de4" }}
          />
          Автономно отвечать магазинам через DeepSeek (с антибан-паузами и пропуском автоответчиков)
        </label>
      </div>

      {message && <div className="m3-banner m3-banner-info">{message}</div>}

      {/* KPI Strip */}
      <div className="kido-grid-4">
        <div className="kido-card kido-kpi-card">
          <div className="kido-icon-circle is-sm"><Store size={15} /></div>
          <p className="kido-kpi-val">{counts.all}</p>
          <p className="kido-kpi-label">Всего магазинов</p>
        </div>
        <div className="kido-card kido-kpi-card">
          <div className="kido-icon-circle is-sm"><Send size={15} /></div>
          <p className="kido-kpi-val">{counts.sent}</p>
          <p className="kido-kpi-label">Отправлено</p>
        </div>
        <div className="kido-card kido-kpi-card">
          <div className="kido-icon-circle is-sm"><MessageSquare size={15} /></div>
          <p className="kido-kpi-val">{counts.replied}</p>
          <p className="kido-kpi-label">Ответили</p>
        </div>
        <div className="kido-card kido-kpi-card">
          <div className="kido-icon-circle is-sm" style={{ background: "#e7f8ee", color: "#16a34a" }}>
            <CheckCircle2 size={15} />
          </div>
          <p className="kido-kpi-val">{counts.agreed}</p>
          <p className="kido-kpi-label">Договорились</p>
        </div>
      </div>

      {/* Filters & Add */}
      <div className="kido-users-toolbar">
        <div className="kido-search-pill">
          <Search size={16} className="kido-text-muted kido-shrink-0" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск по магазину, категории или номеру..."
          />
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          {(
            [
              ["all", `Все (${counts.all})`],
              ["new", `Новые (${counts.new})`],
              ["sent", `Отправлено (${counts.sent})`],
              ["replied", `Ответили (${counts.replied})`],
              ["agreed", `Согласны (${counts.agreed})`],
              ["declined", `Отказ (${counts.declined})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`filter-pill ${filter === id ? "active" : ""}`}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            className="filter-pill is-add"
            onClick={() => setShowAdd((v) => !v)}
          >
            <Plus size={15} />
            Магазин
          </button>
        </div>
      </div>

      {showAdd && (
        <form onSubmit={handleAddPartner} className="kido-card">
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

      {/* Split CRM List + Active Dialogue */}
      <div className="partners-split">
        <div className="partners-list">
          {filtered.length === 0 ? (
            <div className="studio-empty-state">Магазины не найдены.</div>
          ) : (
            filtered.map((p) => {
              const st = STATUS_LABEL[p.status] || STATUS_LABEL.new;
              const active = selected?.id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedId(p.id)}
                  className={`partner-list-card ${active ? "active" : ""}`}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, width: "100%" }}>
                    <strong style={{ fontSize: 14, color: "var(--ink-primary)" }}>{p.name}</strong>
                    <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", justifyContent: "flex-end" }}>
                      {p.pendingDraft && <M3Chip tone="warning">На проверке</M3Chip>}
                      <M3Chip tone={st.tone}>{st.label}</M3Chip>
                    </div>
                  </div>
                  <span style={{ fontSize: 12, color: "var(--ink-secondary)" }}>{p.category}</span>
                  <span style={{ fontSize: 11.5, color: "var(--ink-muted)", display: "inline-flex", alignItems: "center", gap: 5 }}>
                    <Phone size={12} />
                    {p.displayPhone}
                    {p.websiteOrIg ? ` · ${p.websiteOrIg}` : ""}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="kido-card partners-detail">
          {!selected ? (
            <div className="studio-empty-state" style={{ boxShadow: "none" }}>
              Выберите магазин из списка слева.
            </div>
          ) : (
            <>
              <div className="kido-card-head" style={{ flexWrap: "wrap", gap: 8 }}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <h2 className="kido-card-title" style={{ fontSize: 17 }}>{selected.name}</h2>
                    <M3Chip tone={STATUS_LABEL[selected.status].tone}>
                      {STATUS_LABEL[selected.status].label}
                    </M3Chip>
                  </div>
                  <p className="kido-caption" style={{ marginTop: 3 }}>
                    {selected.category} · {selected.displayPhone}
                    {selected.websiteOrIg ? ` · ${selected.websiteOrIg}` : ""}
                  </p>
                </div>

                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="kido-mod-btn is-unban"
                    style={{ flex: "none" }}
                    onClick={() =>
                      void runAction(
                        () => api.updatePartner(selected.id, { status: "agreed" }),
                        `${selected.name}: статус «Договорились».`
                      )
                    }
                  >
                    <CheckCircle2 size={14} />
                    Согласен
                  </button>
                  <button
                    type="button"
                    className="kido-mod-btn is-ban"
                    onClick={() =>
                      void runAction(
                        () => api.updatePartner(selected.id, { status: "declined" }),
                        `${selected.name}: статус «Отказ».`
                      )
                    }
                  >
                    <XCircle size={14} />
                    Отказ
                  </button>
                  <button
                    type="button"
                    className="kido-mod-delete-btn"
                    title="Удалить магазин"
                    onClick={() => {
                      if (window.confirm(`Удалить ${selected.name} из списка?`)) {
                        void runAction(() => api.deletePartner(selected.id), "Магазин удалён.");
                      }
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>

              {selected.notes && (
                <p className="kido-caption" style={{ background: "var(--bg-tile)", padding: "8px 12px", borderRadius: 12 }}>
                  {selected.notes}
                </p>
              )}

              {/* Chat Thread */}
              <div className="partner-chat-box">
                {selected.messages.length === 0 ? (
                  <p className="kido-caption" style={{ textAlign: "center", padding: "18px 8px" }}>
                    Сообщений ещё нет. Ниже готовое персональное предложение от лица Акимхана — нажми «Отправить в WhatsApp».
                  </p>
                ) : (
                  selected.messages.map((m) => (
                    <div
                      key={m.id}
                      className={`partner-bubble ${m.direction === "out" ? "is-out" : "is-in"}`}
                    >
                      <span className="partner-bubble-meta">
                        {m.direction === "out"
                          ? m.by === "ai"
                            ? "Акимхан (ИИ DeepSeek)"
                            : "Акимхан (мы)"
                          : selected.name}{" "}
                        · {new Date(m.at).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                      </span>
                      <div style={{ whiteSpace: "pre-wrap" }}>{m.text}</div>
                    </div>
                  ))
                )}
              </div>

              {/* Pending Draft Supervisor Banner */}
              {selected.pendingDraft && (
                <div
                  className="m3-banner m3-banner-warning"
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    borderRadius: 16,
                    padding: "12px 14px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                    <strong style={{ fontSize: 13.5 }}>Черновик DeepSeek ждёт проверки</strong>
                    {selected.pendingDraft.suggestedStatus &&
                      (selected.pendingDraft.suggestedStatus === "agreed" ||
                        selected.pendingDraft.suggestedStatus === "declined") && (
                        <M3Chip tone={STATUS_LABEL[selected.pendingDraft.suggestedStatus].tone}>
                          Предложен статус: {STATUS_LABEL[selected.pendingDraft.suggestedStatus].label}
                        </M3Chip>
                      )}
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <M3Button
                      variant="filled"
                      disabled={busy || !composerText.trim()}
                      onClick={async () => {
                        const finalText = composerText.trim() || selected.pendingDraft?.text || "";
                        if (!finalText) return;
                        await runAction(
                          () =>
                            api.approvePartnerDraft(
                              selected.id,
                              finalText,
                              selected.pendingDraft?.suggestedStatus || undefined
                            ),
                          `Черновик утверждён и отправлен в ${selected.name}!`
                        );
                        setComposerText("");
                      }}
                    >
                      <CheckCircle2 size={15} />
                      Утвердить и отправить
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

              {/* Composer */}
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <textarea
                  className="m3-textarea"
                  rows={5}
                  value={composerText}
                  onChange={(e) => setComposerText(e.target.value)}
                  placeholder="Введите сообщение магазину или нажмите «Ответ от ИИ»..."
                />
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "space-between" }}>
                  <M3Button
                    variant="tonal"
                    disabled={drafting || busy}
                    onClick={() => void handleDraftAi()}
                  >
                    <Sparkles size={15} />
                    {drafting ? "Думаю…" : "Ответ от ИИ (DeepSeek)"}
                  </M3Button>
                  <M3Button
                    variant="filled"
                    disabled={busy || !composerText.trim()}
                    onClick={() => void handleSend()}
                  >
                    <Send size={15} />
                    Отправить в WhatsApp
                  </M3Button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
