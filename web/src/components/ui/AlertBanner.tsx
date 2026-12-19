import type { ReactNode } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from "lucide-react";

export type AlertVariant = "info" | "success" | "warning" | "error";

export interface AlertBannerProps {
  variant?: AlertVariant;
  title?: string;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

const variantStyles: Record<AlertVariant, string> = {
  info: "border-accent-border bg-accent-soft text-accent-ink",
  success: "border-positive-border bg-positive-soft text-positive-ink",
  warning: "border-warning-border bg-warning-soft text-warning-ink",
  error: "border-danger-border bg-danger-soft text-danger-ink",
};

const variantIcons = {
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  error: AlertCircle,
};

export function AlertBanner({
  variant = "info",
  title,
  children,
  actions,
  className = "",
}: AlertBannerProps) {
  const Icon = variantIcons[variant];
  const role = variant === "error" ? "alert" : "status";

  return (
    <div
      role={role}
      aria-live="polite"
      className={[
        "flex flex-wrap items-start justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-sm",
        variantStyles[variant],
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0 space-y-0.5">
          {title && <p className="font-semibold leading-snug">{title}</p>}
          {children && <div className="text-xs leading-relaxed opacity-95">{children}</div>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
