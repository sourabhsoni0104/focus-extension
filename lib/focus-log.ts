// History of finished focus sessions. Pure module (unit tested).
export interface FocusEntry {
  t: number; // when it finished
  min: number;
  task?: string;
}

const KEEP_DAYS = 400;

export function dayKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Local midnight `n` days before the day of `t` (safe across clock changes). */
export function daysBefore(t: number, n: number): number {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - n).getTime();
}

export function addEntry(log: FocusEntry[], e: FocusEntry): FocusEntry[] {
  const oldest = daysBefore(e.t, KEEP_DAYS);
  return [...log.filter((x) => x.t >= oldest), e];
}

export function minutesByDay(log: FocusEntry[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of log) out.set(dayKey(e.t), (out.get(dayKey(e.t)) ?? 0) + e.min);
  return out;
}

export interface FocusStats {
  todaySessions: number;
  todayMinutes: number;
  weekMinutes: number; // last 7 days, today included
  streak: number; // days in a row with a session; today may still be empty
}

export function focusStats(log: FocusEntry[], now: number): FocusStats {
  const days = minutesByDay(log);
  const today = log.filter((e) => dayKey(e.t) === dayKey(now));
  let weekMinutes = 0;
  for (let i = 0; i < 7; i++) weekMinutes += days.get(dayKey(daysBefore(now, i))) ?? 0;
  let streak = 0;
  for (let i = days.has(dayKey(now)) ? 0 : 1; days.has(dayKey(daysBefore(now, i))); i++) streak++;
  return { todaySessions: today.length, todayMinutes: today.reduce((a, e) => a + e.min, 0), weekMinutes, streak };
}
