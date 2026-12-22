// The Kunta level's code, loaded when the level is first chosen: it checks the manifest's Kunta
// section and loads the municipality index.

import type { DataManifest } from '../core/data-manifest.ts';
import {
  parseKuntaIndex,
  parseKuntaManifest,
  type KuntaIndex,
  type KuntaManifest,
} from '../core/kunta-manifest.ts';
import { loadDataFile } from '../app/data.ts';

export interface KuntaLevel {
  manifest: KuntaManifest;
  index: KuntaIndex;
}

/** Rejects when the Kunta section is not valid or the municipality index cannot be loaded. */
export async function loadKuntaLevel(manifest: DataManifest): Promise<KuntaLevel> {
  const kunta = parseKuntaManifest(manifest.kunta);
  const index = parseKuntaIndex(await loadDataFile(kunta.areas));
  return { manifest: kunta, index };
}
