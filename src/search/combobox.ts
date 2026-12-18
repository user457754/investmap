// Keyboard logic of the area search box (ARIA 1.2 combobox with a list of suggestions). Kept free
// of the DOM so it can be tested in Node; the box itself is in src/app/search-box.ts.

import { fold } from './fold.ts';

/** The active option after an arrow key, wrapping; -1 means none is active. */
export function moveActive(active: number, count: number, step: 1 | -1): number {
  if (count === 0) return -1;
  if (active < 0) return step === 1 ? 0 : count - 1;
  return (active + step + count) % count;
}

/** What Escape does: close an open list first, then clear the text. */
export function escapeAction(open: boolean, text: string): 'close' | 'clear' | 'none' {
  if (open) return 'close';
  return text === '' ? 'none' : 'clear';
}

/** The option chosen by Enter: the active one, or the first when none is active. */
export function enterChoice(active: number, count: number): number {
  if (count === 0) return -1;
  return active >= 0 && active < count ? active : 0;
}

/** True when the text is long enough to search: a digit, or at least two letters. */
export function searchable(text: string): boolean {
  const folded = fold(text);
  return /\d/.test(folded) || folded.length >= 2;
}
