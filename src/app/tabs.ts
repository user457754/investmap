// The tabs "Kunnat" and "Postinumeroalueet", which choose the area level: a tab list whose arrow
// keys choose the other tab. While a level loads, its tab reports that it is busy, and a level that
// cannot be loaded leaves the other one shown with an error note. Without municipality data
// "Kunnat" is disabled with a note.

import type { Level } from '../core/level.ts';
import { t } from '../i18n/index.ts';
import { byId } from './dom.ts';

const LEVELS = ['kunta', 'pno'] as const satisfies readonly Level[];

export interface Tabs {
  /** Shows `level` as the chosen tab; `busy` while its data is loading. */
  show(level: Level, options?: { busy?: boolean }): void;
  /** Shows that `level` could not be loaded, or hides the note with null. */
  fail(level: Level | null): void;
}

export function createTabs(options: {
  /** Whether the site has municipality data. */
  kunta: boolean;
  onChoose: (level: Level) => void;
}): Tabs {
  const list = byId('tabs');
  const panel = byId('tabpanel');
  const note = byId('level-note');
  const error = byId('level-error');
  const tab = (level: Level) => byId<HTMLButtonElement>(`tab-${level}`);
  list.setAttribute('aria-label', t('level.label'));
  for (const level of LEVELS) {
    tab(level).textContent = t(`level.${level}`);
    tab(level).addEventListener('click', () => options.onChoose(level));
  }
  if (!options.kunta) {
    tab('kunta').disabled = true;
    note.textContent = t('level.soon');
    note.hidden = false;
  }

  list.addEventListener('keydown', (e) => {
    const at = LEVELS.findIndex((level) => tab(level) === document.activeElement);
    const to =
      e.key === 'ArrowRight' || e.key === 'ArrowLeft'
        ? 1 - at
        : e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? 1
            : -1;
    const next = LEVELS[to];
    if (at < 0 || !next || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    if (tab(next).disabled || to === at) return;
    tab(next).focus();
    options.onChoose(next);
  });

  return {
    show(level, { busy = false } = {}) {
      for (const l of LEVELS) {
        const node = tab(l);
        const chosen = l === level;
        node.setAttribute('aria-selected', String(chosen));
        node.tabIndex = chosen ? 0 : -1;
        if (chosen && busy) node.setAttribute('aria-busy', 'true');
        else node.removeAttribute('aria-busy');
      }
      panel.setAttribute('aria-labelledby', `tab-${level}`);
      byId('tab-bar').hidden = false;
    },
    fail(level) {
      error.textContent =
        level === null ? '' : t(level === 'kunta' ? 'level.loadError' : 'level.loadErrorPno');
      error.hidden = level === null;
    },
  };
}
