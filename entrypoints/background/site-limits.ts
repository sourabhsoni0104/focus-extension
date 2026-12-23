// Closes a limited website by swapping the tab for blocked.html, and answers that page's questions.
import { inSchedule, pomodoroWorkActive } from '../../lib/effective';
import { hostOf } from '../../lib/format';
import { loadSettings } from '../../lib/settings';
import { blockReason, covers, limitFor, SNOOZE_MS } from '../../lib/site-limits';
import type { SiteStatus } from '../../lib/types';
import { getPomo } from './pomodoro';
import { summary } from './screentime';

const SNOOZE_KEY = 'site_snooze'; // storage.session: host -> time it ends

async function snoozes(): Promise<Record<string, number>> {
  return ((await chrome.storage.session.get(SNOOZE_KEY))[SNOOZE_KEY] as Record<string, number> | undefined) ?? {};
}

export async function siteStatus(host: string): Promise<SiteStatus> {
  const s = await loadSettings();
  const limit = limitFor(s.limits.sites, host);
  const wait = s.limits.friction ? s.limits.frictionSeconds : 0;
  if (!limit) return { limit: null, usedMs: 0, reason: null, wait };
  const day = await summary('today');
  const usedMs = day.domains.filter((d) => covers(limit.host, d.domain)).reduce((a, d) => a + d.ms, 0);
  if (!s.enabled || ((await snoozes())[limit.host] ?? 0) > Date.now()) return { limit, usedMs, reason: null, wait };
  const pomo = await getPomo();
  const reason = blockReason(limit, usedMs, pomodoroWorkActive(pomo) || inSchedule(s.limits));
  const until = reason === 'focus' && pomodoroWorkActive(pomo) ? pomo.endsAt : undefined;
  return { limit, usedMs, reason, until, wait };
}

export async function snoozeSite(host: string): Promise<true> {
  await chrome.storage.session.set({ [SNOOZE_KEY]: { ...(await snoozes()), [host]: Date.now() + SNOOZE_MS } });
  return true;
}

/** Check the tab in front of every window (two windows side by side count as two open sites). */
export async function enforceSiteLimits(): Promise<void> {
  const s = await loadSettings();
  if (!s.enabled || !s.limits.sites.length) return;
  for (const tab of await chrome.tabs.query({ active: true })) {
    const host = hostOf(tab.url);
    if (!host || tab.id === undefined || !limitFor(s.limits.sites, host)) continue;
    if (!(await siteStatus(host)).reason) continue;
    const q = new URLSearchParams({ host, url: tab.url! });
    await chrome.tabs.update(tab.id, { url: chrome.runtime.getURL(`/blocked.html?${q}`) }).catch(() => undefined);
  }
}
