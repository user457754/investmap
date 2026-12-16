// Release verification: downloads every asset of the statistics release named in
// data/stats.lock.json (the bundle and every source file) into an empty temporary directory and
// checks each one's size and SHA-256 against the lock file. Exits with 0 only if every asset
// matches; otherwise lists every asset that is missing or differs.
//
// Usage: npm run etl:verify-release

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import { ensureLockedAsset, type LockedAsset } from './locked-asset.ts';
import { parseLock, type StatsLock } from './normalise/lock.ts';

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
  const dir = mkdtempSync(join(tmpdir(), 'investmap-verify-'));
  const lines: string[] = [];
  const failed: string[] = [];
  try {
    for (const asset of assets(lock)) {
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
      ? `Release ${lock.tag}: all ${total} assets match the lock file.`
      : `Release ${lock.tag}: ${failed.length} of ${total} assets missing or different: ${failed.join(', ')}`,
  );
  return { ok: failed.length === 0, lines };
}

async function main(): Promise<void> {
  const path = join(import.meta.dirname, '..', 'data', 'stats.lock.json');
  const lock = parseLock(JSON.parse(readFileSync(path, 'utf8')), 'data/stats.lock.json');
  const result = await verifyRelease(lock);
  console.log(result.lines.join('\n'));
  if (!result.ok) process.exitCode = 1;
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
