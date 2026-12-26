import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { COVER_COLOUR, COVER_OPACITY } from '../distance-layers/style.ts';
import { FILL_OPACITY } from '../map/style.ts';
import {
  DIVERGING_PALETTE,
  HATCH_COLOUR,
  NO_DATA_COLOUR,
  OUTSIDE_COLOUR,
  PALETTES,
} from './classify.ts';
import { VISIONS, deltaE, difference, over, rgb, type Rgb } from './colour-difference.ts';

/** The basemap's land, and the background without the basemap. */
const LAND = ['#f2f3f0', '#eef2f6'].map(rgb);
const PALETTE_LIST = [...Object.values(PALETTES), DIVERGING_PALETTE];

/** A colour as the map shows it over `land`. */
const shown = (hex: string, land: Rgb): Rgb => over(rgb(hex), FILL_OPACITY, land);
/** The hatching covers a quarter of an area without a value. */
const hatched = (land: Rgb): Rgb =>
  over(rgb(HATCH_COLOUR), 0.25 * 0.75, shown(NO_DATA_COLOUR, land));

describe('map colours', () => {
  test('CIEDE2000 gives the published differences', () => {
    const pairs: [Rgb, Rgb, number][] = [
      [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
      [[22.7233, 20.0904, -46.694], [23.0331, 14.973, -42.5619], 2.0373],
      [[50, 2.5, 0], [73, 25, -18], 27.1492],
    ];
    for (const [a, b, expected] of pairs) assert.ok(Math.abs(deltaE(a, b) - expected) < 1e-4);
  });

  test('no colour looks like a faded one, also with red-green colour blindness', () => {
    for (const land of LAND) {
      for (const palette of PALETTE_LIST) {
        const bright: [string, Rgb][] = [
          ...palette.map((c): [string, Rgb] => [c, shown(c, land)]),
          ['outside', shown(OUTSIDE_COLOUR, land)],
          ['no data', hatched(land)],
        ];
        for (const [name, colour] of bright) {
          for (const [other, below] of bright) {
            const faded = over(rgb(COVER_COLOUR), COVER_OPACITY, below);
            for (const vision of VISIONS) {
              const d = difference(colour, faded, vision);
              // Colour blindness brings every light colour closer to white.
              assert.ok(d >= (vision === 'normal' ? 10 : 7), `${name}, faded ${other}: ${d}`);
            }
          }
        }
      }
    }
  });

  test('neighbouring classes are at least as easy to tell apart as with the ColorBrewer colours', () => {
    const smallest = (palette: readonly string[]) =>
      Math.min(
        ...VISIONS.flatMap((vision) =>
          palette
            .slice(1)
            .map((c, i) =>
              difference(shown(palette[i] ?? '', LAND[0]!), shown(c, LAND[0]!), vision),
            ),
        ),
      );
    const original: Record<number, string[]> = {
      3: ['#edf8b1', '#7fcdbb', '#2c7fb8'],
      4: ['#ffffcc', '#a1dab4', '#41b6c4', '#225ea8'],
      5: ['#ffffcc', '#a1dab4', '#41b6c4', '#2c7fb8', '#253494'],
    };
    for (const [n, palette] of Object.entries(original)) {
      assert.ok(smallest(PALETTES[Number(n)] ?? []) >= smallest(palette), n);
    }
    const change = ['#e66101', '#fdb863', '#f7f7f7', '#b2abd2', '#5e3c99'];
    assert.ok(smallest(DIVERGING_PALETTE) >= smallest(change));
  });
});
