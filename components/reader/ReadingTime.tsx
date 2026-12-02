"use client";
import { useEffect } from "react";
import { create } from "zustand";
import { Check } from "lucide-react";
import { useListen } from "@/lib/listening";
import { addReading, countedSeconds, DAY_GOAL, readingDay, spentLabel, WEEK_GOAL, weekTotal, type ReadingLog } from "@/lib/reading-time";

/** Kept in this browser, beside the reading state. */
const KEY = "gloss:reading-time";
const TICK = 10_000;
const EVENTS = ["keydown", "pointerdown", "pointermove", "wheel", "touchstart"] as const;

const useReadingLog = create<{ log: ReadingLog }>(() => ({ log: {} }));

function stored(): ReadingLog {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}");
  } catch {
    return {};
  }
}

/** Counts the time spent with the open book: while the voice reads, or while the reader is on the page and active. */
export function useReadingTimer() {
  useEffect(() => {
    useReadingLog.setState({ log: stored() });
    let last = Date.now(), active = Date.now();
    const touch = () => { active = Date.now(); };
    const tick = () => {
      const now = Date.now();
      const seconds = countedSeconds({
        elapsed: now - last,
        sinceActive: now - active,
        playing: useListen.getState().status === "playing",
        visible: document.visibilityState === "visible",
      });
      last = now;
      // From what is stored, so time another tab added is kept.
      let log = stored();
      if (seconds) {
        log = addReading(log, now, seconds);
        try { localStorage.setItem(KEY, JSON.stringify(log)); } catch {}
      }
      useReadingLog.setState({ log });
    };
    for (const e of EVENTS) window.addEventListener(e, touch, { passive: true });
    const id = setInterval(tick, TICK);
    return () => {
      tick();
      clearInterval(id);
      for (const e of EVENTS) window.removeEventListener(e, touch);
    };
  }, []);
}

function useToday() {
  const log = useReadingLog((s) => s.log);
  const now = Date.now();
  return { today: log[readingDay(now)] ?? 0, week: weekTotal(log, now) };
}

/** Under the page, beside pages left: minutes read today, against the day's hour and a half. */
export function TodayTime() {
  const { today } = useToday();
  if (today >= DAY_GOAL) return <span className="book-reading-time is-done"><Check size={12} aria-hidden />{spentLabel(today)} today</span>;
  return <span className="book-reading-time">{Math.floor(today / 60)} of {DAY_GOAL / 60} min</span>;
}

export function ReadingTimePanel() {
  const { today, week } = useToday();
  return <>
    <p>Today {spentLabel(today)} of {spentLabel(DAY_GOAL)}</p>
    <p>This week {spentLabel(week)} of {spentLabel(WEEK_GOAL)}</p>
  </>;
}
