import '../../lib/ui/ui.css';
import './style.css';
import { deepMerge, PRESETS, type ChannelRef, type HomeMode, type Settings } from '../../lib/defaults';
import { h, replaceChildren } from '../../lib/dom';
import { focusReason } from '../../lib/effective';
import { focusStats } from '../../lib/focus-log';
import { clock, duration, hostOf } from '../../lib/format';
import { inChannelList } from '../../lib/match';
import { send, type TabMessage } from '../../lib/messages';
import { loadSettings, saveSettings, updatePath, watchSettings } from '../../lib/settings';
import type { PomoState, TabStatus } from '../../lib/types';
import { confirmWithCountdown, guard, limitSelect, siteList, timeChart, toggle } from '../../lib/ui/components';

type Tab = 'youtube' | 'pomodoro' | 'time';
let settings: Settings;
let tab: Tab = 'youtube';
let activeTab: chrome.tabs.Tab | undefined;
let pomoTimer: ReturnType<typeof setInterval> | undefined;

const app = document.getElementById('app')!;
const main = h('main');

async function setPath(path: string, value: unknown): Promise<boolean> {
  if (!(await guard(settings, path, value))) return false;
  settings = await updatePath(path, value);
  return true;
}

function row(label: string, control: Node, hint?: string) {
  return h('div', { class: 'row' }, h('div', { class: 'label' }, h('span', null, label), hint ? h('small', null, hint) : null), control);
}

function switchFor(path: string, label: string, hint?: string) {
  const get = () => path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], settings) as boolean;
  return row(label, toggle(get(), async (v, input) => {
    if (!(await setPath(path, v))) input.checked = !v;
  }, label), hint);
}

async function tabMessage<T>(msg: TabMessage): Promise<T | null> {
  if (!activeTab?.id) return null;
  try {
    return (await chrome.tabs.sendMessage(activeTab.id, msg)) as T;
  } catch {
    return null;
  }
}

// ---------------- YouTube tab ----------------

async function channelAction(ch: ChannelRef, list: 'allow' | 'block') {
  let ref = ch;
  if (!ref.id) ref = await send('channel:resolve', { input: ch.handle ?? ch.name }).catch(() => ch);
  const other = list === 'allow' ? 'block' : 'allow';
  const s = structuredClone(settings);
  s[other].channels = s[other].channels.filter((c) => !(c.id && c.id === ref.id) && c.name !== ref.name);
  if (!inChannelList(s[list].channels, ref)) s[list].channels.push(ref);
  await saveSettings(s);
  settings = s;
  void render();
}

function nowPlaying(status: TabStatus): HTMLElement | null {
  const v = status.video;
  const ch = status.channel;
  if (!v && !ch) return null;
  const box = h('div', { class: 'now' });
  if (v) {
    box.append(h('div', { class: 'title', title: v.title ?? '' }, v.title ?? 'Current video'), h('div', { class: 'channel' }, v.author ?? ''));
    const speedOut = h('output', null, `${v.speed}x`);
    const speed = h('input', { type: 'range', min: 0.25, max: 4, step: 0.05, value: String(v.speed), 'aria-label': 'Speed' });
    speed.addEventListener('input', () => {
      speedOut.textContent = `${speed.value}x`;
      void tabMessage({ type: 'tab:speed', value: Number(speed.value) });
    });
    const boostOut = h('output', null, `${Math.round(v.boost * 100)}%`);
    const boost = h('input', { type: 'range', min: 1, max: 6, step: 0.25, value: String(v.boost), 'aria-label': 'Volume boost' });
    boost.addEventListener('input', () => {
      boostOut.textContent = `${Math.round(Number(boost.value) * 100)}%`;
      void tabMessage({ type: 'tab:boost', value: Number(boost.value) });
    });
    box.append(
      h('div', { class: 'slider-row' }, h('span', null, 'Speed'), speed, speedOut),
      h('div', { class: 'slider-row' }, h('span', null, 'Boost'), boost, boostOut),
    );
    if (v.channelId) {
      const id = v.channelId;
      const saved = settings.player.channelSpeeds[id];
      box.append(
        h('div', { class: 'btn-row' },
          h('button', {
            class: 'btn small',
            onclick: async () => {
              const s = structuredClone(settings);
              s.player.channelSpeeds[id] = Number(speed.value);
              s.player.channelSpeedNames[id] = v.author ?? id;
              await saveSettings(s);
              settings = s;
              void render();
            },
          }, saved ? `Channel speed: ${saved}x · update` : 'Use this speed for this channel'),
          saved
            ? h('button', {
                class: 'btn small ghost',
                onclick: async () => {
                  const s = structuredClone(settings);
                  delete s.player.channelSpeeds[id];
                  delete s.player.channelSpeedNames[id];
                  await saveSettings(s);
                  settings = s;
                  void render();
                },
              }, 'Clear')
            : null,
        ),
      );
    }
  } else if (ch) {
    box.append(h('div', { class: 'title' }, ch.name || ch.handle || 'This channel'));
  }
  if (ch && (ch.id || ch.handle || ch.name)) {
    const allowed = inChannelList(settings.allow.channels, ch);
    const blocked = inChannelList(settings.block.channels, ch);
    box.append(
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn small', disabled: allowed, onclick: () => void channelAction(ch, 'allow') }, allowed ? '✓ Allowed on home' : 'Allow channel on home'),
        h('button', { class: 'btn small danger', disabled: blocked, onclick: () => void channelAction(ch, 'block') }, blocked ? 'Blocked' : 'Block channel'),
      ),
    );
  }
  return box;
}

