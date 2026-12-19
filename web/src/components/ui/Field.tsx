import type { ReactNode } from "react";

export function inputClassName(hasError = false, extra = ""): string {
  return [
    "w-full rounded-lg border bg-surface-card px-3 py-2 text-sm text-ink-primary placeholder:text-ink-muted/80 transition-colors",
    "focus:outline-none focus:ring-2",
    hasError
      ? "border-danger focus:border-danger focus:ring-danger/25"
      : "border-border-strong focus:border-accent focus:ring-accent/25",
    "disabled:bg-surface-subtle disabled:text-ink-muted disabled:cursor-not-allowed",
    extra,
  ]
    .filter(Boolean)
    .join(" ");
}

export interface FieldProps {
  htmlFor?: string;
  label: string;
  labelAction?: ReactNode;
  hint?: string;
  hintId?: string;
  error?: string;
  errorId?: string;
  headerRight?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function Field({
  htmlFor,
  label,
  labelAction,
  hint,
  hintId,
  error,
  errorId,
  headerRight,
  className = "",
  children,
}: FieldProps) {
  return (
    <div className={["space-y-1.5", className].filter(Boolean).join(" ")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5">
          <label htmlFor={htmlFor} className="text-sm font-medium text-ink-primary">
            {label}
          </label>
          {labelAction}
        </div>
        {headerRight}
      </div>
      {children}
      {hint && (
        <p id={hintId} className="text-xs leading-relaxed text-ink-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-xs font-medium text-danger-ink">
          {error}
        </p>
      )}
    </div>
  );
}
