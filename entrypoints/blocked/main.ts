// Shown in place of a website whose limit is used up: blocked.html?host=reddit.com&url=https://…
import '../../lib/ui/ui.css';
import './style.css';
import { h, replaceChildren } from '../../lib/dom';
import { duration, hostOf } from '../../lib/format';
import { send } from '../../lib/messages';
import { describeLimit } from '../../lib/site-limits';
import type { SiteStatus } from '../../lib/types';

const q = new URLSearchParams(location.search);
const url = q.get('url') ?? '';
const host = hostOf(url) ?? ''; // only http(s) addresses give a host
const app = document.getElementById('app')!;

const why = (s: SiteStatus): string => {
  if (s.reason === 'always') return 'You chose to keep this site closed.';
  if (s.reason === 'daily') return `You have spent ${duration(s.usedMs)} here today. Your limit is ${describeLimit(s.limit!.minutes)}.`;
  if (!s.until) return 'It is focus time. This site opens again when your scheduled hours end.';
  return `You are in a focus session. This site opens again in ${duration(Math.max(60000, s.until - Date.now()))}.`;
};

const text = h('p');
const title = h('h1');
const actions = h('div', { class: 'actions' });
let state = '';
let countdown: ReturnType<typeof setInterval> | undefined;

function leave() {
  // The entry before this page is usually the closed site itself, so go to a new tab page instead of back.
  void chrome.tabs.getCurrent().then(async (t) => {
    await chrome.tabs.create({});
    if (t?.id !== undefined) await chrome.tabs.remove(t.id);
  });
}

function snoozeButton(s: SiteStatus) {
  const label = 'Open for 5 minutes';
  const b = h('button', { class: 'btn tabular' }, label);
  b.addEventListener('click', async () => {
    let left = s.wait;
    const go = async () => {
      await send('site:snooze', { host: s.limit!.host });
      location.replace(url);
    };
    if (left <= 0) return go();
    b.disabled = true;
    b.textContent = `Opening in ${left}`;
    countdown = setInterval(() => {
      left--;
      b.textContent = `Opening in ${left}`;
      if (left <= 0) {
        clearInterval(countdown);
        void go();
      }
    }, 1000);
  });
  return b;
}

async function draw() {
  const s = await send('site:status', { host });
  text.textContent = s.reason ? why(s) : 'You can go back in now.';
  const next = s.reason ? 'closed' : 'open';
  if (next === state) return;
  state = next;
  clearInterval(countdown);
  document.body.classList.toggle('open', !s.reason);
  title.textContent = s.reason ? `${host} is closed` : `${host} is open again`;
  document.title = title.textContent;
  replaceChildren(
    actions,
    s.reason
      ? [h('button', { class: 'btn primary', onclick: leave }, 'Leave it closed'), snoozeButton(s)]
      : h('button', { class: 'btn primary', onclick: () => location.replace(url) }, `Open ${host}`),
  );
}

if (host) {
  replaceChildren(app, h('main', null, title, text, actions));
  void draw();
  setInterval(() => void draw(), 15000);
  chrome.storage.onChanged.addListener((_c, area) => area === 'local' && void draw());
} else {
  replaceChildren(app, h('main', null, h('h1', null, 'Nothing is closed here')));
}
