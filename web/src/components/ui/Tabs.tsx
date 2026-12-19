import { useRef } from "react";
import type { KeyboardEvent } from "react";

export interface TabItem<T extends string> {
  id: T;
  label: string;
  count?: number;
  attention?: boolean;
  attentionLabel?: string;
}

export interface TabsProps<T extends string> {
  tabs: readonly TabItem<T>[];
  activeTab: T;
  ariaLabel: string;
  idPrefix: string;
  onSelect: (tab: T) => void;
}

export function Tabs<T extends string>({
  tabs,
  activeTab,
  ariaLabel,
  idPrefix,
  onSelect,
}: TabsProps<T>) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function focusIndex(nextIndex: number) {
    const tab = tabs[nextIndex];
    if (!tab) return;
    onSelect(tab.id);
    buttonRefs.current[nextIndex]?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      focusIndex((index + 1) % tabs.length);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      focusIndex((index - 1 + tabs.length) % tabs.length);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusIndex(tabs.length - 1);
    }
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="flex flex-wrap gap-1 border-b border-border-subtle"
    >
      {tabs.map((tab, index) => {
        const selected = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              buttonRefs.current[index] = el;
            }}
            id={`${idPrefix}-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel-${tab.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onSelect(tab.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={[
              "relative -mb-px inline-flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap",
              selected
                ? "border-accent text-accent-ink dark:text-accent-ink"
                : "border-transparent text-ink-secondary hover:border-border-strong hover:text-ink-primary",
            ].join(" ")}
          >
            <span>{tab.label}</span>
            {typeof tab.count === "number" && (
              <span
                className={[
                  "tabular-nums rounded-full px-1.5 py-0.5 text-[11px] font-medium leading-none",
                  selected
                    ? "bg-accent-soft text-accent-ink"
                    : "bg-surface-subtle text-ink-muted",
                ].join(" ")}
              >
                {tab.count}
              </span>
            )}
            {tab.attention && (
              <span
                className="h-2 w-2 rounded-full bg-warning"
                aria-label={tab.attentionLabel ?? "Needs attention"}
                title={tab.attentionLabel ?? "Needs attention"}
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
