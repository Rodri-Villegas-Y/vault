import { useEffect, useState } from "react";
import { ArrowUp } from "lucide-react";

import { IconButton } from "./IconButton";
import { strings } from "../strings";

export interface ScrollToTopButtonProps {
  /** Threshold (px) above which the button becomes visible. Default 200. */
  threshold?: number;
}

/**
 * ScrollToTopButton — note-only fixed-position button that scrolls to top.
 *
 * AD-08: z-40 (below idle banner z-50), bottom-4 right-4.
 * AD-02: Renders via IconButton with always-Spanish aria-label.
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
    <IconButton
      icon={<ArrowUp className="h-4 w-4" />}
      aria-label={strings.notes.scrollToTop}
      title={strings.notes.scrollToTop}
      variant="ghost"
      size="md"
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      className="fixed bottom-4 right-4 z-40"
    />
  );
}

export default ScrollToTopButton;
