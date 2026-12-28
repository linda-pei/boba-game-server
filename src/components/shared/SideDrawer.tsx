import { useEffect, type ReactNode } from "react";
import "./side-drawer.css";

interface Props {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * A panel that slides in from the right edge. It has no backdrop, so the page behind it stays
 * visible and usable (e.g. a game board). ✕ or Escape closes it.
 */
export default function SideDrawer({ open, title, onClose, children }: Props) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <aside className="side-drawer" aria-label={title}>
      <header className="side-drawer__header">
        <h2 className="side-drawer__title">{title}</h2>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onClose} aria-label={`Close ${title}`}>
          ✕
        </button>
      </header>
      <div className="side-drawer__body">{children}</div>
    </aside>
  );
}
