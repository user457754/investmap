// The always visible disclaimer. On narrow screens it is one line at the map's bottom edge, just
// above the map attribution, whose height depends on the screen width; the height is followed here
// and given to the style sheet as --attribution-height.

import { t } from '../i18n/index.ts';

export function showDisclaimer(map: HTMLElement): void {
  const line = document.getElementById('disclaimer');
  if (!line) return;
  line.textContent = t('disclaimer.short');
  const root = document.documentElement;
  const sizes = new ResizeObserver((entries) => {
    const height = entries[0]?.target.getBoundingClientRect().height ?? 0;
    root.style.setProperty('--attribution-height', `${height}px`);
  });
  // The attribution appears when the map is created, which may never happen (no WebGL, no data).
  const added = new MutationObserver(() => {
    const attribution = map.querySelector('.maplibregl-ctrl-bottom-right');
    if (!attribution) return;
    added.disconnect();
    sizes.observe(attribution);
  });
  added.observe(map, { childList: true, subtree: true });
}
