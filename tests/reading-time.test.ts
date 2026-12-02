import assert from "node:assert/strict";
import { test } from "node:test";
import { addReading, countedSeconds, readingDay, readingWeek, spentLabel, weekTotal, DAY_GOAL, WEEK_GOAL } from "../lib/reading-time";

// Local clock times, so the tests hold in any time zone.
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();

test("a reading day runs from 4 in the morning, so a late night counts for the evening before", () => {
  assert.equal(readingDay(at(2, 23, 30)), "2026-12-02");
  assert.equal(readingDay(at(3, 3, 59)), "2026-12-02");
  assert.equal(readingDay(at(3, 4, 0)), "2026-12-03");
});

test("a week runs Monday to Sunday", () => {
  // 2 December 2026 is a Wednesday.
  assert.deepEqual(readingWeek(at(2, 12)), ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
  // Sunday night after midnight still belongs to that week.
  assert.equal(readingWeek(at(7, 2))[0], "2026-11-30");
  assert.equal(readingWeek(at(7, 4))[0], "2026-12-07");
});

test("the goal is an hour and a half a day, ten and a half hours a week", () => {
  assert.equal(DAY_GOAL, 90 * 60);
  assert.equal(WEEK_GOAL, 7 * 90 * 60);
});

test("time counts while the voice reads, even with the page in the background", () => {
  assert.equal(countedSeconds({ elapsed: 10_000, sinceActive: 20 * 60_000, playing: true, visible: false }), 10);
});

test("time counts while the reader is on the page and was active in the last three minutes", () => {
  assert.equal(countedSeconds({ elapsed: 10_000, sinceActive: 2 * 60_000, playing: false, visible: true }), 10);
  assert.equal(countedSeconds({ elapsed: 10_000, sinceActive: 3 * 60_000 + 1, playing: false, visible: true }), 0);
  assert.equal(countedSeconds({ elapsed: 10_000, sinceActive: 1_000, playing: false, visible: false }), 0);
});

test("a long gap between ticks (the computer slept) adds at most a minute", () => {
  assert.equal(countedSeconds({ elapsed: 40 * 60_000, sinceActive: 0, playing: true, visible: true }), 60);
});

test("seconds add up per day, and the week sums its own days only", () => {
  let log = addReading({}, at(2, 23), 600);
  log = addReading(log, at(3, 2), 300);
  log = addReading(log, at(4, 10), 900);
  log = addReading(log, at(7, 10), 1200);
  assert.deepEqual(log, { "2026-12-02": 900, "2026-12-04": 900, "2026-12-07": 1200 });
  assert.equal(weekTotal(log, at(5, 12)), 1800);
});

test("time reads in minutes, then hours and minutes", () => {
  assert.equal(spentLabel(0), "0 min");
  assert.equal(spentLabel(34 * 60 + 59), "34 min");
  assert.equal(spentLabel(90 * 60), "1 h 30 min");
  assert.equal(spentLabel(630 * 60), "10 h 30 min");
  assert.equal(spentLabel(120 * 60), "2 h");
});
