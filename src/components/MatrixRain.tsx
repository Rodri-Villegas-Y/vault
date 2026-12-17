import { useEffect, useRef, useState } from "react";

import { useAppearanceStore } from "../store/appearance";

// "Digital rain" background for the Matrix theme: columns of glyphs falling
// behind the UI. Purely decorative — a fixed canvas under the screens (the
// Matrix theme makes each screen's <main> transparent, see index.css), with no
// pointer events and hidden from assistive technology. It renders only while
// the Matrix theme is active and stays still when the user prefers reduced
// motion.

const GLYPHS =
  "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789ABCDEF:=*+-<>";
const FONT_SIZE = 16;
const FRAME_MS = 50; // ~20 fps: enough for the effect, cheap on the CPU.

function randomGlyph() {
  return GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const STILL_FRAME_STEPS = 40;

/** Tracks the user's reduced-motion preference, following live changes. */
function useReducedMotion() {
  const query = () => (typeof window.matchMedia === "function" ? window.matchMedia(REDUCED_MOTION) : null);
  const [reduced, setReduced] = useState(() => query()?.matches ?? false);
  useEffect(() => {
    const mql = query();
    if (!mql) return;
    const onChange = () => setReduced(mql.matches);
    mql.addEventListener?.("change", onChange);
    return () => mql.removeEventListener?.("change", onChange);
  }, []);
  return reduced;
}

export function MatrixRain() {
  const theme = useAppearanceStore((s) => s.theme);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (theme !== "matrix") return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const color = () => {
      const rgb = getComputedStyle(document.documentElement).getPropertyValue("--c-neon").trim();
      return rgb ? `rgb(${rgb})` : "rgb(0 255 65)";
    };
    let drops: number[] = [];

    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      const columns = Math.ceil(canvas.width / FONT_SIZE);
      const rows = Math.ceil(canvas.height / FONT_SIZE);
      // Start each column at a random height so the rain is already falling.
      drops = Array.from({ length: columns }, () => Math.floor(Math.random() * rows));
    };

    const draw = () => {
      // Translucent fill leaves fading trails behind each falling glyph.
      ctx.fillStyle = "rgb(0 8 2 / 0.12)";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = color();
      ctx.font = `${FONT_SIZE}px monospace`;
      drops.forEach((row, i) => {
        ctx.fillText(randomGlyph(), i * FONT_SIZE, row * FONT_SIZE);
        if (row * FONT_SIZE > canvas.height && Math.random() > 0.975) drops[i] = 0;
        else drops[i] = row + 1;
      });
    };

    if (reducedMotion) {
      // One still frame, no animation. Resizing clears the canvas, so the
      // frame is redrawn after every resize.
      const still = () => {
        resize();
        for (let i = 0; i < STILL_FRAME_STEPS; i++) draw();
      };
      still();
      window.addEventListener("resize", still);
      return () => window.removeEventListener("resize", still);
    }

    resize();
    window.addEventListener("resize", resize);

    let frame = 0;
    let last = 0;
    const loop = (now: number) => {
      if (now - last >= FRAME_MS) {
        last = now;
        draw();
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
    };
  }, [theme, reducedMotion]);

  if (theme !== "matrix") return null;
  return (
    <canvas
      ref={canvasRef}
      data-testid="matrix-rain"
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 opacity-40"
    />
  );
}
