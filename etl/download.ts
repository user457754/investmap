// Downloads a large file to disk as a stream, never holding it whole in memory.

import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { request, type RequestOptions } from './http.ts';

export interface DownloadedFile {
  url: string;
  /** Where the file was written. */
  path: string;
  bytes: number;
  sha256: string;
  /** The `Last-Modified` header as sent, or null when the server sent none. */
  lastModified: string | null;
}

export interface FileOptions extends RequestOptions {
  /** Fail when the server announces no `Content-Length`, for a file with no other check. */
  requireLength?: boolean;
}

/** The announced length of the body as `fetch` gives it, or undefined when it is not known. */
function announcedLength(res: Response): number | undefined {
  // The length of a compressed answer is not that of the body, which `fetch` decompresses.
  if ((res.headers.get('content-encoding') ?? 'identity') !== 'identity') return undefined;
  const length = Number(res.headers.get('content-length'));
  return Number.isSafeInteger(length) && length > 0 ? length : undefined;
}

/**
 * Downloads `url` to `path`, through a temporary file that is renamed only after the body has the
 * announced length. A body of another length fails the attempt; like a network error, that is
 * retried once.
 */
export async function downloadFile(
  url: string,
  path: string,
  { requireLength = false, ...options }: FileOptions,
): Promise<DownloadedFile> {
  mkdirSync(dirname(path), { recursive: true });
  const partial = `${path}.part`;
  return request(
    url,
    async (res) => {
      const announced = announcedLength(res);
      if (announced === undefined && requireLength) throw new Error(`no Content-Length for ${url}`);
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
        if (announced !== undefined && bytes !== announced) {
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
    options,
  );
}
