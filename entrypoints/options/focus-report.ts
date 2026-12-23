// Focus history on the settings page: totals, a 16-week calendar and the latest sessions.
import { h, replaceChildren } from '../../lib/dom';
import { dayKey, daysBefore, focusStats, minutesByDay } from '../../lib/focus-log';
import { duration } from '../../lib/format';
import { send } from '../../lib/messages';
import type { Bound } from './form';

const WEEKS = 16;

export function focusReport(): Bound {
  const el = h('div', { class: 'block' });
  void send('pomo:log', {}).then((log) => {
    const now = Date.now();
    if (!log.length) return replaceChildren(el, h('p', { class: 'focus-nums muted' }, 'Finish a focus session and it shows up here.'));
    const s = focusStats(log, now);
    const days = minutesByDay(log);
    const cells: HTMLElement[] = [];
    const first = (WEEKS - 1) * 7 + new Date(now).getDay(); // start on a Sunday
    for (let i = first; i >= 0; i--) {
      const t = daysBefore(now, i);
      const min = days.get(dayKey(t)) ?? 0;
      const label = `${new Date(t).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}: ${min ? duration(min * 60000) : 'nothing'}`;
      cells.push(h('i', { title: label, 'data-l': min === 0 ? '0' : min < 60 ? '1' : min < 150 ? '2' : '3' }));
    }
    replaceChildren(
      el,
      h('p', { class: 'focus-nums' },
        h('strong', null, duration(s.todayMinutes * 60000)), ' today, ',
        h('strong', null, duration(s.weekMinutes * 60000)), ' in the last 7 days, ',
        h('strong', null, `${s.streak} ${s.streak === 1 ? 'day' : 'days'}`), ' in a row',
      ),
      h('div', { class: 'cal', role: 'img', 'aria-label': `Focus time per day for the last ${WEEKS} weeks` }, cells),
      h('small', { class: 'muted' }, 'One square is one day. Darker means more focus time: under 1 h, under 2.5 h, or more.'),
      h('ul', { class: 'recent' },
        log.slice(-8).reverse().map((e) => h('li', null,
          h('span', null, e.task ?? 'Focus session'),
          h('span', null, `${e.min} min, ${new Date(e.t).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`),
        )),
      ),
    );
  });
  return { el };
}
