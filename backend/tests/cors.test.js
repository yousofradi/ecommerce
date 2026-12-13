/**
 * Unit tests for CORS allowlist (backend/config/cors.js).
 * Proves allowed origins receive Access-Control-Allow-Origin and unknown origins do not.
 */
const assert = require('assert/strict');
const express = require('express');
const cors = require('cors');
const { isOriginAllowed, buildCorsOptions } = require('../config/cors');

async function testWithEnv(env, cases) {
  const app = express();
  app.use(cors(buildCorsOptions(env)));
  app.get('/ping', (req, res) => res.json({ ok: true }));

  const srv = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const url = `http://127.0.0.1:${srv.address().port}/ping`;

  try {
    for (const c of cases) {
      const headers = c.origin ? { Origin: c.origin } : {};
      const res = await fetch(url, { headers });
      assert.equal(res.status, 200, `${c.label}: expected 200`);
      const acao = res.headers.get('access-control-allow-origin');
      if (c.expectAllowed) {
        if (c.origin) {
          assert.equal(acao, c.origin, `${c.label}: expected ACAO=${c.origin}, got ${acao}`);
        } else {
          assert.equal(acao, null, `${c.label}: no-origin request should succeed cleanly`);
        }
      } else {
        assert.equal(acao, null, `${c.label}: unknown origin must NOT get ACAO header (got ${acao})`);
      }
    }
  } finally {
    srv.close();
  }
}

async function run() {
  console.log('Running CORS allowlist unit tests...');

  // 1. Production mode tests
  await testWithEnv({ NODE_ENV: 'production', ALLOWED_ORIGINS: 'https://custom.sundura.shop' }, [
    { label: 'prod storefront', origin: 'https://sundura.pages.dev', expectAllowed: true },
    { label: 'prod admin (and Android WebView)', origin: 'https://sundura-admin.pages.dev', expectAllowed: true },
    { label: 'storefront preview', origin: 'https://d1bd6854.sundura.pages.dev', expectAllowed: true },
    { label: 'admin preview', origin: 'https://refactor-cleanup.sundura-admin.pages.dev', expectAllowed: true },
    { label: 'extra ALLOWED_ORIGINS', origin: 'https://custom.sundura.shop', expectAllowed: true },
    { label: 'no Origin (mobile-admin / curl)', origin: null, expectAllowed: true },
    { label: 'localhost blocked in production', origin: 'http://localhost:3000', expectAllowed: false },
    { label: 'unknown evil origin', origin: 'https://evil.example.com', expectAllowed: false },
    { label: 'spoofed prefix origin', origin: 'https://fakesundura.pages.dev', expectAllowed: false },
    { label: 'spoofed suffix origin', origin: 'https://sundura.pages.dev.evil.com', expectAllowed: false }
  ]);
  console.log('  [PASS] Production allowlist allows prod/preview/extra/no-Origin and rejects unknown & localhost');

  // 2. Development mode tests (localhost allowed)
  await testWithEnv({ NODE_ENV: 'development' }, [
    { label: 'dev localhost', origin: 'http://localhost:4173', expectAllowed: true },
    { label: 'dev 127.0.0.1', origin: 'http://127.0.0.1:8080', expectAllowed: true },
    { label: 'dev unknown rejected', origin: 'https://evil.example.com', expectAllowed: false }
  ]);
  assert.equal(isOriginAllowed('http://localhost:5173', { NODE_ENV: 'development' }), true);
  assert.equal(isOriginAllowed('http://localhost:5173', { NODE_ENV: 'production' }), false);
  console.log('  [PASS] Non-production allows http://localhost:* and still rejects unknown origins');

  console.log('All CORS allowlist unit tests PASSED.');
}

run().catch(err => {
  console.error('CORS tests FAILED:', err);
  process.exit(1);
});
