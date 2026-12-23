import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  recordedPtvDaycares,
  recordedPtvFetch,
  recordedSchoolRegister,
} from './fixture-sources.ts';
import { listingUrl } from './ptv.ts';

test('the recorded register sample, with an added institution', () => {
  const register = recordedSchoolRegister();
  assert.equal(register.year, 2025);
  assert.equal(register.schools.length, 8);
  const extra = recordedSchoolRegister([
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [400000, 6900000] },
      properties: { tunn: '99999', onimi: 'Lisätty', oltyp: '19', olo: '0', til_vuosi: 2025 },
    },
  ]);
  assert.equal(extra.schools.at(-1)?.code, '99999');
});

test('the recorded PTV answers serve the listing and the reads by id, and nothing else', async () => {
  const fetch = recordedPtvFetch();
  assert.equal((await fetch(listingUrl(1))).status, 200);
  assert.equal((await fetch(listingUrl(3))).status, 404);
  const ptv = await recordedPtvDaycares();
  assert.equal(ptv.read.missing.length, 1);
  // The sample's one daycare-like location serves only the pre-school year.
  assert.equal(ptv.selection.preschoolOnly, 1);
  assert.equal(ptv.selection.points.length, 0);
});
