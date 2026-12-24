import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseOplLine, parseTags, unescapeOpl } from './opl.ts';

test('a node with tags holding escaped "=", "," spaces and non-ASCII letters', () => {
  const node = parseOplLine(
    'n123 v4 dV c55 t2026-01-01T00:00:00Z i7 uName Tshop=convenience,name=K-Market%20%Kylä%2c%%20%A%3d%B x24.9384000 y60.1699000',
  );
  assert.equal(node.type, 'n');
  assert.equal(node.id, 123);
  assert.deepEqual(node.tags, { shop: 'convenience', name: 'K-Market Kylä, A=B' });
  assert.equal(node.lon, 24.9384);
  assert.equal(node.lat, 60.1699);
});

test('a node without tags', () => {
  const node = parseOplLine('n9 v1 dV c1 t2026-01-01T00:00:00Z i1 u T x20.1 y60.0');
  assert.deepEqual(node.tags, {});
});

test('a node without coordinates is rejected', () => {
  assert.throws(() => parseOplLine('n9 v1 dD c1 t i1 u T x y'), /without coordinates/);
});

test('a way with node references', () => {
  const way = parseOplLine('w44 v2 dV c3 t i1 u Thighway=residential,access=private Nn1,n2,n3');
  assert.equal(way.type, 'w');
  assert.deepEqual(way.refs, [1, 2, 3]);
  assert.equal(way.tags.access, 'private');
});

test('a relation with members and roles', () => {
  const rel = parseOplLine(
    'r5 v1 dV c1 t i1 u Ttype=multipolygon,shop=supermarket Mw10@outer,w11@inner,n3@',
  );
  assert.deepEqual(rel.members, [
    { type: 'w', id: 10, role: 'outer' },
    { type: 'w', id: 11, role: 'inner' },
    { type: 'n', id: 3, role: '' },
  ]);
});

test('escapes decode any code point and tags need "="', () => {
  assert.equal(unescapeOpl('a%25%b%1f600%'), 'a%b😀');
  assert.throws(() => parseTags('shop'), /without "="/);
  assert.throws(() => parseOplLine('x1 v1'), /OPL line/);
});
