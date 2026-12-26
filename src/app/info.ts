// The info button of the legend and its popup: the source of each statistic in use, and the link
// that opens "Tietoa aineistosta". It is set up before any data is loaded, so that the link works
// also when the data cannot be. The popup is a native popover, which closes with Escape or a press
// outside it and gives the focus back to the button. Texts are inserted as text only.

import { t } from '../i18n/index.ts';
import { byId } from './dom.ts';
import { el } from './stat-fields.ts';

export interface Source {
  title: string;
  source: string;
}

const GAP = 6;

/** Sets the button up; `sources` gives what the popup lists when it opens. */
export function createInfo(sources: () => Source[]): void {
  const button = byId<HTMLButtonElement>('info-open');
  const popup = byId('info');
  button.setAttribute('aria-label', t('info.open'));
  popup.setAttribute('aria-label', t('info.heading'));
  const list = el('dl');
  const about = el('button', 'link', t('about.open'));
  about.type = 'button';
  about.id = 'about-link';
  popup.replaceChildren(list, about);
  button.popoverTargetElement = popup;

  /** Beside the button, moved so that all of it is on the screen. */
  function place(): void {
    const at = button.getBoundingClientRect();
    const { width, height } = popup.getBoundingClientRect();
    const right = at.right + GAP;
    const fits = right + width + GAP <= innerWidth;
    const left = fits ? right : Math.max(GAP, Math.min(at.left, innerWidth - width - GAP));
    const top = fits ? at.top : at.bottom + GAP;
    popup.style.left = `${left}px`;
    popup.style.top = `${Math.max(GAP, Math.min(top, innerHeight - height - GAP))}px`;
  }

  popup.addEventListener('beforetoggle', (e) => {
    if (e.newState !== 'open') return;
    const items = sources();
    list.hidden = items.length === 0;
    list.replaceChildren(
      ...items.flatMap(({ title, source }) => [
        el('dt', undefined, title),
        el('dd', undefined, source),
      ]),
    );
  });
  popup.addEventListener('toggle', (e) => {
    if (e.newState !== 'open') return;
    place();
    about.focus({ preventScroll: true });
  });
  addEventListener('resize', () => {
    if (popup.matches(':popover-open')) popup.hidePopover();
  });
  // Escape closes the popup only, not the panel or the area behind it.
  addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && popup.matches(':popover-open')) e.stopPropagation();
    },
    { capture: true },
  );
  about.addEventListener('click', () => {
    popup.hidePopover();
    void import('./about.ts').then(({ openAbout }) => openAbout(button));
  });
}
