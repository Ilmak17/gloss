"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { pauseListening } from "@/lib/listening";
import { useStore } from "@/lib/store";
import { placeThought, type ThoughtPlacement } from "@/lib/thought-placement";

/** Closing: the thought fades while the pencil line folds into the margin dot. */
const LEAVE_MS = 240;

/**
 * A thought open in the margin: it stays beside its passage as the page moves
 * and the thought grows, and closes on Escape or once its page is turned away.
 */
export function useMarginThought({ id, at, side, maxWidth }: {
  id: string;
  /** The block a whole-text thought belongs to, when no passage is marked. */
  at?: string;
  side?: "left" | "right";
  maxWidth?: number;
}) {
  const setUI = useStore(s => s.setUI);
  const card = useRef<HTMLElement>(null);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [place, setPlace] = useState<ThoughtPlacement | null>(null);
  const [leaving, setLeaving] = useState(false);

  const close = useCallback(() => {
    if (leaveTimer.current) return;
    setLeaving(true);
    const quick = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    leaveTimer.current = setTimeout(() => {
      if (useStore.getState().activeGloss === id) setUI({ activeGloss: null });
    }, quick ? 0 : LEAVE_MS);
  }, [id, setUI]);
  useEffect(() => () => clearTimeout(leaveTimer.current), []);
  // Escape closes it from anywhere on the page, unless something on top of it takes the key first.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector(".lens, [role=dialog], [role=menu], dialog[open]")) return;
      close();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [close]);

  // Opening: listening pauses; focus returns to where it was once the thought closes.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    pauseListening(true);
    return () => {
      if (before?.isConnected && (!document.activeElement || document.activeElement === document.body)) before.focus({ preventScroll: true });
    };
  }, [id]);

  // Follow the passage: on scroll, resize, page turns and as the thought grows.
  useLayoutEffect(() => {
    let frame = 0;
    let hadRule = false;
    const measure = () => {
      frame = 0;
      const marks = [...document.querySelectorAll<HTMLElement>(`.prose-read .m-gloss[data-g~="${CSS.escape(id)}"]`)];
      const block = !marks.length && at ? document.querySelector<HTMLElement>(`.prose-read [data-block="${CSS.escape(at)}"] .blk-text`) : null;
      const lines = [...marks, ...(block ? [block] : [])].flatMap(el => [...el.getClientRects()]);
      const stage = document.querySelector<HTMLElement>(".book-stage");
      const text = stage ?? document.querySelector<HTMLElement>(".prose-read");
      if (!text) return;
      const topbar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--topbar-h")) || 0;
      const column = text.getBoundingClientRect();
      const next = placeThought({
        lines, column, side, maxWidth,
        view: { width: document.documentElement.clientWidth, height: window.innerHeight },
        minTop: stage ? column.top : topbar + 16,
        // All of it, though the window may be cutting it short.
        height: card.current?.scrollHeight,
      });
      // A book page turned away from the passage takes its thought with it.
      if (stage && hadRule && !next.rule) { close(); return; }
      hadRule ||= !!next.rule;
      setPlace(prev => JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
    };
    const soon = () => { frame ||= requestAnimationFrame(measure); };
    measure();
    window.addEventListener("resize", soon);
    window.addEventListener("scroll", soon, true);
    const observer = new ResizeObserver(soon);
    const growth = new MutationObserver(soon);
    if (card.current) {
      observer.observe(card.current);
      growth.observe(card.current, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["style"] });
    }
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", soon);
      window.removeEventListener("scroll", soon, true);
      observer.disconnect();
      growth.disconnect();
    };
  }, [id, at, side, maxWidth, close]);

  return { card, place, leaving, close };
}
