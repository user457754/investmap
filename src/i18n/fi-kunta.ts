// Finnish texts that only the Kunta level shows: its own statistic groups and statistics, and its
// notes. They load with the Kunta level's code, not at start-up, and are added to `t()` there. A
// future en-kunta.ts must have exactly these keys.

import type { fi } from './fi.ts';
import type { fiFilters } from './fi-filters.ts';

export const fiKunta = {
  'group.migration': 'Muuttoliike',
  'group.jobs': 'Työpaikat',
  'group.safety': 'Turvallisuus',
  'metric.pop_change': 'Väkiluvun muutos, %',
  'metric.pop_projection_change': 'Ennustettu väestönmuutos, %',
  'metric.net_migration_rate': 'Kuntien välinen nettomuutto / 1 000 asukasta',
  'metric.employment_rate': 'Työllisyysaste',
  'metric.crime_rate': 'Tietoon tulleet rikokset / 1 000 asukasta',
  'legend.crimeNote': 'Rikokset tekokunnan mukaan',
  'table.kuntaCode': 'Kuntanumero',
  'table.filterHintKunta': 'Kuntanumero tai kunta',
  'table.selectKunta': 'Valitse {name} ({code})',
  'help.crimeButton': 'Tietoa tilastosta: tietoon tulleet rikokset',
  'help.crime':
    'Rikokset lasketaan kunnassa, jossa ne tapahtuivat, eikä asukkaiden kotikunnassa. Mukana ovat vain rikoslain rikokset, ei rikkomuksia.',
  'panel.sourceProjection': 'taulukko {table}, ennuste {base}–{period}',
  'panel.sharedFigure': 'Espoon ja Kauniaisten yhteinen luku',
} as const;

/**
 * The count texts at the Kunta level, in place of the postal code level's texts of the same keys
 * (see kunta/texts.ts). A future en-kunta.ts must have exactly these keys too.
 */
export const fiKuntaCounts = {
  'legend.noData': 'Ei tietoa ({count} kuntaa)',
  'legend.outside': 'Ei neljännesvuositietoa tällä aluetasolla ({count} kuntaa)',
  'table.count': '{shown} / {total} kuntaa',
} as const satisfies Partial<Record<keyof typeof fi, string>>;

export const fiKuntaFilterCounts = {
  'filters.count': '{count} / {total} kuntaa',
  'filters.countAnnounce': 'Rajojen sisällä {count} kuntaa {total} kunnasta',
  'conditions.noData': 'Viivoitus: ei tietoa jostakin ehdosta ({count} kuntaa)',
} as const satisfies Partial<Record<keyof typeof fiFilters, string>>;
