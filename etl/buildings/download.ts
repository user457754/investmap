// Downloads Ryhti's daily package of completed buildings into the cache. The package publishes
// no checksum, so the body is checked against `Content-Length`, and its size, SHA-256 and
// `Last-Modified` are recorded for the summary and the release.
import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { request, type RequestOptions } from '../http.ts';

export const BUILDING_PACKAGE_URL =
  'https://paikkatiedot.ymparisto.fi/geoserver/www/open_building.csv.gz';

/** The package is about 300 MB; one attempt may take this long, reading included. */
const DOWNLOAD_TIMEOUT_MS = 20 * 60_000;

export interface PackageInfo {
  url: string;
  /** Where the package was written. */
  path: string;
  bytes: number;
  sha256: string;
  /** The `Last-Modified` header as sent, or null when the server sent none. */
  lastModified: string | null;
}

export interface DownloadOptions extends RequestOptions {
  /** Defaults to the Ryhti package. */
  url?: string;
}

/**
 * Downloads the package to `<dir>/open_building.csv.gz`, through a temporary file that is
 * renamed only after the body has the announced length. A missing `Content-Length` or a body of
 * another length fails the attempt; like a network error, that is retried once.
 */
export async function downloadPackage(dir: string, options: DownloadOptions): Promise<PackageInfo> {
  const url = options.url ?? BUILDING_PACKAGE_URL;
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'open_building.csv.gz');
  const partial = `${path}.part`;

  return request(
    url,
    async (res) => {
      const announced = Number(res.headers.get('content-length'));
      if (!Number.isSafeInteger(announced) || announced <= 0) {
        throw new Error(`no Content-Length for ${url}`);
      }
      if (res.body === null) throw new Error(`empty body for ${url}`);
      const hash = createHash('sha256');
      let bytes = 0;
      const count = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          hash.update(chunk);
          bytes += chunk.byteLength;
          done(null, chunk);
        },
      });
      try {
        await pipeline(Readable.fromWeb(res.body), count, createWriteStream(partial));
        if (bytes !== announced) {
          throw new Error(`short body for ${url}: ${bytes} of ${announced} bytes`);
        }
      } catch (error) {
        rmSync(partial, { force: true });
        throw error;
      }
      renameSync(partial, path);
      return {
        url,
        path,
        bytes,
        sha256: hash.digest('hex'),
        lastModified: res.headers.get('last-modified'),
      };
    },
    { timeoutMs: DOWNLOAD_TIMEOUT_MS, ...options },
  );
}
