// The folding controls on narrow screens: a bar with the selection and the colour range stays
// visible, and its button opens the selectors and the full legend over the map. Texts are inserted
// as text only.

import { t } from '../i18n/index.ts';
import type { LegendModel } from '../map/legend.ts';

/** Matches the layout's breakpoint: below it, the controls fold away. */
const NARROW = '(max-width: 47.99rem)';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing from the page`);
  return el as T;
}

export interface Fold {
  /** Shows the selection and its colour range in the bar. */
  render(model: LegendModel): void;
  /** Folds the open controls without moving focus (when the area panel's sheet expands). */
  close(): void;
}

export interface FoldOptions {
  /** Called when the controls open, so that the area panel's sheet can collapse. */
  onOpen?: () => void;
}

export function createFold(options: FoldOptions = {}): Fold {
  const panel = byId<HTMLElement>('panel');
  const bar = byId<HTMLElement>('fold-bar');
  const region = byId<HTMLElement>('fold');
  const toggle = byId<HTMLButtonElement>('controls-toggle');
  const summary = byId<HTMLElement>('summary');
  const swatches = bar.querySelector<HTMLElement>('.strip-swatches');
  const range = bar.querySelector<HTMLElement>('.strip-range');
  const narrow = window.matchMedia(NARROW);
  // A choice made with a pointer closes the panel; with the keyboard it stays open until Escape,
  // so focus is never taken from a control that is still in use.
  let pointer = false;

  toggle.textContent = t('controls.toggle');

  function setOpen(open: boolean, { refocus = true } = {}): void {
    const wasInside = region.contains(document.activeElement);
    panel.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
    // A control that disappears would drop the focus; it goes back to the button instead.
    if (!open && wasInside && refocus) toggle.focus();
  }
  const isOpen = () => panel.classList.contains('open');

  toggle.addEventListener('click', () => {
    setOpen(!isOpen());
    if (isOpen()) options.onOpen?.();
  });
  region.addEventListener('pointerdown', () => {
    pointer = true;
  });
  region.addEventListener('keydown', () => {
    pointer = false;
  });
  region.addEventListener('change', () => {
    if (narrow.matches && isOpen() && pointer) setOpen(false);
  });
  // Escape closes the open panel before anything else (the details keep their own Escape).
  panel.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !isOpen() || !narrow.matches) return;
    e.preventDefault();
    e.stopPropagation();
    setOpen(false);
    toggle.focus();
  });
  // Turning a phone to landscape on a wide screen shows the full controls without a stale state.
  narrow.addEventListener('change', () => {
    if (!narrow.matches) setOpen(false, { refocus: false });
  });

  return {
    render(model) {
      summary.textContent = model.title;
      if (swatches) {
        swatches.replaceChildren(
          ...model.classes.map((c) => {
            const span = document.createElement('span');
            span.style.backgroundColor = c.colour;
            return span;
          }),
        );
      }
      if (range) range.textContent = model.range;
      bar.hidden = false;
    },
    close() {
      if (isOpen()) setOpen(false, { refocus: false });
    },
  };
}