async function renderYoutube(sec: HTMLElement) {
  const isYt = hostOf(activeTab?.url) === 'youtube.com';
  const status = isYt ? await tabMessage<TabStatus>({ type: 'tab:status' }) : null;
  const pomo = await send('pomo:get', {}).catch(() => undefined);
  const r = focusReason(settings, pomo);

  const presets = h('div', { class: 'presets' },
    Object.entries(PRESETS).map(([key, p]) =>
      h('button', {
        class: 'btn',
        title: p.description,
        onclick: async () => {
          const next = deepMerge(settings, p.patch);
          const loosens = key === 'relaxed' || (settings.focus.homeMode !== 'normal' && next.focus.homeMode === 'normal');
          if (loosens && settings.limits.friction && !(await confirmWithCountdown('Switch to Relaxed?', 'This shows recommendations again.', settings.limits.frictionSeconds))) return;
          await saveSettings(next);
          settings = next;
          void render();
        },
      }, p.label),
    ),
  );

  const homeSelect = h('select', { 'aria-label': 'Homepage' },
    ([['allowlist', 'Allowlist only'], ['custom', 'My channels feed'], ['hidden', 'Hidden'], ['normal', 'Normal']] as [HomeMode, string][]).map(([v, l]) =>
      h('option', { value: v, selected: settings.focus.homeMode === v }, l),
    ),
  );
  homeSelect.addEventListener('change', async () => {
    if (!(await setPath('focus.homeMode', homeSelect.value))) homeSelect.value = settings.focus.homeMode;
  });

  replaceChildren(
    sec,
    r.pomodoro || r.schedule ? h('p', { class: 'reason' }, r.pomodoro ? 'Deep Focus is on until this session ends.' : 'Deep Focus is on for your scheduled hours.') : null,
    status ? nowPlaying(status) : null,
    h('h2', null, 'How strict'),
    presets,
    h('h2', null, 'On YouTube'),
    row('Homepage', homeSelect),
    switchFor('focus.hideShorts', 'Hide Shorts'),
    switchFor('focus.hideSidebarRecs', 'Hide recommendations', 'Sidebar next to videos'),
    switchFor('focus.hideEndScreen', 'Hide end screen'),
    switchFor('focus.hideComments', 'Hide comments'),
    switchFor('ads.enabled', 'Block ads'),
    switchFor('community.sponsorblock', 'Skip sponsors', 'SponsorBlock'),
  );
}

// ---------------- timer (always on top) ----------------

const PHASE_LABEL: Record<PomoState['phase'], string> = { work: 'Focus', short: 'Short break', long: 'Long break' };

