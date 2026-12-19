import { useEffect, useId, useRef, useState } from "react";

export interface InfoPopoverProps {
  label: string;
  details: string;
  example: string;
  align?: "left" | "right" | "center";
}

const alignClasses: Record<NonNullable<InfoPopoverProps["align"]>, string> = {
  left: "left-0",
  right: "left-0 md:left-auto md:right-0",
  center: "left-0 sm:left-1/2 sm:-translate-x-1/2",
};

/** Accessible strict-CSP info popover triggered by hover, click, or keyboard focus. */
export function InfoPopover({
  label,
  details,
  example,
  align = "right",
}: InfoPopoverProps) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const popoverId = useId();

  const isOpen = pinned || hovered || focused;

  useEffect(() => {
    if (!isOpen) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPinned(false);
        setHovered(false);
        setFocused(false);
      }
    }

    function handlePointerDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setPinned(false);
        setHovered(false);
        setFocused(false);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [isOpen]);

  function handleClick() {
    if (pinned) {
      setPinned(false);
      setHovered(false);
      setFocused(false);
    } else {
      setPinned(true);
    }
  }

  return (
    <span
      ref={containerRef}
      className="relative inline-flex items-center"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        aria-label={`More info about ${label}`}
        aria-expanded={isOpen}
        aria-controls={popoverId}
        aria-describedby={isOpen ? popoverId : undefined}
        onClick={handleClick}
        onFocus={() => setFocused(true)}
        onBlur={(event) => {
          if (!containerRef.current?.contains(event.relatedTarget as Node | null)) {
            setFocused(false);
            setPinned(false);
          }
        }}
        className={[
          "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold transition-colors",
          isOpen
            ? "border-accent-border bg-accent-soft text-accent-ink"
            : "border-border-strong bg-surface-subtle text-ink-secondary hover:border-accent-border hover:bg-accent-soft hover:text-accent-ink",
        ].join(" ")}
      >
        ?
      </button>

      {isOpen && (
        <div
          id={popoverId}
          role="region"
          aria-label={`${label} explanation`}
          className={[
            "absolute bottom-full z-30 w-64 max-w-[calc(100vw-2rem)] pb-2 sm:w-72",
            alignClasses[align],
          ].join(" ")}
        >
          <div className="rounded-xl border border-border-strong bg-surface-card p-3.5 text-left text-xs leading-relaxed text-ink-secondary shadow-lg">
            <p className="font-semibold text-ink-primary">{label}</p>
            <p className="mt-1">{details}</p>
            <div className="mt-2 rounded-lg border border-border-subtle bg-surface-subtle/70 px-2.5 py-2 text-[11px] leading-relaxed text-ink-primary">
              <span className="font-semibold text-accent-ink">Example:</span> {example}
            </div>
          </div>
        </div>
      )}
    </span>
  );
}
