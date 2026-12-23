import '../../lib/ui/ui.css';
import './style.css';
import type { Settings } from '../../lib/defaults';
import { h, replaceChildren } from '../../lib/dom';
import { matchesQuery } from '../../lib/search';
import { loadSettings, updatePath, watchSettings } from '../../lib/settings';
import { guard, toggle } from '../../lib/ui/components';
import { renderField, type Bound, type FormApi } from './form';
import { SECTIONS } from './sections';

let settings: Settings;
let mounted: Bound[] = [];
const app = document.getElementById('app')!;
const content = h('main');
const navLinks = new Map<string, HTMLAnchorElement>();
let masterInput: HTMLInputElement | null = null;

const api: FormApi = {
  get: () => settings,
  async set(path, value) {
    if (!(await guard(settings, path, value))) return false;
    settings = await updatePath(path, value);
    return true;
  },
};

type Group = (typeof SECTIONS)[number]['groups'][number];

function groupEl(g: Group, title = g.title): HTMLElement {
  const fields = g.fields.map((f) => {
    const b = renderField(f, api);
    mounted.push(b);
    return b.el;
  });
  return h('section', { class: 'group' }, title ? h('h2', null, title) : null, h('div', { class: 'fields' }, fields));
}

function show(id: string) {
  const sec = SECTIONS.find((s) => s.id === id) ?? SECTIONS[0]!;
  navLinks.forEach((a, key) => (key === sec.id ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  mounted = [];
  replaceChildren(content, h('h1', null, sec.title), sec.intro ? h('p', { class: 'intro' }, sec.intro) : null, sec.groups.map((g) => groupEl(g)));
  document.title = `${sec.title} · FOCUS`;
  window.scrollTo(0, 0);
}

/** Show every setting that matches, grouped under the page it lives on. */
function search(query: string) {
  navLinks.forEach((a) => a.removeAttribute('aria-current'));
  mounted = [];
  const found: HTMLElement[] = [];
  for (const sec of SECTIONS) {
    for (const g of sec.groups) {
      const where = [sec.title, g.title, g.keywords].filter(Boolean).join(' ');
      const fields = matchesQuery(where, query)
        ? g.fields
        : g.fields.filter((f) => f.kind !== 'custom' && matchesQuery(`${where} ${f.label} ${'hint' in f ? (f.hint ?? '') : ''}`, query));
      if (fields.length) found.push(groupEl({ ...g, fields }, g.title ? `${sec.title}: ${g.title}` : sec.title));
    }
  }
  replaceChildren(content, h('h1', null, found.length ? 'Search results' : 'Nothing found'), found.length ? found : h('p', { class: 'intro' }, `No setting matches “${query}”. Try a shorter word.`));
}

async function init() {
  settings = await loadSettings();
  const nav = h('nav', null,
    SECTIONS.map((s) => {
      const a = h('a', { href: `#${s.id}` }, s.title);
      navLinks.set(s.id, a);
      return a;
    }),
  );
  const find = h('input', { type: 'search', placeholder: 'Search settings', 'aria-label': 'Search settings' });
  const current = () => location.hash.slice(1) || 'focus';
  find.addEventListener('input', () => (find.value.trim() ? search(find.value) : show(current())));
  nav.addEventListener('click', () => {
    if (!find.value) return;
    find.value = '';
    setTimeout(() => show(current())); // also when the clicked page was already in the address
  });
  const master = toggle(settings.enabled, async (v, input) => {
    if (!(await api.set('enabled', v))) input.checked = !v;
  }, 'FOCUS enabled');
  masterInput = master.querySelector('input');
  replaceChildren(
    app,
    h('div', { class: 'layout' },
      h('aside', null,
        h('div', { class: 'brand' }, 'FOCUS'),
        h('div', { class: 'find' }, find),
        nav,
        h('div', { class: 'status' }, h('span', null, 'FOCUS is on'), master),
      ),
      content,
    ),
  );
  watchSettings((s) => {
    settings = s;
    mounted.forEach((b) => b.sync?.(s));
    if (masterInput) masterInput.checked = s.enabled;
  });
  window.addEventListener('hashchange', () => show(location.hash.slice(1)));
  show(current());
}

void init();
