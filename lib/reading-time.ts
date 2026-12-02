/**
 * Reading time: how long the reader spent with a book today and this week,
 * against an hour and a half a day. Seconds are kept per reading day.
 */

export type ReadingLog = Record<string, number>;

export const DAY_GOAL = 90 * 60;
export const WEEK_GOAL = 7 * DAY_GOAL;
/** On the page with no key, click, scroll or touch for this long: the reader has looked away. */
const IDLE = 3 * 60_000;
/** A tick after a long gap (the computer slept) adds no more than this. */
const MAX_TICK = 60_000;
/** A reading day begins at 4 in the morning, so a late night counts for the evening before. */
const DAY_START = 4;

const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dayOf = (t: number) => {
  const d = new Date(t);
  d.setHours(d.getHours() - DAY_START);
  return d;
};

export function readingDay(t: number): string {
  return key(dayOf(t));
}

/** The seven reading days, Monday to Sunday, of the week holding `t`. */
export function readingWeek(t: number): string[] {
  const d = dayOf(t);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => {
    const day = new Date(d);
    day.setDate(d.getDate() + i);
    return key(day);
  });
}

/** What one tick adds: the voice is reading, or the reader is on the page and was active a moment ago. */
export function countedSeconds(s: { elapsed: number; sinceActive: number; playing: boolean; visible: boolean }): number {
  if (!s.playing && !(s.visible && s.sinceActive <= IDLE)) return 0;
  return Math.round(Math.min(s.elapsed, MAX_TICK) / 1000);
}

export function addReading(log: ReadingLog, t: number, seconds: number): ReadingLog {
  const day = readingDay(t);
  return { ...log, [day]: (log[day] ?? 0) + seconds };
}

export function weekTotal(log: ReadingLog, t: number): number {
  return readingWeek(t).reduce((sum, day) => sum + (log[day] ?? 0), 0);
}

export function spentLabel(seconds: number): string {
  const min = Math.floor(seconds / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
