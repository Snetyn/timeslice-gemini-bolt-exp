import {
  useEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";

type OverlayFrameProps = {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  labelledBy?: string;
  label?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  returnFocusRef?: RefObject<HTMLElement | null>;
  className?: string;
  contentClassName?: string;
  closeOnEscape?: boolean;
  closeOnBackdrop?: boolean;
};

const focusableSelector = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

export function OverlayFrame({
  open,
  onClose,
  children,
  labelledBy,
  label,
  initialFocusRef,
  returnFocusRef,
  className = "",
  contentClassName = "",
  closeOnEscape = true,
  closeOnBackdrop = false,
}: OverlayFrameProps) {
  const contentRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const frame = contentRef.current;
    const focusInitial = () => {
      const target =
        initialFocusRef?.current ||
        frame?.querySelector<HTMLElement>("[data-overlay-autofocus]") ||
        frame?.querySelector<HTMLElement>(focusableSelector);
      (target || frame)?.focus();
    };
    const focusHandle = window.requestAnimationFrame(focusInitial);
    const priorOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      window.cancelAnimationFrame(focusHandle);
      document.body.style.overflow = priorOverflow;
      const returnTarget = returnFocusRef?.current || previousFocusRef.current;
      if (returnTarget && document.contains(returnTarget)) returnTarget.focus();
    };
  }, [initialFocusRef, open, returnFocusRef]);

  if (!open) return null;

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && closeOnEscape) {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== "Tab") return;

    const frame = contentRef.current;
    if (!frame) return;
    const focusable = Array.from(
      frame.querySelectorAll<HTMLElement>(focusableSelector),
    );
    if (focusable.length === 0) {
      event.preventDefault();
      frame.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className={`ts-overlay-frame fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/45 p-0 sm:items-center sm:p-4 ${className}`.trim()}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      aria-label={label}
      onKeyDown={handleKeyDown}
      onMouseDown={event => { if (closeOnBackdrop && event.target === event.currentTarget) onClose(); }}
    >
      <div
        ref={contentRef}
        tabIndex={-1}
        className={`ts-overlay-panel flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl outline-none sm:max-w-lg sm:rounded-2xl ${contentClassName}`.trim()}
      >
        <div className="ts-overlay-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {children}
        </div>
      </div>
    </div>
  );
}
