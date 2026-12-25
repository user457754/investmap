// Texts of the "About the data" view. Pure, so they can be tested without a DOM.

import {
  latestUpdated,
  sourceNameKey,
  type BuildingSource,
  type PlacesSource,
  type ShopSource,
  type SourcesFile,
  type TransitSource,
} from '../core/sources.ts';
import { TRANSIT_IDS } from '../core/distance-layers.ts';
import { fi } from '../i18n/fi.ts';
import { tb } from '../i18n/fi-buildings-about.ts';
import { fiKuntaAbout } from '../i18n/fi-kunta-about.ts';
import { tp } from '../i18n/fi-places.ts';
import { tr } from '../i18n/fi-rail.ts';
import { ts } from '../i18n/fi-shops.ts';
import { addMessages, t, type MessageId } from '../i18n/index.ts';

// The Kunta level's source names and explanations load with this view, not at start-up.
addMessages(fiKuntaAbout);

/** An ISO date or date-time in Finnish date format: `2026-07-01T17:44:10` → `1.7.2026`. */
export function finnishDate(iso: string): string {
  const [y = '', m = '', d = ''] = iso.slice(0, 10).split('-');
  return `${Number(d)}.${Number(m)}.${y}`;
}

/** The Finnish name of a source, or undefined when the texts have none. */
export function sourceName(id: string): string | undefined {
  const key = `source.${sourceNameKey(id)}`;
  return Object.hasOwn(fi, key) || Object.hasOwn(fiKuntaAbout, key)
    ? t(key as MessageId)
    : undefined;
}

/** One line of the source list: the name and the id with the update date of a table. */
export interface SourceRow {
  name: string;
  detail: string;
}

/** The source list in file order. A source without a name shows its id. */
export function sourceRows(file: SourcesFile): SourceRow[] {
  return file.sources.map((s) => ({
    name: sourceName(s.id) ?? s.id,
    detail:
      s.kind === 'table' && s.updated !== undefined
        ? t('about.table', { id: s.id, date: finnishDate(s.updated) })
        : t('about.classification', { id: s.id }),
  }));
}

/** The update lines: when the release was published on the site and the newest table update. */
export function dateLines(file: SourcesFile): string[] {
  const latest = latestUpdated(file);
  return [
    t('about.released', { date: finnishDate(file.release.date) }),
    ...(latest !== undefined ? [t('about.latestUpdate', { date: finnishDate(latest) })] : []),
  ];
}

/** The limitations as heading and paragraph, in display order. */
export const LIMITATIONS: readonly [heading: MessageId, text: MessageId][] = [
  ['about.limit.suppressed', 'about.limit.suppressed.text'],
  ['about.limit.coverage', 'about.limit.coverage.text'],
  ['about.limit.fewSales', 'about.limit.fewSales.text'],
  ['about.limit.noPrice', 'about.limit.noPrice.text'],
  ['about.limit.quarterly', 'about.limit.quarterly.text'],
  ['about.limit.rents', 'about.limit.rents.text'],
  ['about.limit.statistical', 'about.limit.statistical.text'],
  ['about.limit.changing', 'about.limit.changing.text'],
];

/** The explanations of the municipality data, in display order: where it comes from, then what
 * the figures count. */
export const KUNTA_ABOUT: readonly MessageId[] = [
  'about.kunta.shapes',
  'about.kunta.figures',
  'about.kunta.crimePlace',
  'about.kunta.crimeKind',
  'about.kunta.rates',
  'about.kunta.shared',
];

/** A part of the view about places on the map: its sources, licence, release and limitations. */
export interface PlacesAbout {
  heading: string;
  /** The sources with their dates, counts and licences, one paragraph each. */
  sources: string[];
  /** Links to a source and its licence. */
  links?: { text: string; url: string }[];
  release: { text: string; url: string };
  limitsHeading: string;
  limitations: string[];
}

