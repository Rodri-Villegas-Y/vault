import { useCallback, useEffect, useRef, useState } from "react";

import { strings } from "../strings";

// Themed in-app "find in page" (Ctrl+F / Cmd+F). It replaces WebView2's native
// find bar, which cannot be styled: the shortcut's default is prevented so the
// webview never opens its own bar. Matches are case-insensitive over the
// page's visible text nodes (the bar's own text is skipped) and are painted
// with the CSS Custom Highlight API (`::highlight(find-match)` /
// `::highlight(find-current)` in index.css), so the page DOM is never mutated.
// Masked secrets render as asterisks, so they are not searchable either.

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA"]);

interface HighlightRegistry {
  set(name: string, highlight: unknown): void;
  delete(name: string): void;
}
type HighlightCtor = new (...ranges: Range[]) => unknown;

function highlightApi(): { registry: HighlightRegistry; Highlight: HighlightCtor } | null {
  const registry = (globalThis as { CSS?: { highlights?: HighlightRegistry } }).CSS?.highlights;
  const Highlight = (globalThis as { Highlight?: HighlightCtor }).Highlight;
  return registry && Highlight ? { registry, Highlight } : null;
}

function clearHighlights() {
  const api = highlightApi();
  api?.registry.delete("find-match");
  api?.registry.delete("find-current");
}

function findRanges(query: string, exclude: Element | null): Range[] {
  const needle = query.toLocaleLowerCase();
  if (!needle) return [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || SKIP_TAGS.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
      if (exclude?.contains(parent)) return NodeFilter.FILTER_REJECT;
      if (parent.closest("[aria-hidden='true'], [hidden]")) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const ranges: Range[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const haystack = (node.nodeValue ?? "").toLocaleLowerCase();
    for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + needle.length)) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + needle.length);
      ranges.push(range);
    }
  }
  return ranges;
}

export function FindBar() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [ranges, setRanges] = useState<Range[]>([]);
  const [current, setCurrent] = useState(0);
  const barRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    clearHighlights();
  }, []);

  // Ctrl+F / Cmd+F opens (or refocuses) the bar and suppresses the native one.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setOpen(true);
        requestAnimationFrame(() => inputRef.current?.select());
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // Recompute matches when the query changes and while the page content
  // changes underneath (navigation, revealing a secret, …).
  useEffect(() => {
    if (!open) return;
    const recompute = () => {
      const next = findRanges(query, barRef.current);
      setRanges(next);
      setCurrent((i) => (i < next.length ? i : 0));
    };
    recompute();
    const observer = new MutationObserver((mutations) => {
      if (mutations.some((m) => !barRef.current?.contains(m.target))) recompute();
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    return () => observer.disconnect();
  }, [open, query]);

  // Paint the matches and bring the current one into view.
  useEffect(() => {
    if (!open) return;
    const api = highlightApi();
    if (api) {
      api.registry.set("find-match", new api.Highlight(...ranges));
      api.registry.set("find-current", new api.Highlight(...(ranges[current] ? [ranges[current]] : [])));
    }
    ranges[current]?.startContainer.parentElement?.scrollIntoView?.({ block: "center" });
  }, [open, ranges, current]);

  useEffect(() => clearHighlights, []);

  const step = (delta: number) => {
    if (ranges.length === 0) return;
    setCurrent((i) => (i + delta + ranges.length) % ranges.length);
  };

  if (!open) return null;

  const total = ranges.length;
  const counter = total === 0 ? "0/0" : `${current + 1}/${total}`;
  const buttonClass =
    "flex h-7 w-7 items-center justify-center text-cyber-neon/70 transition-colors hover:bg-cyber-neon/15 hover:text-cyber-neon disabled:opacity-30";

  return (
    <div
      ref={barRef}
      role="search"
      className="panel fixed right-4 z-50 flex items-center gap-1 px-2 py-1 font-mono text-sm"
      style={{ top: "calc(var(--titlebar-h) + 0.5rem)" }}
    >
      <input
        ref={inputRef}
        aria-label={strings.find.label}
        placeholder={strings.find.placeholder}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape") {
            // Close only the bar, not whatever screen sits underneath.
            e.preventDefault();
            e.stopPropagation();
            close();
          }
        }}
        className="w-56 bg-transparent px-1 py-1 text-cyber-neon placeholder:text-cyber-neon/40 focus:outline-none"
      />
      <span aria-live="polite" className={`min-w-[3rem] text-right text-xs ${total === 0 && query ? "text-cyber-magenta" : "text-cyber-neon/60"}`}>
        {counter}
      </span>
      <button type="button" aria-label={strings.find.previous} className={buttonClass} disabled={total === 0} onClick={() => step(-1)}>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2 8l4-4 4 4" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      </button>
      <button type="button" aria-label={strings.find.next} className={buttonClass} disabled={total === 0} onClick={() => step(1)}>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      </button>
      <button type="button" aria-label={strings.find.close} className={buttonClass} onClick={close}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0 0l10 10M10 0L0 10" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      </button>
    </div>
  );
}
