// Finnish texts of the conditions and their ranges. They load with that code, not at
// start-up. Parameters are written as {name}. A future en-filters.ts must have exactly these keys.

import { format, ofLevel, type Params } from './index.ts';

export const fiFilters = {
  'filters.lower': 'Alaraja',
  'filters.upper': 'Yläraja',
  'filters.min': 'Vähintään',
  'filters.max': 'Enintään',
  'filters.count': '{count} / {total} aluetta',
  'filters.countAnnounce': 'Rajojen sisällä {count} aluetta {total} alueesta',
  'filters.count.kunta': '{count} / {total} kuntaa',
  'filters.countAnnounce.kunta': 'Rajojen sisällä {count} kuntaa {total} kunnasta',
  'conditions.summary': '{count} ehtoa',
  'conditions.summaryOne': '1 ehto',
  'conditions.faded': 'Haalea: jokin ehto ei täyty',
  'conditions.outline': 'Reunaviiva: kaikki ehdot täyttyvät',
  // How many areas meet every statistic condition; a distance can cover part of an area.
  'conditions.matching': '{count} / {total} aluetta täyttää ehdot',
  'conditions.matching.kunta': '{count} / {total} kuntaa täyttää ehdot',
  'conditions.matchingStats':
    '{count} / {total} aluetta täyttää tilastoehdot (etäisyydet eivät ole mukana luvussa)',
  'conditions.matchingStats.kunta':
    '{count} / {total} kuntaa täyttää tilastoehdot (etäisyydet eivät ole mukana luvussa)',
  'conditions.atMost': 'enintään {value}',
  'conditions.atLeast': 'vähintään {value}',
  'conditions.between': '{min}–{max}',
  'conditions.any': 'ei rajaa',
  'conditions.met': 'täyttyy',
  'conditions.notMet': 'ei täyty',
  'conditions.noValue': 'ei tietoa',
  'conditions.onMap': 'kartalla',
  'conditions.distance': 'alle {distance} tietä pitkin',
  'conditions.quarterly': '{name}, neljännesvuosittain',
  'conditions.remove': 'Poista ehto: {name}',
  'conditions.loading': 'Ladataan…',
  'conditions.place.shops': 'Ruokakauppa',
  'conditions.place.school': 'Peruskoulu',
  'conditions.place.upper': 'Lukio',
  'conditions.place.daycare': 'Päiväkoti',
  'conditions.place.rail': 'Juna-asema',
  'conditions.place.metro': 'Metroasema',
  'conditions.place.tram': 'Raitiovaunupysäkki',
  'conditions.place.bus': 'Bussipysäkki',
} as const;

export type FiltersMessageId = keyof typeof fiFilters;

export function tf(id: FiltersMessageId, params: Params = {}): string {
  return format(ofLevel(fiFilters, id) ?? '', params);
}
