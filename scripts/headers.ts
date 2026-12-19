// Writes dist/_headers for Cloudflare Workers static assets: security headers on every path,
// the vector tile content type, and caching by file name (hashed files are immutable, the page
// and the data manifest are revalidated on every load).

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { securityHeaders } from './csp.ts';

const IMMUTABLE = 'public, max-age=31536000, immutable';

export interface HeaderRule {
  path: string;
  headers: Record<string, string>;
}

export function headerRules(): HeaderRule[] {
  return [
    { path: '/*', headers: securityHeaders() },
    // Uncompressed tiles: the host compresses them per request, so no Content-Encoding here.
    {
      path: '/t/*',
      headers: { 'Content-Type': 'application/x-protobuf', 'Cache-Control': IMMUTABLE },
    },
    // The shop overlay's tiles, uncompressed like the area tiles.
    {
      path: '/k/*',
      headers: { 'Content-Type': 'application/x-protobuf', 'Cache-Control': IMMUTABLE },
    },
    { path: '/assets/*', headers: { 'Cache-Control': IMMUTABLE } },
    { path: '/data/*', headers: { 'Cache-Control': IMMUTABLE } },
    // The worker's name carries the MapLibre version, not a content hash.
    { path: '/maplibre/*', headers: { 'Cache-Control': 'public, max-age=86400' } },
    { path: '/', headers: { 'Cache-Control': 'no-cache' } },
    { path: '/index.html', headers: { 'Cache-Control': 'no-cache' } },
    { path: '/data-manifest.json', headers: { 'Cache-Control': 'no-cache' } },
  ];
}

export function renderHeaders(rules: readonly HeaderRule[] = headerRules()): string {
  return (
    rules
      .map(({ path, headers }) =>
        [path, ...Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`)].join('\n'),
      )
      .join('\n\n') + '\n'
  );
}

if (import.meta.main) {
  const out = join(import.meta.dirname, '..', 'dist', '_headers');
  writeFileSync(out, renderHeaders());
  console.log(`wrote ${out}`);
}
