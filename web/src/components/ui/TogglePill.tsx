import { Check } from "lucide-react";

export interface TogglePillProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}

export function TogglePill({
  label,
  checked,
  onChange,
  disabled = false,
  ariaLabel,
}: TogglePillProps) {
  return (
    <label
      className={[
        "inline-flex select-none items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors focus-within:ring-2 focus-within:ring-accent focus-within:ring-offset-1 focus-within:ring-offset-surface-card",
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
        checked
          ? "border-accent-border bg-accent-soft text-accent-ink"
          : "border-border-subtle bg-surface-subtle text-ink-muted hover:border-border-strong hover:text-ink-secondary",
      ].join(" ")}
    >
      <input
        type="checkbox"
        className="sr-only"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.target.checked)}
      />
      {checked && <Check className="h-3 w-3 stroke-[2.5]" aria-hidden="true" />}
      <span>{label}</span>
    </label>
  );
}
