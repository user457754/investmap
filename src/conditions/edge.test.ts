import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { edgePixels, frame, mercator, metPixels, paintPixels, pieceFilter } from './edge.ts';

/** The edge of a drawn grid, `#` met and `.` unmet, as the same kind of drawing. */
function edge(rows: string[], width = 1): string[] {
  const columns = rows[0]?.length ?? 0;
  const met = Uint8Array.from(rows.join(''), (c) => (c === '#' ? 1 : 0));
  const out = edgePixels(met, columns, width);
  return rows.map((_, y) =>
    Array.from(out.subarray(y * columns, (y + 1) * columns), (e) => (e ? '#' : '.')).join(''),
  );
}

describe('the edge of the met pixels', () => {
  test('a rectangle: its border, as wide as asked, inside it', () => {
    const rectangle = ['.......', '.#####.', '.#####.', '.#####.', '.#####.', '.#####.', '.......'];
    assert.deepEqual(edge(rectangle), [
      '.......',
      '.#####.',
      '.#...#.',
      '.#...#.',
      '.#...#.',
      '.#####.',
      '.......',
    ]);
    assert.deepEqual(edge(rectangle, 2)[3], '.##.##.');
    assert.deepEqual(edge(rectangle, 3), rectangle);
  });

  test('a hole has an edge around it', () => {
    assert.deepEqual(edge(['#####', '#####', '##.##', '#####', '#####']), [
      '.....',
      '.###.',
      '.#.#.',
      '.###.',
      '.....',
    ]);
  });

  test('two touching pieces have no edge between them', () => {
    assert.deepEqual(edge(['......', '.####.', '.####.', '.####.', '......']), [
      '......',
      '.####.',
      '.#..#.',
      '.####.',
      '......',
    ]);
  });

  test('none for an empty or a full grid: outside the grid counts as met', () => {
    assert.deepEqual(edge(['...', '...']), ['...', '...']);
    assert.deepEqual(edge(['###', '###'], 3), ['...', '...']);
    assert.equal(edgePixels(new Uint8Array(0), 0, 1).length, 0);
  });
});

test('from and to a canvas: mostly covered pixels are met, and the edge gets its colour', () => {
  const bytes = Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 60, 0, 0, 0, 250, 0, 0, 0, 255]);
  const pixels = new Int32Array(bytes.buffer);
  assert.deepEqual([...metPixels(pixels)], [0, 0, 1, 1]);
  paintPixels(pixels, Uint8Array.from([0, 0, 1, 0]), 0xff00b0ff | 0);
  assert.deepEqual([...bytes.subarray(8, 12)], [255, 176, 0, 255]);
  assert.deepEqual([pixels[0], pixels[1], pixels[3]], [0, 0, 0]);
});

describe('the canvas over the bounds in view', () => {
  test('mercator: the world’s corners, and the zoom 10 tile of Jyväskylä', () => {
    assert.deepEqual(mercator(0, 0), [0.5, 0.5]);
    const [x, y] = mercator(-180, 85.0511287798066);
    assert.ok(Math.abs(x) < 1e-12 && Math.abs(y) < 1e-9);
    assert.deepEqual(
      mercator(25.7473, 62.2416).map((c) => Math.floor(c * 1024)),
      [585, 284],
    );
  });

  test('corners fall on corners, and the middle latitude is below the middle row', () => {
    const { width, height, at, share } = frame({ west: 25, south: 62, east: 26, north: 63 }, 360e3);
    assert.equal(width, 1000);
    assert.equal(share, 1);
    const near = (a: number[], b: number[]) =>
      a.forEach((v, i) =>
        assert.ok(Math.abs(v - (b[i] ?? NaN)) < 1e-6, `${a.join()} is not ${b.join()}`),
      );
    near(at(25, 63), [0, 0]);
    near(at(26, 62), [width, height]);
    assert.ok(at(25.5, 62.5)[1] > height / 2);
  });

  test('a view with more ground than the canvas may have pixels is drawn smaller', () => {
    const { width, height, share } = frame({ west: 20, south: 60, east: 30, north: 61 }, 36e5);
    assert.equal(width, 4096);
    assert.ok(height < width);
    assert.ok(Math.abs(share - 0.04096) < 1e-9);
  });

  test('the zone pieces within the distance, in the level’s areas that meet everything', () => {
    const within = ['<=', ['get', 'km'], 5];
    assert.deepEqual(pieceFilter(5, [100, 200], 'pno'), [
      'all',
      within,
      ['match', ['get', 'pno'], [100, 200], true, false],
    ]);
    assert.deepEqual(pieceFilter(5, [91], 'kunta')[2], [
      'match',
      ['get', 'kunta'],
      [91],
      true,
      false,
    ]);
  });
});
