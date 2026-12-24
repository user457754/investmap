// The "About the data" view: a modal dialog with the sources and their update dates, the licence,
// the basemap's sources, the building data, the grocery shop data, the schools and daycares, the
// stations and stops and the municipality data when the site has them, the limitations of the data, the privacy note and the
// full disclaimer.
// Loaded on demand when the view is first opened; the sources file is loaded then too. Data is
// inserted as text only.

import { parseSources } from '../core/sources.ts';
import { t, type MessageId } from '../i18n/index.ts';
import {
  KUNTA_ABOUT,
  LIMITATIONS,
  buildingsAbout,
  dateLines,
  placesAbout,
  shopAbout,
  sourceRows,
  transitAbout,
  type PlacesAbout,
} from '../map/about-text.ts';
import { loadDataFile, loadManifest } from './data.ts';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className !== undefined) node.className = className;
  return node;
}

function build(heading: MessageId, content: HTMLElement[]): HTMLElement {
  const s = el('section');
  s.append(el('h3', t(heading)), ...content);
  return s;
}

/** A paragraph with one link, e.g. to a release's page. */
function linkLine(release: { text: string; url: string }): HTMLElement {
  const link = el('a', release.text);
  link.href = release.url;
  link.rel = 'noopener';
  const line = el('p');
  line.append(link);
  return line;
}

function bullets(lines: readonly string[]): HTMLElement {
  const list = el('ul');
  list.append(...lines.map((line) => el('li', line)));
  return list;
}

/** Fills a part about places on the map: sources, the release link and the limitations. */
function fillPlaces(section: HTMLElement, about: PlacesAbout | undefined): void {
  section.hidden = !about;
  if (!about) return;
  section.replaceChildren(
    el('h3', about.heading),
    ...about.sources.map((line) => el('p', line)),
    ...(about.links ?? []).map(linkLine),
    linkLine(about.release),
    el('h4', about.limitsHeading),
    bullets(about.limitations),
  );
}

interface View {
  dialog: HTMLDialogElement;
  dates: HTMLElement;
  sources: HTMLElement;
  areas: HTMLElement;
  /** The building data's section, hidden when the site has no building data. */
  buildings: HTMLElement;
  /** The shop data's section, hidden when the site has no shop data. */
  shops: HTMLElement;
  /** The schools' and daycares' section, hidden when the site has neither. */
  places: HTMLElement;
  /** The stations' and stops' section, hidden when the site has neither. */
  transit: HTMLElement;
  /** The municipality data's section, hidden when the site has no Kunta level. */
  kunta: HTMLElement;
  /** True once the sources are shown; a failed load is tried again on the next open. */
  loaded: boolean;
}

let view: View | null = null;
let opener: HTMLElement | null = null;

function createView(): View {
  const dialog = el('dialog');
  dialog.id = 'about';
  dialog.setAttribute('aria-labelledby', 'about-heading');
  const heading = el('h2', t('about.heading'));
  heading.id = 'about-heading';
  const close = el('button', t('about.close'), 'about-close');
  close.type = 'button';
  close.addEventListener('click', () => dialog.close());

  const dates = el('div', undefined, 'about-dates');
  const sources = el('div', undefined, 'about-sources');
  const areas = el('p');
  const buildings = el('section', undefined, 'about-buildings');
  buildings.hidden = true;
  const shops = el('section', undefined, 'about-shops');
  shops.hidden = true;
  const places = el('section', undefined, 'about-places');
  places.hidden = true;
  const transit = el('section', undefined, 'about-transit');
  transit.hidden = true;
  const kunta = build(
    'about.kunta.heading',
    KUNTA_ABOUT.map((id) => el('p', t(id))),
  );
  kunta.hidden = true;
  const limits = LIMITATIONS.flatMap(([h, text]) => [el('h4', t(h)), el('p', t(text))]);

  dialog.append(
    heading,
    close,
    el('p', t('about.disclaimer'), 'about-disclaimer'),
    build('about.datesHeading', [dates]),
    build('about.sourcesHeading', [
      sources,
      el('p', t('about.licence')),
      areas,
      el('p', t('about.basemap')),
    ]),
    buildings,
    shops,
    places,
    transit,
    kunta,
    build('about.limitsHeading', limits),
    build('about.privacyHeading', [el('p', t('about.privacy'))]),
  );
  // Escape closes the view only, not the area details behind it.
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') e.stopPropagation();
  });
  dialog.addEventListener('close', () => opener?.focus());
  document.body.append(dialog);
  return { dialog, dates, sources, areas, buildings, shops, places, transit, kunta, loaded: false };
}

async function fill(v: View): Promise<void> {
  try {
    const manifest = await loadManifest();
    v.areas.textContent = t('about.areas', { year: manifest.areaVintage });
    if (!manifest.sources) throw new Error('no sources file in the data manifest');
    const file = parseSources(await loadDataFile(manifest.sources));
    v.dates.replaceChildren(...dateLines(file).map((line) => el('p', line)));
    const list = el('ul');
    list.append(
      ...sourceRows(file).map((row) => {
        const item = el('li');
        item.append(el('span', row.name, 'about-name'), el('span', row.detail, 'about-id'));
        return item;
      }),
    );
    v.sources.replaceChildren(list);
    if (file.buildings) {
      const about = buildingsAbout(file.buildings);
      v.buildings.replaceChildren(
        el('h3', about.heading),
        el('p', about.source),
        el('p', about.licence),
        linkLine(about.release),
        el('h4', about.countsHeading),
        bullets(about.counts),
        el('h4', about.limitsHeading),
        bullets(about.limitations),
      );
    }
    v.buildings.hidden = !file.buildings;
    fillPlaces(v.shops, file.shops && shopAbout(file.shops));
    fillPlaces(v.places, file.places && placesAbout(file.places));
    fillPlaces(v.transit, file.transit && transitAbout(file.transit));
    v.kunta.hidden = !manifest.kunta;
    v.loaded = true;
  } catch {
    v.dates.replaceChildren();
    v.sources.replaceChildren(el('p', t('about.sourcesError'), 'about-error'));
  }
}

/** Opens the view; closing it returns focus to `from`. */
export function openAbout(from: HTMLElement): void {
  opener = from;
  view ??= createView();
  if (!view.dialog.open) view.dialog.showModal();
  if (!view.loaded) {
    view.sources.replaceChildren(el('p', t('about.loading')));
    void fill(view);
  }
}