export function shopAbout(shops: ShopSource): PlacesAbout {
  return {
    heading: ts('about.shops.heading'),
    sources: [
      ts('about.shops.source', { date: finnishDate(shops.osm), count: shops.count }),
      ts('about.shops.licence'),
    ],
    release: { text: ts('about.shops.release', { tag: shops.tag }), url: shops.url },
    limitsHeading: ts('about.shops.limitsHeading'),
    limitations: [
      ts('about.shops.limit.roads'),
      ts('about.shops.limit.ferries'),
      ts('about.shops.limit.land'),
      ts('about.shops.limit.finland'),
      ts('about.shops.limit.osm'),
    ],
  };
}

/** The building data's part of the view: its source, licence, release, meaning and gaps. */
export interface BuildingsAbout {
  heading: string;
  source: string;
  licence: string;
  release: { text: string; url: string };
  countsHeading: string;
  /** What the figures count. */
  counts: string[];
  limitsHeading: string;
  /** The register's gaps. */
  limitations: string[];
}

export function buildingsAbout(buildings: BuildingSource): BuildingsAbout {
  const date = finnishDate(buildings.date);
  return {
    heading: tb('about.buildings.heading'),
    source: tb('about.buildings.source', { date }),
    licence: tb('about.buildings.licence'),
    release: { text: tb('about.buildings.release', { tag: buildings.tag }), url: buildings.url },
    countsHeading: tb('about.buildings.countsHeading'),
    counts: [
      tb('about.buildings.counts.types'),
      tb('about.buildings.counts.place'),
      tb('about.buildings.counts.snapshot', { date }),
    ],
    limitsHeading: tb('about.buildings.limitsHeading'),
    limitations: [
      tb('about.buildings.limit.unknown'),
      tb('about.buildings.limit.permits'),
      tb('about.buildings.limit.started'),
      tb('about.buildings.limit.quality'),
    ],
  };
}

/** The schools' and daycares' part, with only the ones the site has. */
export function placesAbout({ tag, url, osm, schools, daycares }: PlacesSource): PlacesAbout {
  const osmDate = finnishDate(osm);
  return {
    heading: tp('about.places.heading'),
    sources: [
      ...(schools ? [tp('about.places.schools', schools)] : []),
      ...(daycares
        ? [
            tp('about.places.daycares', {
              read: finnishDate(daycares.read),
              osm: osmDate,
              count: daycares.count,
            }),
          ]
        : []),
      tp('about.places.roads', { osm: osmDate }),
    ],
    release: { text: tp('about.places.release', { tag }), url },
    limitsHeading: tp('about.places.limitsHeading'),
    limitations: [
      ...(schools ? [tp('about.places.limit.schools')] : []),
      ...(daycares ? [tp('about.places.limit.daycares')] : []),
      tp('about.places.limit.roads'),
    ],
  };
}

/** The stations' and stops' part, with only the ones the site has. */
export function transitAbout({ tag, url, osm, read, ...counts }: TransitSource): PlacesAbout {
  const date = finnishDate(read);
  const ids = TRANSIT_IDS.filter((id) => counts[id] !== undefined);
  return {
    heading: tr('about.transit.heading'),
    sources: [
      ...ids.map((id) => tr(`about.transit.${id}`, { read: date, count: counts[id] ?? 0 })),
      tr('about.transit.roads', { osm: finnishDate(osm) }),
    ],
    links: [
      ...(ids.includes('rail')
        ? [{ text: tr('transit.digitraffic'), url: 'https://www.digitraffic.fi/' }]
        : []),
      {
        text: tr('about.transit.licence'),
        url: 'https://creativecommons.org/licenses/by/4.0/deed.fi',
      },
    ],
    release: { text: tr('about.transit.release', { tag }), url },
    limitsHeading: tr('about.transit.limitsHeading'),
    limitations: [
      tr('about.transit.limit.service'),
      ...(ids.includes('bus')
        ? [tr('about.transit.limit.frequency'), tr('about.transit.limit.buses')]
        : []),
      tr('about.transit.limit.changes'),
      ...(ids.includes('metro') || ids.includes('tram') ? [tr('about.transit.limit.cities')] : []),
      tr('about.transit.limit.roads'),
    ],
  };
}
