import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';

import { fetchTables } from './fetch-tables.ts';
import { instantSleep, fakeFetch, type FetchCall } from './test-fetch.ts';

// Fake Statistics Finland: listings from the recorded fixtures, every table file served as the
// 13mu-shaped .px fixture.
const here = import.meta.dirname;
const LISTINGS: Record<string, string> = {
  'StatFin/ashi': 'StatFin-ashi.json',
  'StatFin/asvu': 'StatFin-asvu.json',
  'StatFin/rpk': 'StatFin-rpk.json',
  'StatFin/tjt': 'StatFin-tjt.json',
  'StatFin/vaenn': 'StatFin-vaenn.json',
  'StatFin_Passiivi/ashi': 'StatFin_Passiivi-ashi.json',
  Postinumeroalueittainen_avoin_tieto: 'Paavo-root.json',
  'Postinumeroalueittainen_avoin_tieto/2026': 'Paavo-2026.json',
  Kuntien_avainluvut: 'Kuntien_avainluvut-root.json',
  'Kuntien_avainluvut/2026': 'Kuntien_avainluvut-2026.json',
};
const PX = readFileSync(join(here, 'px', 'fixtures', '13mu-sample.px'));
const CLASSIFICATIONS: Record<string, string> = {
  alue_43_20260625: 'classification-alue_43_20260625.json',
  alue_44_20260101: 'classification-alue_44_20260101.json',
  'kunta_1_20260101#maakunta_1_20260101':
    'classification-kunta_1_20260101-maakunta_1_20260101.json',
};

function statfin(override?: (call: FetchCall) => Response | undefined) {
  return fakeFetch((call) => {
    const special = override?.(call);
    if (special) return special;
    const url = new URL(call.url);
    if (url.host === 'api.stat.fi') {
      const id = /\/v2\/(?:classifications|correspondenceTables)\/([^/]+)\//.exec(
        url.pathname,
      )?.[1];
      const name = id === undefined ? undefined : CLASSIFICATIONS[decodeURIComponent(id)];
      if (!name) return new Response('', { status: 404 });
      return new Response(readFileSync(join(here, 'statfin', 'fixtures', name)));
    }
    assert.equal(url.host, 'pxdata.stat.fi');
    const api = '/PxWeb/api/v1/fi/';
    if (url.pathname.startsWith(api)) {
      const name = LISTINGS[decodeURIComponent(url.pathname.slice(api.length))];
      if (!name) return new Response('', { status: 404 });
      return new Response(readFileSync(join(here, 'statfin', 'fixtures', name)));
    }
    if (url.pathname.startsWith('/database/')) return new Response(PX);
    return new Response('', { status: 404 });
  });
}

