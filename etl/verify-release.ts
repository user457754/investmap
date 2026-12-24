// Release verification: downloads every asset of the release named in a lock file into an empty
// temporary directory and checks each one's size and SHA-256 against the lock file. Exits with 0
// only if every asset matches; otherwise lists every asset that is missing or differs.
//   --kind stats (default)  data/stats.lock.json: the bundle and every source file
//   --kind layers           data/layers.lock.json: the distance layer release
//   --kind buildings        data/buildings.lock.json: the building release
//
// Usage: npm run etl:verify-release [-- --kind layers|buildings]

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';

import { BUILDINGS_LOCK, type BuildingsLock, parseBuildingsLock } from './buildings/lock.ts';
import { ensureLockedAsset, type LockedAsset } from './locked-asset.ts';
import { parseLock, type StatsLock } from './normalise/lock.ts';
import { LAYERS_LOCK, type LayersLock, parseLayersLock } from './layers/lock.ts';

export interface VerifyResult {
  ok: boolean;
  lines: string[];
}

interface Asset extends LockedAsset {
  name: string;
}

function assets(lock: StatsLock): Asset[] {
  const bundleName = basename(new URL(lock.url).pathname);
  return [
    { name: bundleName, url: lock.url, sha256: lock.sha256, bytes: lock.bytes },
    ...lock.sources.map((s) => ({
      name: s.file,
      url: s.releaseUrl,
      sha256: s.sha256,
      bytes: s.bytes,
    })),
  ];
}

/** Downloads and checks every asset of the release in `lock`; never stops at the first failure. */
export async function verifyRelease(
  lock: StatsLock,
  doFetch: typeof fetch = fetch,
): Promise<VerifyResult> {
  return verifyAssets(lock.tag, assets(lock), doFetch);
}

/** The same for a distance layer release. */
export async function verifyLayersRelease(
  lock: LayersLock,
  doFetch: typeof fetch = fetch,
): Promise<VerifyResult> {
  return verifyAssets(lock.tag, lock.assets, doFetch);
}

/** The same for a building release. */
export async function verifyBuildingsRelease(
  lock: BuildingsLock,
  doFetch: typeof fetch = fetch,
): Promise<VerifyResult> {
  return verifyAssets(lock.tag, lock.assets, doFetch);
}

async function verifyAssets(
  tag: string,
  list: readonly Asset[],
  doFetch: typeof fetch,
): Promise<VerifyResult> {
  const dir = mkdtempSync(join(tmpdir(), 'investmap-verify-'));
  const lines: string[] = [];
  const failed: string[] = [];
  try {
    for (const asset of list) {
      try {
        await ensureLockedAsset(asset, dir, asset.name, doFetch);
        lines.push(`ok       ${asset.name} (${asset.bytes} bytes)`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const kind = /^HTTP 404 /.test(message)
          ? 'missing'
          : /does not match|bytes, the lock file says/.test(message)
            ? 'differs'
            : 'failed';
        lines.push(`${kind.padEnd(8)} ${asset.name}: ${message}`);
        failed.push(asset.name);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const total = lines.length;
  lines.push(
    failed.length === 0
      ? `Release ${tag}: all ${total} assets match the lock file.`
      : `Release ${tag}: ${failed.length} of ${total} assets missing or different: ${failed.join(', ')}`,
  );
  return { ok: failed.length === 0, lines };
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { kind: { type: 'string', default: 'stats' } } });
  const root = join(import.meta.dirname, '..');
  let result: VerifyResult;
  if (values.kind === 'layers') {
    const json: unknown = JSON.parse(readFileSync(join(root, LAYERS_LOCK), 'utf8'));
    result = await verifyLayersRelease(parseLayersLock(json, LAYERS_LOCK));
  } else if (values.kind === 'buildings') {
    const json: unknown = JSON.parse(readFileSync(join(root, BUILDINGS_LOCK), 'utf8'));
    result = await verifyBuildingsRelease(parseBuildingsLock(json, BUILDINGS_LOCK));
  } else if (values.kind === 'stats') {
    const json: unknown = JSON.parse(readFileSync(join(root, 'data', 'stats.lock.json'), 'utf8'));
    result = await verifyRelease(parseLock(json, 'data/stats.lock.json'));
  } else {
    throw new Error(`--kind ${values.kind}: expected stats, layers or buildings`);
  }
  console.log(result.lines.join('\n'));
  if (!result.ok) process.exitCode = 1;
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