function hero(master: HTMLElement): HTMLElement {
  const fill = h('div', { class: 'fill' });
  const time = h('div', { class: 'time', role: 'timer' });
  const phase = h('div', { class: 'phase' });
  const controls = h('div', { class: 'controls' });
  const task = h('input', { class: 'task', type: 'text', maxlength: 80, placeholder: 'What are you working on?', 'aria-label': 'What are you working on?' });
  void chrome.storage.local.get('pomo_task').then((r) => (task.value = (r.pomo_task as string | undefined) ?? ''));
  task.addEventListener('input', () => void chrome.storage.local.set({ pomo_task: task.value }));
  const el = h('header', { class: 'hero' }, fill, h('div', { class: 'top' }, h('strong', null, 'FOCUS'), master), h('div', { class: 'timer' }, time, phase), task, controls);

  const act = (action: 'start' | 'pause' | 'reset' | 'skip') => async () => draw(await send('pomo:action', { action }));
  let drawn = '';
  function draw(p: PomoState) {
    const left = p.status === 'running' ? p.endsAt - Date.now() : p.remaining;
    const text = clock(left);
    if (time.getAttribute('aria-label') !== text) {
      time.setAttribute('aria-label', text);
      replaceChildren(time, [...text].map((c) => h('span', { class: c === ':' ? 'sep' : '', 'aria-hidden': 'true' }, c)));
    }
    const total = settings.pomodoro[p.phase] * 60000;
    fill.style.transform = `scaleX(${Math.min(1, Math.max(0, left / total))})`;
    // Rebuild the buttons only when they change, so a click is never lost.
    const every = Math.max(1, settings.pomodoro.longEvery);
    const nth = (p.completed % every) + 1;
    const sig = `${p.phase} ${p.status} ${nth} ${every}`;
    if (sig === drawn) return;
    drawn = sig;
    el.classList.toggle('break', p.phase !== 'work');
    replaceChildren(phase, PHASE_LABEL[p.phase], p.phase === 'work' ? [h('br'), `${nth} of ${every}`] : null);
    const main = p.status === 'running' ? 'Pause' : p.status === 'paused' ? 'Resume' : 'Start';
    replaceChildren(
      controls,
      h('button', { class: 'btn primary', onclick: act(p.status === 'running' ? 'pause' : 'start') }, main),
      h('button', { class: 'btn', onclick: act('skip') }, p.phase === 'work' ? 'Skip to break' : 'Skip break'),
      p.status === 'idle' && p.phase === 'work' && !p.completed ? null : h('button', { class: 'btn', onclick: act('reset') }, 'Reset'),
    );
  }
  const tick = async () => draw(await send('pomo:get', {}));
  void tick();
  clearInterval(pomoTimer);
  pomoTimer = setInterval(tick, 1000);
  return el;
}

// ---------------- Timer tab ----------------

function minutesField(path: 'work' | 'short' | 'long', label: string, max: number) {
  const input = h('input', { type: 'number', min: 1, max, value: String(settings.pomodoro[path]), 'aria-label': `${label} minutes` });
  input.addEventListener('change', () => {
    const n = Math.round(Number(input.value));
    if (!Number.isFinite(n) || n < 1 || n > max) {
      input.value = String(settings.pomodoro[path]);
      return;
    }
    void setPath(`pomodoro.${path}`, n);
  });
  return h('label', null, h('span', null, label), h('span', { class: 'num' }, input, 'min'));
}

// ---------------- Screen off (full-screen flip clock) ----------------

// A popup-type window has no tabs or address bar; the clock page switches it to full screen itself.
async function openScreenOff(hash: string) {
  await chrome.windows.create({ url: chrome.runtime.getURL(`/clock.html#${hash}`), type: 'popup', focused: true });
  window.close();
}

