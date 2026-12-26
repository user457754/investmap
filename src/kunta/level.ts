// The Kunta level's code, loaded when "Kunnat" is first opened: it checks the manifest's Kunta
// section, loads the municipality index, and gives the app the level's manifest, areas and
// statistics, so that the colours, conditions and legend work at this level unchanged. The rules
// for what moves along when the tab changes are in switch.ts, and its search in
// src/search/municipalities.ts.

import { loadDataFile, once } from '../app/data.ts';
import type { LevelSource } from '../app/levels.ts';
import type { DataManifest } from '../core/data-manifest.ts';
import { parseKuntaIndex, parseKuntaManifest } from '../core/kunta-manifest.ts';
import { KUNTA_METRICS } from '../core/kunta-metrics.ts';
import { fiKunta } from '../i18n/fi-kunta.ts';
import { addMessages } from '../i18n/index.ts';
import { kuntaView } from './switch.ts';

export { municipalitySource } from '../search/municipalities.ts';
export { isKuntaCode, switchTab } from './switch.ts';

addMessages(fiKunta);

/** Throws when the Kunta section is not valid. */
export function kuntaSource(manifest: DataManifest): LevelSource {
  const kunta = parseKuntaManifest(manifest.kunta);
  return {
    level: 'kunta',
    view: kuntaView(manifest, kunta),
    metrics: KUNTA_METRICS,
    index: once(async () => {
      const index = parseKuntaIndex(await loadDataFile(kunta.areas));
      // Each municipality is its own municipality.
      return { ...index, municipalities: index.names };
    }),
  };
}
