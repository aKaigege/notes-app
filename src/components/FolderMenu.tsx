import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Keep folder actions outside the scrolling list so its edges never clip them. */
export function FolderMenu({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const row = anchor.current?.parentElement;
    const popup = menu.current;
    if (!row || !popup) return;
    const place = () => {
      const rect = row.getBoundingClientRect();
      const width = popup.offsetWidth, height = popup.offsetHeight;
      const top = rect.bottom + height <= window.innerHeight - 8 ? rect.bottom : rect.top - height;
      setPosition({ left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)), top: Math.max(8, Math.min(top, window.innerHeight - height - 8)) });
    };
    place();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !popup.contains(event.target) && !row.contains(event.target)) close.current();
    };
    const dismiss = (event: Event) => {
      if (!(event.target instanceof Node) || !popup.contains(event.target)) close.current();
    };
    document.addEventListener("pointerdown", outside);
    // A scroll changes which row is under the menu; dismiss rather than detach it.
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, []);
  useLayoutEffect(() => {
    if (position) menu.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [Boolean(position)]);
  return <><span ref={anchor} />{createPortal(<div ref={menu} className="folder-menu" role="menu"
    style={{ position: "fixed", right: "auto", width: "max-content", maxWidth: "calc(100vw - 16px)", zIndex: 60, left: position?.left ?? 0, top: position?.top ?? 0, visibility: position ? "visible" : "hidden", maxHeight: "calc(100vh - 16px)", overflowY: "auto" }}
    onClick={onClose} onKeyDown={(event) => {
      if (event.key === "Escape") {
        event.preventDefault(); event.stopPropagation();
        anchor.current?.parentElement?.querySelector<HTMLButtonElement>(".row-menu")?.focus(); onClose();
      } else if (event.key === "Tab") onClose();
      else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      }
    }}>{children}</div>, document.body)}</>;
}
