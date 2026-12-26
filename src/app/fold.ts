// Folding the panel away. On wide screens a button folds it to a strip at the left edge that shows
// the number of conditions, and the legend moves onto the map. On narrow screens a bar with the
// statistic, the number of conditions and the class colours stays visible, and its button opens the
// rest of the panel over the map. Texts are inserted as text only.

import { t } from '../i18n/index.ts';
import type { LegendModel } from '../map/legend.ts';
import { byId } from './dom.ts';
import { el } from './stat-fields.ts';

/** Matches the layout's breakpoint. */
export const NARROW = '(max-width: 47.99rem)';

export interface Fold {
  /** Shows the statistic, its class colours and the number of conditions, e.g. "3 ehtoa". */
  render(model: LegendModel, conditions: string): void;
  /** Folds the open controls of a narrow screen without moving focus. */
  close(): void;
}

export interface FoldOptions {
  /** Called when the controls of a narrow screen open, so that the area panel's sheet collapses. */
  onOpen?: () => void;
}

export function createFold(options: FoldOptions = {}): Fold {
  const main = byId('map').parentElement as HTMLElement;
  const panel = byId('panel');
  const region = byId('fold');
  const toggle = byId<HTMLButtonElement>('controls-toggle');
  const foldButton = byId<HTMLButtonElement>('panel-fold');
  const strip = byId('strip');
  const openButton = byId<HTMLButtonElement>('panel-open');
  const count = byId('strip-count');
  const tabs = byId('tab-bar');
  const legend = byId('legend');
  const legendPlace = byId('conditions');
  const mapLegend = byId('map-legend');
  const summary = byId('summary-name');
  const summaryCount = byId('summary-count');
  const swatches = byId('strip-swatches');
  const range = byId('strip-range');
  const narrow = matchMedia(NARROW);

  toggle.textContent = t('controls.toggle');
  summary.textContent = t('controls.label');
  byId('legend-heading').textContent = t('legend.label');
  foldButton.setAttribute('aria-label', t('fold.close'));
  openButton.setAttribute('aria-label', t('fold.open'));

  /** The legend is on the map while the panel is folded on a wide screen. */
  function placeLegend(): void {
    if (main.classList.contains('folded') && !narrow.matches) mapLegend.append(legend);
    else if (legend.parentElement === mapLegend) legendPlace.before(legend);
  }

  /** The tabs are the first thing in the panel, and on narrow screens in the part that folds. */
  function placeTabs(): void {
    if (narrow.matches) region.prepend(tabs);
    else panel.prepend(tabs);
  }

  function setFolded(folded: boolean): void {
    main.classList.toggle('folded', folded);
    strip.hidden = !folded;
    placeLegend();
    (folded ? openButton : foldButton).focus();
  }
  foldButton.addEventListener('click', () => setFolded(true));
  openButton.addEventListener('click', () => setFolded(false));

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
  // The panel stays open while choices are made, since conditions take several; the button or
  // Escape folds it. Escape closes the open panel before anything else (the details keep their own).
  panel.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !isOpen() || !narrow.matches) return;
    e.preventDefault();
    e.stopPropagation();
    setOpen(false);
    toggle.focus();
  });
  // Turning a phone to landscape on a wide screen shows the full panel without a stale state.
  narrow.addEventListener('change', () => {
    if (!narrow.matches) setOpen(false, { refocus: false });
    placeTabs();
    placeLegend();
  });
  placeTabs();

  return {
    render(model, conditions) {
      summary.textContent = model.title;
      summaryCount.textContent = conditions;
      count.textContent = conditions;
      swatches.replaceChildren(
        ...model.classes.map((c) => {
          const swatch = el('span');
          swatch.style.backgroundColor = c.colour;
          return swatch;
        }),
      );
      range.textContent = model.range;
    },
    close() {
      if (isOpen()) setOpen(false, { refocus: false });
    },
  };
}
