// "Limits for websites": the list of sites, what each may use per day, and how much is used today.
import type { Settings } from '../../lib/defaults';
import { h, replaceChildren } from '../../lib/dom';
import { duration } from '../../lib/format';
import { send } from '../../lib/messages';
import { cleanHost, type SiteLimit } from '../../lib/site-limits';
import { limitSelect } from '../../lib/ui/components';
import type { Bound, FormApi } from './form';

const SUGGESTED = ['instagram.com', 'reddit.com', 'x.com', 'facebook.com', 'netflix.com'];

export function siteLimits(api: FormApi): Bound {
  const list = h('ul', { class: 'limit-list' });
  const ideas = h('div', { class: 'chips' });
  const input = h('input', { type: 'text', placeholder: 'Website, such as reddit.com', 'aria-label': 'Website to limit' });
  const status = h('small', { class: 'error', role: 'status' });
  const sites = () => api.get().limits.sites;
  const save = (next: SiteLimit[]) => api.set('limits.sites', next);

  const add = async (text: string) => {
    const host = cleanHost(text);
    if (!host) return void (status.textContent = 'That is not a website address. Try something like reddit.com.');
    if (sites().some((s) => s.host === host)) return void (status.textContent = `${host} is already in the list.`);
    status.textContent = '';
    input.value = '';
    await save([...sites(), { host, minutes: 30 }]);
  };

  const draw = (s: Settings) => {
    replaceChildren(list, s.limits.sites.map((l) => {
      const used = h('small', null, ' ');
      void send('site:status', { host: l.host }).then((r) => {
        const state = r.reason === 'focus' ? 'closed for focus time' : r.reason ? 'closed now' : 'open now';
        used.textContent = `${duration(r.usedMs)} today, ${state}`;
      }, () => undefined);
      return h('li', null,
        h('strong', null, l.host),
        limitSelect(l.minutes, `Limit for ${l.host}`, (m) => save(sites().map((x) => (x.host === l.host ? { ...x, minutes: m } : x)))),
        h('button', { class: 'btn small', 'aria-label': `Remove ${l.host}`, onclick: () => void save(sites().filter((x) => x.host !== l.host)) }, 'Remove'),
        used,
      );
    }));
    const left = SUGGESTED.filter((x) => !s.limits.sites.some((l) => l.host === x));
    replaceChildren(ideas, left.map((x) => h('button', { class: 'btn small', onclick: () => void add(x) }, `+ ${x}`)));
  };
  input.addEventListener('keydown', (e) => e.key === 'Enter' && void add(input.value));
  draw(api.get());
  return {
    el: h('div', { class: 'block' },
      h('div', { class: 'add' }, input, h('button', { class: 'btn primary', onclick: () => void add(input.value) }, 'Add')),
      status, ideas, list,
    ),
    sync: draw,
  };
}