async function renderTimer(sec: HTMLElement) {
  const stats = focusStats(await send('pomo:log', {}), Date.now());
  const today = stats.todaySessions
    ? [h('strong', null, duration(stats.todayMinutes * 60000)), ` of focus in ${stats.todaySessions} ${stats.todaySessions === 1 ? 'session' : 'sessions'}`]
    : 'No focus sessions finished yet today.';
  replaceChildren(
    sec,
    h('h2', null, 'Today'),
    h('p', { class: 'today' }, today, stats.streak > 1 ? `, ${stats.streak} days in a row` : ''),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn small', onclick: () => void send('ui:openOptions', { hash: 'pomodoro' }) }, 'Focus history')),
    h('h2', null, 'Length'),
    h('div', { class: 'durations' },
      minutesField('work', 'Focus', 180),
      minutesField('short', 'Short break', 60),
      minutesField('long', 'Long break', 120),
    ),
    h('p', { class: 'note' }, 'A session that is already running keeps its length.'),
    h('h2', null, 'Fill the screen with a clock'),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn', onclick: () => void openScreenOff('clock') }, 'Time of day'),
      h('button', {
        class: 'btn',
        onclick: async () => {
          // This also starts the session if it is not running yet.
          const p = await send('pomo:get', {});
          if (p.status === 'idle') await send('pomo:action', { action: 'start' });
          await openScreenOff('pomodoro');
        },
      }, 'Focus timer'),
      h('button', { class: 'btn', onclick: () => void openScreenOff('timer') }, 'Countdown'),
    ),
    h('p', { class: 'note' }, 'Press Esc to close it.'),
  );
}

// ---------------- Screen time tab ----------------

async function siteHere(domain: string, ms: number): Promise<HTMLElement> {
  const { limit } = await send('site:status', { host: domain });
  const host = limit?.host ?? domain;
  const select = limitSelect(limit?.minutes ?? null, `Limit for ${host}`, async (minutes) => {
    const ok = await setPath('limits.sites', [...settings.limits.sites.filter((s) => s.host !== host), { host, minutes }]);
    if (ok) void render();
    return ok;
  });
  return h('div', { class: 'here' }, h('div', { class: 'row' }, h('div', { class: 'label' }, h('strong', null, host), h('small', null, `${duration(ms)} in 24 hours`)), select));
}

async function renderTime(sec: HTMLElement) {
  const sum = await send('st:summary', { range: '24h' });
  const domain = hostOf(activeTab?.url);
  const here = domain ? await siteHere(domain, sum.domains.find((d) => d.domain === domain)?.ms ?? 0) : null;
  replaceChildren(
    sec,
    here,
    h('div', { class: 'st-total' }, duration(sum.total)),
    h('div', { class: 'muted' }, 'online in the last 24 hours'),
    h('div', { class: 'spaced' }, timeChart(sum, 80)),
    h('h2', null, 'Where it went'),
    siteList(sum, 6),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn small', onclick: () => void send('ui:openOptions', { hash: 'screentime' }) }, 'Full report'),
      h('button', { class: 'btn small', onclick: () => void send('ui:openOptions', { hash: 'limits' }) }, 'All limits'),
    ),
  );
}

// ---------------- shell ----------------

async function render() {
  const sec = h('section');
  const nav = h('nav', { role: 'tablist' },
    ([['youtube', 'YouTube'], ['time', 'Screen time'], ['pomodoro', 'Timer']] as [Tab, string][]).map(([t, label]) =>
      h('button', {
        role: 'tab',
        'aria-selected': String(tab === t),
        onclick: () => {
          tab = t;
          try {
            localStorage.setItem('popup_tab', t);
          } catch {
            /* ignore */
          }
          void render();
        },
      }, label),
    ),
  );
  const master = toggle(settings.enabled, async (v, input) => {
    if (!(await setPath('enabled', v))) input.checked = !v;
    else void render();
  }, 'FOCUS enabled');
  replaceChildren(
    app,
    hero(master),
    nav,
    main,
    h('footer', null,
      h('span', { class: 'muted' }, settings.enabled ? 'FOCUS is on' : 'FOCUS is off: nothing is hidden or closed'),
      h('button', { class: 'btn plain small', onclick: () => chrome.runtime.openOptionsPage() }, 'All settings'),
    ),
  );
  replaceChildren(main, sec);
  if (tab === 'youtube') await renderYoutube(sec);
  else if (tab === 'pomodoro') await renderTimer(sec);
  else await renderTime(sec);
}

async function init() {
  settings = await loadSettings();
  [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    tab = (localStorage.getItem('popup_tab') as Tab | null) ?? 'youtube';
  } catch {
    /* ignore */
  }
  watchSettings((s) => (settings = s));
  await render();
}

void init();
