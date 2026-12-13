/**
 * Unit tests for sendWaMessage fallback behavior (mocked fetch).
 * Run via: node tests/whatsappFallback.test.js (from backend/)
 */
const assert = require('assert/strict');
const { sendWaMessage } = require('../services/whatsappNotificationService');

async function runTests() {
  const origFetch = global.fetch;
  const origWarn = console.warn;

  let passed = 0;

  try {
    // Test 1: sendMedia returns non-2xx (500) -> sendText fallback IS attempted & original status/body logged
    {
      const calls = [];
      const warns = [];
      console.warn = (...args) => warns.push(args.join(' '));
      global.fetch = async (url, opts) => {
        calls.push({ url: String(url), body: JSON.parse(opts.body) });
        if (String(url).includes('/message/sendMedia/')) {
          return { ok: false, status: 500, text: async () => '{"error":"media upload failed"}' };
        }
        return { ok: true, status: 200, text: async () => '{"key":{"id":"ok-text"}}' };
      };

      const res = await sendWaMessage(
        'https://wa.test', 'inst1', 'secret', '201001234567',
        'Hello customer', 'iVBORw0KGgo=', 'Order-101', false
      );

      assert.equal(calls.length, 2, 'Expected sendMedia + sendText fallback');
      assert.ok(calls[0].url.endsWith('/message/sendMedia/inst1'));
      assert.ok(calls[1].url.endsWith('/message/sendText/inst1'));
      assert.equal(calls[1].body.text, 'Hello customer');
      assert.equal(res.ok, true);
      assert.equal(res.status, 200);
      assert.ok(
        warns.some(w => w.includes('500') && w.includes('media upload failed')),
        `Expected warn log to include status 500 and body, got: ${JSON.stringify(warns)}`
      );
      passed++;
      console.log('  [PASS] 1. sendMedia 500 triggers sendText fallback and logs original status + body');
    }

    // Test 2: sendMedia returns 400 with "exists":false -> sendText fallback is NOT attempted
    {
      const calls = [];
      const warns = [];
      console.warn = (...args) => warns.push(args.join(' '));
      global.fetch = async (url) => {
        calls.push(String(url));
        return { ok: false, status: 400, text: async () => '{"response":{"message":[{"exists":false}]}}' };
      };

      const res = await sendWaMessage(
        'https://wa.test', 'inst1', 'secret', '201001234567',
        'Hello customer', 'iVBORw0KGgo=', 'Order-102', false
      );

      assert.equal(calls.length, 1, 'Expected only 1 call (no sendText fallback when exists:false)');
      assert.ok(calls[0].endsWith('/message/sendMedia/inst1'));
      assert.equal(res.ok, false);
      assert.equal(res.status, 400);
      assert.ok(res.text.includes('"exists":false'));
      assert.equal(warns.length, 0, 'Should not log fallback retry warning for exists:false');
      passed++;
      console.log('  [PASS] 2. sendMedia 400 with "exists":false skips sendText fallback and returns original error');
    }

    // Test 3: sendText (no media) returns non-2xx -> no ReferenceError, returns original error cleanly
    {
      const calls = [];
      global.fetch = async (url) => {
        calls.push(String(url));
        return { ok: false, status: 502, text: async () => '{"error":"bad gateway"}' };
      };

      const res = await sendWaMessage(
        'https://wa.test', 'inst1', 'secret', '201001234567',
        'Plain text', null, 'Order-103', false
      );

      assert.equal(calls.length, 1);
      assert.equal(res.ok, false);
      assert.equal(res.status, 502);
      assert.equal(res.text, '{"error":"bad gateway"}');
      passed++;
      console.log('  [PASS] 3. sendText non-2xx returns original status/body without ReferenceError');
    }

    console.log(`All ${passed} WhatsApp fallback unit tests PASSED.`);
  } finally {
    global.fetch = origFetch;
    console.warn = origWarn;
  }
}

runTests().catch(err => {
  console.error('WhatsApp fallback test FAILED:', err);
  process.exit(1);
});
