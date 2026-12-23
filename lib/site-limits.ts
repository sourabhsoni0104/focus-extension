// Limits for any website. Pure module (unit tested); the background worker does the counting and blocking.

export interface SiteLimit {
  host: string; // "reddit.com" also covers "old.reddit.com"
  /** Minutes allowed per day. 0 = never open. FOCUS_ONLY = open, except in focus time. */
  minutes: number;
}

export const FOCUS_ONLY = -1;
export const SNOOZE_MS = 5 * 60 * 1000;

/** "https://www.Reddit.com/r/all" -> "reddit.com". Returns null when it isn't a website address. */
export function cleanHost(input: string): string | null {
  const text = input.trim().toLowerCase();
  if (!text || /\s/.test(text)) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(text) ? text : `https://${text}`);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const host = u.hostname.replace(/^www\./, '').replace(/\.$/, '');
    return host === 'localhost' || /^[^.]+(\.[^.]+)+$/.test(host) ? host : null;
  } catch {
    return null;
  }
}

export const covers = (limitHost: string, host: string) => host === limitHost || host.endsWith(`.${limitHost}`);

/** The limit for a site; the most specific one wins ("mail.google.com" over "google.com"). */
export function limitFor(sites: SiteLimit[], host: string): SiteLimit | undefined {
  return sites.filter((s) => covers(s.host, host)).sort((a, b) => b.host.length - a.host.length)[0];
}

export type BlockReason = 'focus' | 'always' | 'daily';

export function blockReason(limit: SiteLimit, usedMs: number, focusTime: boolean): BlockReason | null {
  if (limit.minutes === 0) return 'always';
  if (focusTime) return 'focus';
  if (limit.minutes > 0 && usedMs >= limit.minutes * 60000) return 'daily';
  return null;
}

/** How much a rule allows, for comparing two versions of it. */
const allowance = (m: number) => (m === FOCUS_ONLY ? Infinity : m);

/** True when a limit was removed or raised. */
export function loosensSites(before: SiteLimit[], after: SiteLimit[]): boolean {
  return before.some((b) => {
    const a = after.find((x) => x.host === b.host);
    return !a || allowance(a.minutes) > allowance(b.minutes);
  });
}

export function describeLimit(m: number): string {
  if (m === FOCUS_ONLY) return 'Only closed in focus time';
  if (m === 0) return 'Always closed';
  if (m < 60) return `${m} min a day`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min a day` : `${m / 60} h a day`;
}

export const LIMIT_CHOICES = [FOCUS_ONLY, 0, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180];
