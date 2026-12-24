// Downloads Ryhti's daily package of completed buildings into the cache. The package publishes
// no checksum, so the body is checked against `Content-Length`, and its size, SHA-256 and
// `Last-Modified` are recorded for the summary and the release.
import { join } from 'node:path';

import { type DownloadedFile, downloadFile } from '../download.ts';
import type { RequestOptions } from '../http.ts';

export const BUILDING_PACKAGE_URL =
  'https://paikkatiedot.ymparisto.fi/geoserver/www/open_building.csv.gz';

/** The package is about 300 MB; one attempt may take this long, reading included. */
const DOWNLOAD_TIMEOUT_MS = 20 * 60_000;

export type PackageInfo = DownloadedFile;

export interface DownloadOptions extends RequestOptions {
  /** Defaults to the Ryhti package. */
  url?: string;
}

/**
 * Downloads the package to `<dir>/open_building.csv.gz`. A missing `Content-Length` or a body of
 * another length fails the attempt; like a network error, that is retried once.
 */
export async function downloadPackage(dir: string, options: DownloadOptions): Promise<PackageInfo> {
  const { url = BUILDING_PACKAGE_URL, ...rest } = options;
  return downloadFile(url, join(dir, 'open_building.csv.gz'), {
    timeoutMs: DOWNLOAD_TIMEOUT_MS,
    ...rest,
    requireLength: true,
  });
}
