// The area search box: a combobox with a list of suggestions from the open tab's source. Matching
// runs at once on what is loaded; the rest (Swedish names, boxes, and in "Kunnat" the postal code
// areas) is loaded on the first focus, and the current text is matched again when it arrives. A
// failed load is retried on the next focus.

import { parseSearchData, type SearchData } from '../core/data-manifest.ts';
import { t } from '../i18n/index.ts';
import { enterChoice, escapeAction, moveActive, searchable } from '../search/combobox.ts';
import type { Bbox, SearchSource, Suggestion } from '../search/sources.ts';

export async function loadSearchData(path: string, areaCount: number): Promise<SearchData> {
  const res = await fetch(new URL(`/${path}`, location.origin));
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
  return parseSearchData(await res.json(), areaCount);
}

export interface SearchBoxOptions {
  root: HTMLElement;
  /** A suggestion was chosen; `bbox` is null when the search file is not available. */
  onChoose: (code: string, bbox: Bbox | null) => void;
}

export interface SearchBox {
  /** Suggests the areas of another source, and empties the box. */
  use(source: SearchSource): void;
}

const ANNOUNCE_DELAY_MS = 300;

function part<T extends HTMLElement>(root: HTMLElement, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`search box: ${selector} missing`);
  return el;
}

export function createSearchBox(options: SearchBoxOptions): SearchBox {
  const { root } = options;
  const input = part<HTMLInputElement>(root, 'input');
  const label = part<HTMLLabelElement>(root, 'label');
  const list = part<HTMLUListElement>(root, '[role="listbox"]');
  const empty = part<HTMLParagraphElement>(root, '.search-empty');
  const note = part<HTMLParagraphElement>(root, '.search-note');
  const announce = part<HTMLParagraphElement>(root, '.search-announce');

  label.textContent = t('search.label');
  input.placeholder = t('search.placeholder');
  empty.textContent = t('search.noResult');
  note.textContent = t('search.svUnavailable');

  let source: SearchSource | null = null;
  let loading: SearchSource | null = null;
  let matches: Suggestion[] = [];
  let active = -1;
  let open = false;
  /** The text is a chosen suggestion's or its list was closed: no list opens when the rest loads. */
  let settled = false;
  let announceTimer: ReturnType<typeof setTimeout> | undefined;

  const optionId = (n: number) => `${list.id}-${n}`;

  function setActive(next: number): void {
    active = next;
    list.querySelectorAll('[role="option"]').forEach((el, n) => {
      el.setAttribute('aria-selected', String(n === active));
    });
    if (active >= 0) {
      input.setAttribute('aria-activedescendant', optionId(active));
      document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  function setOpen(next: boolean): void {
    open = next && matches.length > 0;
    list.hidden = !open;
    input.setAttribute('aria-expanded', String(open));
    if (!open) setActive(-1);
  }

  function announceCount(text: string): void {
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => {
      announce.textContent =
        text === '' ? '' : matches.length === 0 ? t('search.noResult') : countText(matches.length);
    }, ANNOUNCE_DELAY_MS);
  }

  function render(): void {
    const text = input.value;
    settled = false;
    matches = source?.find(text) ?? [];
    list.replaceChildren(
      ...matches.map((m, n) => {
        const li = document.createElement('li');
        li.id = optionId(n);
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', 'false');
        const main = document.createElement('span');
        main.textContent = m.label;
        li.append(main);
        if (m.detail) {
          const second = document.createElement('span');
          second.className = 'search-sv';
          if (m.lang) second.lang = m.lang;
          second.textContent = m.detail;
          li.append(second);
        }
        // mousedown, so the choice happens before the input loses focus and closes the list.
        li.addEventListener('mousedown', (e) => {
          e.preventDefault();
          choose(n);
        });
        return li;
      }),
    );
    empty.hidden = !(matches.length === 0 && searchable(text));
    setOpen(matches.length > 0);
    announceCount(text);
  }

  function choose(n: number): void {
    const m = matches[n];
    if (!m) return;
    input.value = m.text;
    settled = true;
    matches = [];
    list.replaceChildren();
    empty.hidden = true;
    setOpen(false);
    options.onChoose(m.code, source?.box(m.code) ?? null);
  }

  function loadData(): void {
    const mine = source;
    if (!mine || loading === mine) return;
    loading = mine;
    void mine
      .load()
      .then(
        () => true,
        () => false,
      )
      .then((loaded) => {
        if (loading === mine) loading = null;
        if (source !== mine) return;
        note.hidden = loaded;
        if (document.activeElement === input && input.value !== '' && !settled) render();
      });
  }

  input.addEventListener('focus', loadData);
  input.addEventListener('input', render);
  input.addEventListener('blur', () => setOpen(false));
  input.addEventListener('keydown', (e) => {
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        e.preventDefault();
        if (!open) render();
        if (open) setActive(moveActive(active, matches.length, e.key === 'ArrowDown' ? 1 : -1));
        break;
      }
      case 'Enter': {
        if (!open) return;
        e.preventDefault();
        choose(enterChoice(active, matches.length));
        break;
      }
      case 'Escape': {
        const action = escapeAction(open, input.value);
        if (action === 'none') return;
        // Handled here; the page-level Escape (closing the details) is left for an empty box.
        e.preventDefault();
        e.stopPropagation();
        if (action === 'close') {
          settled = true;
          setOpen(false);
        } else {
          input.value = '';
          render();
        }
        break;
      }
      default:
        break;
    }
  });

  return {
    use(next) {
      source = next;
      input.value = '';
      matches = [];
      list.replaceChildren();
      empty.hidden = true;
      note.hidden = true;
      setOpen(false);
      root.hidden = false;
      if (document.activeElement === input) loadData();
    },
  };
}

function countText(count: number): string {
  return count === 1 ? t('search.countOne') : t('search.count', { count });
}