const dirs: string[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function run(fetch: typeof globalThis.fetch, prepare?: (cacheDir: string) => void) {
  const cacheDir = mkdtempSync(join(tmpdir(), 'statfin-fetch-'));
  dirs.push(cacheDir);
  prepare?.(cacheDir);
  const lines: string[] = [];
  const { sleep } = instantSleep();
  const done = fetchTables({
    fetch,
    sleep,
    timeoutMs: 1000,
    cacheDir,
    vintage: 2026,
    now: () => new Date('2026-12-13T10:00:00Z'),
    log: (line) => lines.push(line),
  });
  return { cacheDir, lines, done };
}

describe('fetch command', () => {
  test('Fetch command: every table and classification is downloaded, exit code 0', async () => {
    const { fetch } = statfin();
    const { cacheDir, lines, done } = run(fetch);
    const { exitCode, results } = await done;
    assert.equal(exitCode, 0);
    assert.deepEqual(
      results.map((r) => r.id),
      [
        '13mu',
        '15is',
        '15fa',
        '13mx',
        '14ww',
        '13ex',
        '14wx',
        '142h',
        '12ey',
        '12f1',
        '12f2',
        '12f4',
      ],
    );
    assert.equal(lines.length, 15);
    assert.match(lines[12] ?? '', /^alue_43_20260625 {2}8 KB {2}6 items$/);
    assert.match(lines[14] ?? '', /^kunta_1_20260101#maakunta_1_20260101 {2}1 KB {2}4 items$/);
    assert.match(lines[0] ?? '', /^13mu {2}13mu\.px .* 16 cells: ok 11, suppressed 1, missing 4$/);
    assert.match(lines[7] ?? '', /^142h {2}142h_al2026_ka_as\.px /);
    assert.doesNotMatch(lines[7] ?? '', /Paavo/);
    assert.match(lines[8] ?? '', /^12ey {2}12ey_ja2026\.px .*Paavo 2026$/);

    const sources = JSON.parse(readFileSync(join(cacheDir, 'sources.json'), 'utf8')) as {
      table: string;
      kind?: string;
      updated?: string;
      publicationYear?: number;
      sha256: string;
    }[];
    assert.deepEqual(
      sources.map((s) => `${s.table}${s.publicationYear ? `@${s.publicationYear}` : ''}`),
      [
        '13mu',
        '15is',
        '15fa',
        '13mx',
        '14ww',
        '13ex',
        '14wx',
        '142h',
        '12ey@2026',
        '12f1@2026',
        '12f2@2026',
        '12f4@2026',
        'alue_43_20260625',
        'alue_44_20260101',
        'kunta_1_20260101#maakunta_1_20260101',
      ],
    );
    assert.deepEqual(
      sources.slice(12).map((s) => `${s.kind} ${s.updated}`),
      Array(3).fill('classification undefined'),
    );
    assert.ok(existsSync(join(cacheDir, 'classifications', 'alue_44_20260101.json')));
    assert.ok(sources.every((s) => /^[0-9a-f]{64}$/.test(s.sha256)));
    assert.ok(existsSync(join(cacheDir, 'StatFin', 'asvu', '15fa.px')));
    assert.ok(existsSync(join(cacheDir, 'Kuntien_avainluvut', '2026', '142h_al2026_ka_as.px')));
  });

  test('one failing table: the others still run, exit code 1, no sources.json', async () => {
    const { fetch } = statfin((call) =>
      call.url.endsWith('/15fa.px') ? new Response('', { status: 404 }) : undefined,
    );
    // A sources.json from an earlier run must not survive a failed run.
    const { cacheDir, lines, done } = run(fetch, (dir) =>
      writeFileSync(join(dir, 'sources.json'), '[]'),
    );
    const { exitCode, results } = await done;
    assert.equal(exitCode, 1);
    assert.equal(results.length, 12);
    assert.deepEqual(
      results.filter((r) => !r.ok).map((r) => r.id),
      ['15fa'],
    );
    assert.match(lines[2] ?? '', /^15fa {2}FAILED {2}15fa: download failed: HTTP 404/);
    assert.equal(existsSync(join(cacheDir, 'sources.json')), false);
  });

  test('a failing classification fails the run and leaves no sources.json', async () => {
    const { fetch } = statfin((call) =>
      call.url.includes('alue_44_20260101') ? new Response('', { status: 503 }) : undefined,
    );
    const { cacheDir, lines, done } = run(fetch, (dir) =>
      writeFileSync(join(dir, 'sources.json'), '[]'),
    );
    const { exitCode, results, classifications } = await done;
    assert.equal(exitCode, 1);
    assert.ok(results.every((r) => r.ok));
    assert.deepEqual(
      classifications.map((r) => `${r.id} ${r.ok}`),
      [
        'alue_43_20260625 true',
        'alue_44_20260101 false',
        'kunta_1_20260101#maakunta_1_20260101 true',
      ],
    );
    assert.match(
      lines[13] ?? '',
      /^alue_44_20260101 FAILED {2}alue_44_20260101: download failed: HTTP 503/,
    );
    assert.equal(existsSync(join(cacheDir, 'sources.json')), false);
  });

  test('a file that does not parse fails its table and names the file', async () => {
    const broken = new TextEncoder().encode('STUB="A";\nVALUES("A")="x","y";\nDATA=\n1 "-";\n');
    const { fetch } = statfin((call) =>
      call.url.endsWith('/13mu.px') ? new Response(broken) : undefined,
    );
    const { done } = run(fetch);
    const { exitCode, results } = await done;
    assert.equal(exitCode, 1);
    const r = results[0];
    assert.ok(r && !r.ok);
    assert.match(r.error, /^13mu: 13mu\.px: DATA: unknown marker "-" at cell 2$/);
  });
});
