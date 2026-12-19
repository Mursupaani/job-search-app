import { useId, useState } from "react";
import type { ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Badge, type BadgeVariant } from "./Badge.tsx";

export interface CollapsibleGroupProps {
  title: string;
  count: number;
  subtitle?: string;
  categoryBadge?: {
    label: string;
    variant?: BadgeVariant;
  };
  defaultExpanded?: boolean;
  children: ReactNode;
}

export function CollapsibleGroup({
  title,
  count,
  subtitle,
  categoryBadge,
  defaultExpanded = true,
  children,
}: CollapsibleGroupProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const contentId = useId();
  const headingId = useId();

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-xl border border-border-subtle bg-surface-subtle/40 shadow-xs"
    >
      <h3 id={headingId} className="m-0">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={contentId}
          onClick={() => setExpanded((open) => !open)}
          className="flex w-full items-center justify-between gap-3 rounded-xl px-4 py-3 text-left transition-colors hover:bg-surface-hover/40"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            {expanded ? (
              <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
            )}
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-ink-primary">{title}</span>
                <Badge variant="neutral" className="tabular-nums">
                  {count}
                </Badge>
                {categoryBadge && (
                  <Badge variant={categoryBadge.variant ?? "accent"}>{categoryBadge.label}</Badge>
                )}
              </span>
              {subtitle && (
                <span className="mt-0.5 block truncate text-xs font-normal text-ink-secondary">
                  {subtitle}
                </span>
              )}
            </span>
          </span>
          <span className="shrink-0 text-xs font-medium text-ink-muted">
            {expanded ? "Hide" : "Show"}
          </span>
        </button>
      </h3>

      {expanded && (
        <div id={contentId} className="border-t border-border-subtle p-3.5 sm:p-4">
          {children}
        </div>
      )}
    </section>
  );
}
