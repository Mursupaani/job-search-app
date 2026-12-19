import type { ReactNode } from "react";

export type BadgeVariant = "neutral" | "accent" | "positive" | "warning" | "danger";

export interface BadgeProps {
  variant?: BadgeVariant;
  className?: string;
  children: ReactNode;
}

const badgeClasses: Record<BadgeVariant, string> = {
  neutral: "bg-surface-subtle text-ink-secondary border-border-subtle",
  accent: "bg-accent-soft text-accent-ink border-accent-border",
  positive: "bg-positive-soft text-positive-ink border-positive-border",
  warning: "bg-warning-soft text-warning-ink border-warning-border",
  danger: "bg-danger-soft text-danger-ink border-danger-border",
};

export function Badge({ variant = "neutral", className = "", children }: BadgeProps) {
  return (
    <span
      className={[
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium leading-4 whitespace-nowrap",
        badgeClasses[variant],
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {children}
    </span>
  );
}
