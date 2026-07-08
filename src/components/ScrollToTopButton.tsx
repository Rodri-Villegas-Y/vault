import { useEffect, useState } from "react";

import { strings } from "../strings";

export interface ScrollToTopButtonProps {
  /** Threshold (px) above which the button becomes visible. Default 200. */
  threshold?: number;
}

/**
 * ScrollToTopButton — note-only fixed-position button that scrolls to top.
 *
 * AD-08: z-40 (below idle banner z-50), bottom-4 right-4.
 * Renders only when window.scrollY > threshold (default 200).
 */
export function ScrollToTopButton({ threshold = 200 }: ScrollToTopButtonProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    function onScroll() {
      setVisible(window.scrollY > threshold);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll(); // initial sync
    return () => window.removeEventListener("scroll", onScroll);
  }, [threshold]);

  if (!visible) return null;

  return (
    <button
      type="button"
      aria-label={strings.notes.scrollToTop}
      title={strings.notes.scrollToTop}
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      className="fixed bottom-4 right-4 z-40 border border-cyber-neon/40 bg-cyber-panel/70 px-3 py-2 text-xs uppercase tracking-widest text-cyber-neon hover:shadow-neon"
    >
      ↑
    </button>
  );
}

export default ScrollToTopButton;