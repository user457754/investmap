// Checks a fetched postal code area layer before it is accepted as a geometry snapshot.
// All problems are collected, so one run reports everything that is wrong with the layer.

import { isPostalCode, type PostalCode } from '../../src/core/postal-code.ts';

/** The expected number of postal code areas. Finland has had 3,018–3,036 areas since 2015. */
export const AREA_COUNT_RANGE = { min: 2900, max: 3100 } as const;

/** One feature of the WFS layer, as far as validation needs it. */
export interface LayerFeature {
  properties: Record<string, unknown> | null;
  geometry: unknown;
}

/** One accepted postal code area, without its geometry. */
export interface AreaRecord {
  code: PostalCode;
  nameFi: string;
  nameSv: string;
  municipalityCode: string;
  municipalityFi: string;
}

export class SnapshotValidationError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`geometry snapshot rejected:\n  - ${problems.join('\n  - ')}`);
    this.name = 'SnapshotValidationError';
    this.problems = problems;
  }
}

const MUNICIPALITY_CODE = /^\d{3}$/;

/**
 * Validates the features of a postal code area layer and returns one record per area in postal
 * code order. Throws a SnapshotValidationError listing every problem found.
 *
 * @param municipalityNames Finnish municipality names by three-digit municipality code.
 */
export function validateLayer(
  features: readonly LayerFeature[],
  municipalityNames: ReadonlyMap<string, string>,
): AreaRecord[] {
  const problems: string[] = [];
  const records: AreaRecord[] = [];
  const seen = new Set<string>();

  if (features.length < AREA_COUNT_RANGE.min || features.length > AREA_COUNT_RANGE.max) {
    problems.push(
      `area count ${features.length} is outside ${AREA_COUNT_RANGE.min}–${AREA_COUNT_RANGE.max}`,
    );
  }

  features.forEach((feature, i) => {
    const props = feature.properties ?? {};
    const code = props['posti_alue'];
    const label = isPostalCode(code) ? code : `feature #${i} (${JSON.stringify(code)})`;

    if (!isPostalCode(code)) {
      problems.push(`${label}: postal code is not a five-digit string`);
    } else if (seen.has(code)) {
      problems.push(`${code}: postal code occurs more than once`);
    } else {
      seen.add(code);
    }

    if (feature.geometry === null || feature.geometry === undefined) {
      problems.push(`${label}: no geometry`);
    }

    const nameFi = text(props['nimi']);
    const nameSv = text(props['namn']);
    if (nameFi === '') problems.push(`${label}: no Finnish name`);

    const municipalityCode = text(props['kunta']);
    const municipalityFi = municipalityNames.get(municipalityCode);
    if (!MUNICIPALITY_CODE.test(municipalityCode)) {
      problems.push(`${label}: municipality code ${JSON.stringify(municipalityCode)} is invalid`);
    } else if (municipalityFi === undefined || municipalityFi === '') {
      problems.push(`${label}: municipality code ${municipalityCode} has no name`);
    }

    if (isPostalCode(code)) {
      records.push({
        code,
        nameFi,
        nameSv,
        municipalityCode,
        municipalityFi: municipalityFi ?? '',
      });
    }
  });

  if (problems.length > 0) throw new SnapshotValidationError(problems);
  return records.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
