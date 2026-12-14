/**
 * Unit tests for GET /api/health commit reporting (RENDER_GIT_COMMIT fallback to "unknown").
 */
const assert = require('assert/strict');
const http = require('http');
const express = require('express');

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, { agent: false }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(data) });
        } catch (err) {
          reject(err);
        }
      });
    }).on('error', reject);
  });
}

async function run() {
  console.log('Running /api/health unit tests...');

  const origCommit = process.env.RENDER_GIT_COMMIT;
  const dbPath = require.resolve('../config/db');
  const queuePath = require.resolve('../utils/queue');
  const redisPath = require.resolve('../utils/redis');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: () => Promise.resolve() };
  require.cache[queuePath] = { id: queuePath, filename: queuePath, loaded: true, exports: { orderQueue: { add: async () => {} } } };
  require.cache[redisPath] = { id: redisPath, filename: redisPath, loaded: true, exports: { on: () => {}, get: async () => null, set: async () => {}, del: async () => {}, keys: async () => [] } };

  let serverInstance = null;
  const origListen = express.application.listen;
  express.application.listen = function (port, cb) {
    serverInstance = origListen.call(this, 0, cb);
    return serverInstance;
  };

  try {
    require('../server');
    await new Promise(r => setTimeout(r, 150));
    const url = `http://127.0.0.1:${serverInstance.address().port}/api/health`;

    // 1. Unset RENDER_GIT_COMMIT -> "unknown"
    delete process.env.RENDER_GIT_COMMIT;
    const r1 = await getJson(url);
    assert.equal(r1.status, 200);
    assert.equal(r1.body.status, 'ok');
    assert.equal(r1.body.commit, 'unknown');
    assert.ok(r1.body.timestamp);
    console.log('  [PASS] GET /api/health returns commit="unknown" when RENDER_GIT_COMMIT is unset');

    // 2. Set RENDER_GIT_COMMIT -> returns exact commit SHA
    process.env.RENDER_GIT_COMMIT = 'deadbeef1234567890';
    const r2 = await getJson(url);
    assert.equal(r2.status, 200);
    assert.equal(r2.body.status, 'ok');
    assert.equal(r2.body.commit, 'deadbeef1234567890');
    console.log('  [PASS] GET /api/health returns RENDER_GIT_COMMIT when set');

    console.log('All /api/health unit tests PASSED.');
  } finally {
    express.application.listen = origListen;
    if (serverInstance) {
      if (typeof serverInstance.closeAllConnections === 'function') serverInstance.closeAllConnections();
      await new Promise(r => serverInstance.close(r));
    }
    if (origCommit === undefined) delete process.env.RENDER_GIT_COMMIT;
    else process.env.RENDER_GIT_COMMIT = origCommit;
  }
}

run().then(() => {
  setImmediate(() => process.exit(0));
}).catch(err => {
  console.error('Health test FAILED:', err);
  process.exit(1);
});
