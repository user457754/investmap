import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { cspHeader, securityHeaders } from './csp.ts';
import { headerRules, renderHeaders } from './headers.ts';

function rule(path: string): Record<string, string> {
  const found = headerRules().find((r) => r.path === path);
  assert.ok(found, `no rule for ${path}`);
  return found.headers;
}

describe('cspHeader', () => {
  const csp = cspHeader();

  it('allows nothing unsafe', () => {
    assert.doesNotMatch(csp, /unsafe-/);
    assert.doesNotMatch(csp, /\*/);
  });

  it('forbids framing and plugins', () => {
    assert.match(csp, /(^|; )frame-ancestors 'none'(;|$)/);
    assert.match(csp, /(^|; )object-src 'none'(;|$)/);
  });

  it('allows only the site and the basemap host for connections', () => {
    const directives = new Map(
      csp.split('; ').map((directive) => {
        const [name = '', ...sources] = directive.split(' ');
        return [name, sources] as const;
      }),
    );
    assert.deepEqual(directives.get('connect-src'), ["'self'", 'https://tiles.openfreemap.org']);
    assert.match(csp, /(^|; )script-src 'self'(;|$)/);
    assert.match(csp, /(^|; )worker-src 'self'(;|$)/);
  });
});

describe('headerRules', () => {
  it('sends the security headers on every path, from the same source as the preview server', () => {
    assert.deepEqual(rule('/*'), securityHeaders());
    assert.equal(rule('/*')['Content-Security-Policy'], cspHeader());
  });

  it('serves area and shop tiles as uncompressed protobuf, cached forever', () => {
    for (const path of ['/t/*', '/k/*']) {
      const tiles = rule(path);
      assert.equal(tiles['Content-Type'], 'application/x-protobuf');
      assert.equal(tiles['Content-Encoding'], undefined);
      assert.match(tiles['Cache-Control'] ?? '', /max-age=31536000, immutable/);
    }
  });

  it('caches hashed files forever and revalidates the page and the manifest', () => {
    for (const path of ['/assets/*', '/data/*']) {
      assert.match(rule(path)['Cache-Control'] ?? '', /max-age=31536000, immutable/);
    }
    for (const path of ['/', '/index.html', '/data-manifest.json']) {
      assert.equal(rule(path)['Cache-Control'], 'no-cache');
    }
  });
});

describe('renderHeaders', () => {
  it('writes the Cloudflare _headers format', () => {
    const text = renderHeaders([
      { path: '/a', headers: { 'X-One': '1', 'X-Two': '2' } },
      { path: '/b/*', headers: { 'X-Three': '3' } },
    ]);
    assert.equal(text, '/a\n  X-One: 1\n  X-Two: 2\n\n/b/*\n  X-Three: 3\n');
  });
});
