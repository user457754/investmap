// Finnish texts of the statistic ranges and of conditions mode. They load with that code, not at
// start-up. Parameters are written as {name}. A future en-filters.ts must have exactly these keys.

import { format, type Params } from './index.ts';

export const fiFilters = {
  'filters.lower': 'Alaraja',
  'filters.upper': 'Yläraja',
  'filters.min': 'Vähintään',
  'filters.max': 'Enintään',
  'filters.count': '{count} / {total} aluetta',
  'filters.countAnnounce': 'Rajojen sisällä {count} aluetta {total} alueesta',
  'conditions.summary': '{count} ehtoa',
  'conditions.summaryOne': '1 ehto',
  'conditions.step': '{met}/{total} ehtoa täyttyy',
  'conditions.zero': '0/{total}: pohjakartta',
  'conditions.outline': 'Reunaviiva: kaikki ehdot täyttyvät',
  'conditions.noData': 'Viivoitus: ei tietoa jostakin ehdosta ({count} aluetta)',
  'conditions.atMost': 'enintään {value}',
  'conditions.atLeast': 'vähintään {value}',
  'conditions.between': '{min}–{max}',
  'conditions.any': 'kaikki arvot',
  'conditions.met': 'täyttyy',
  'conditions.notMet': 'ei täyty',
  'conditions.noValue': 'ei tietoa',
  'conditions.onMap': 'kartalla',
  'conditions.layer.shops': 'Ruokakauppa alle {distance} tietä pitkin',
  'conditions.layer.school': 'Peruskoulu alle {distance} tietä pitkin',
  'conditions.layer.upper': 'Lukio alle {distance} tietä pitkin',
  'conditions.layer.daycare': 'Päiväkoti alle {distance} tietä pitkin',
  'conditions.layer.rail': 'Juna-asema alle {distance} tietä pitkin',
  'conditions.layer.metro': 'Metroasema alle {distance} tietä pitkin',
  'conditions.layer.tram': 'Raitiovaunupysäkki alle {distance} tietä pitkin',
  'conditions.layer.bus': 'Bussipysäkki alle {distance} tietä pitkin',
  'conditions.layer': 'Alle {distance} tietä pitkin',
  'conditions.source': 'Lähde: Tilastokeskus, taulukot {tables}, CC BY 4.0',
  'conditions.sourceBuildings': 'Rakennustiedot: Ryhti, Suomen ympäristökeskus, CC BY 4.0',
} as const;

export type FiltersMessageId = keyof typeof fiFilters;

export function tf(id: FiltersMessageId, params: Params = {}): string {
  return format(fiFilters[id], params);
}
