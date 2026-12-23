import React from "react";
import type { Audience, PostFormat, PostStatus } from "../types";

export const STATUS_META: Record<
  PostStatus,
  {
    label: string;
    tone: "primary" | "secondary" | "success" | "warning" | "error" | "tertiary";
    dot: "green" | "blue" | "amber" | "red" | "gray";
  }
> = {
  planned: { label: "Запланировано", tone: "secondary", dot: "gray" },
  needs_media: { label: "Нужен дизайн", tone: "warning", dot: "amber" },
  ready: { label: "Готово", tone: "primary", dot: "blue" },
  published: { label: "Опубликовано", tone: "success", dot: "green" },
  paused_auth: { label: "Нужен вход / 2FA", tone: "error", dot: "red" },
  failed: { label: "Ошибка", tone: "error", dot: "red" },
};

export const FORMAT_META: Record<PostFormat, string> = {
  post: "Пост",
  reel: "Reels",
  thread: "Threads",
};

export const AUDIENCE_META: Record<Audience, string> = {
  parents: "Родители",
  kids_shops: "Магазины",
  furniture_shops: "Мебель",
};

export function StatusDot({
  color,
  title,
}: {
  color: "green" | "blue" | "amber" | "red" | "gray";
  title?: string;
}) {
  return <span className={`status-dot status-dot-${color}`} title={title} aria-label={title} />;
}

export function M3Chip({
  tone = "secondary",
  children,
}: {
  tone?: "primary" | "secondary" | "success" | "warning" | "error" | "tertiary" | "on-canvas";
  children: React.ReactNode;
}) {
  return <span className={`m3-chip m3-chip-${tone}`}>{children}</span>;
}

export function M3Button({
  variant = "filled",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "filled" | "yellow" | "tonal" | "outlined" | "danger" | "text";
}) {
  return (
    <button
      {...props}
      className={`m3-btn m3-btn-${variant} ${className}`.trim()}
    />
  );
}
