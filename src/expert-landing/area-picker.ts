import { areaOptions } from './areas.js';
import { translate, type Message } from './i18n.js';
import { currentLanguage } from './language.js';

export function initializeAreaPicker(): void {
  const wrapper = document.querySelector<HTMLDivElement>('#area-picker')!;
  const search = document.querySelector<HTMLInputElement>('#specialty-search')!;
  const value = document.querySelector<HTMLInputElement>('#specialty')!;
  const list = document.querySelector<HTMLUListElement>('#area-options')!;
  const other = document.querySelector<HTMLInputElement>('#otherSpecialty')!;
  const options: { code: string; label: Message }[] = [...areaOptions, { code: 'other', label: 'Other' }];
  const label = (option: { label: Message }): string => translate(option.label, currentLanguage());
  const normalize = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  let matches = options;
  let active = 0;

  function close(): void {
    list.hidden = true;
    search.setAttribute('aria-expanded', 'false');
    search.removeAttribute('aria-activedescendant');
  }

  function highlight(): void {
    const rows = [...list.querySelectorAll<HTMLLIElement>('[role=option]')];
    rows.forEach((row, index) => { row.dataset.active = String(index === active); });
    const row = rows[active];
    if (row) { search.setAttribute('aria-activedescendant', row.id); row.scrollIntoView({ block: 'nearest' }); }
  }

  function open(): void {
    const query = normalize(search.value);
    matches = options.filter(option => option.code === 'other' || normalize(label(option)).includes(query));
    active = 0;
    list.replaceChildren(...matches.map(option => {
      const row = document.createElement('li');
      row.id = `area-option-${option.code}`;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(value.value === option.code));
      row.dataset.code = option.code;
      row.textContent = label(option);
      return row;
    }));
    list.hidden = false;
    search.setAttribute('aria-expanded', 'true');
    highlight();
  }

  function choose(option: { code: string; label: Message }): void {
    const query = search.value.trim();
    if (option.code === 'other' && query && !options.some(item => normalize(label(item)) === normalize(query)))
      other.value = query;
    value.value = option.code;
    search.value = label(option);
    value.dispatchEvent(new Event('change', { bubbles: true }));
    search.removeAttribute('aria-invalid');
    const error = document.querySelector<HTMLParagraphElement>('#specialty-error')!;
    error.hidden = true;
    error.textContent = '';
    delete error.dataset.copy;
    close();
    if (option.code === 'other') other.focus();
  }

  search.addEventListener('focus', open);
  search.addEventListener('click', open);
  search.addEventListener('input', () => {
    value.value = '';
    value.dispatchEvent(new Event('change', { bubbles: true }));
    open();
  });
  search.addEventListener('keydown', event => {
    if (event.key === 'Escape') { close(); return; }
    if (event.key === 'Tab') { close(); return; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (list.hidden) open();
      else active = (active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
      highlight();
    } else if (event.key === 'Enter' && !list.hidden) {
      event.preventDefault();
      const option = matches[active];
      if (option) choose(option);
    }
  });
  search.addEventListener('blur', () => {
    if (!value.value) {
      const exact = options.find(option => normalize(label(option)) === normalize(search.value));
      if (exact) choose(exact);
    }
    close();
  });
  list.addEventListener('pointerdown', event => event.preventDefault());
  list.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const code = event.target.closest<HTMLElement>('[role=option]')?.dataset.code;
    const option = options.find(item => item.code === code);
    if (option) choose(option);
  });
  document.addEventListener('pointerdown', event => {
    if (event.target instanceof Node && !wrapper.contains(event.target)) close();
  });
  document.addEventListener('askhuman:languagechange', () => {
    const selected = options.find(option => option.code === value.value);
    if (selected) search.value = label(selected);
    close();
  });
}
