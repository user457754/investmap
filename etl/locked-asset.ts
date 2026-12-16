// Release assets pinned by a lock file: downloaded once, verified by SHA-256 and size, cached.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

export interface LockedAsset {
  url: string;
  sha256: string;
  bytes: number;
}

/**
 * Returns the path of the verified asset, downloading it into `cacheDir` unless a verified copy
 * is there. Fails, naming `label`, when the download's SHA-256 or size differs from the lock.
 */
export async function ensureLockedAsset(
  asset: LockedAsset,
  cacheDir: string,
  label: string,
  doFetch: typeof fetch = fetch,
): Promise<string> {
  const path = join(cacheDir, basename(new URL(asset.url).pathname));
  if (existsSync(path) && sha256(readFileSync(path)) === asset.sha256) return path;

  const res = await doFetch(asset.url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${asset.url}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const actual = sha256(bytes);
  if (actual !== asset.sha256) {
    throw new Error(
      `${label} does not match the lock file: expected sha256 ${asset.sha256}, got ${actual}`,
    );
  }
  if (bytes.byteLength !== asset.bytes) {
    throw new Error(`${label} is ${bytes.byteLength} bytes, the lock file says ${asset.bytes}`);
  }
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(`${path}.part`, bytes);
  renameSync(`${path}.part`, path);
  return path;
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}
