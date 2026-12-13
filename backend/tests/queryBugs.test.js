/**
 * Mocked unit tests for MongoDB query bug fixes (abandonedCarts.js & promotions.js).
 * Demonstrates both the old buggy query result and the fixed query result.
 */
const assert = require('assert/strict');
const express = require('express');

// Minimal MongoDB query matcher supporting $or, $and, $exists, $ne, $nin, $lte, $gte, and dot-paths
function getPath(obj, dotPath) {
  return dotPath.split('.').reduce((acc, part) => (acc == null ? undefined : acc[part]), obj);
}

function matchesCondition(val, cond) {
  if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date)) {
    for (const [op, expected] of Object.entries(cond)) {
      if (op === '$exists') {
        if ((val !== undefined) !== expected) return false;
      } else if (op === '$ne') {
        if (val === expected) return false;
      } else if (op === '$nin') {
        if (expected.includes(val)) return false;
      } else if (op === '$lte') {
        if (val == null || new Date(val).getTime() > new Date(expected).getTime()) return false;
      } else if (op === '$gte') {
        if (val == null || new Date(val).getTime() < new Date(expected).getTime()) return false;
      } else {
        throw new Error(`Unsupported operator in test matcher: ${op}`);
      }
    }
    return true;
  }
  return val === cond;
}

function matchesQuery(doc, query) {
  for (const [key, cond] of Object.entries(query)) {
    if (key === '$or') {
      if (!cond.some(sub => matchesQuery(doc, sub))) return false;
    } else if (key === '$and') {
      if (!cond.every(sub => matchesQuery(doc, sub))) return false;
    } else {
      if (!matchesCondition(getPath(doc, key), cond)) return false;
    }
  }
  return true;
}

async function testAbandonedCartsQuery() {
  const dataset = [
    { _id: 'cart-nulls', customer: { name: null, phone: null } },
    { _id: 'cart-empty', customer: { name: '', phone: '' } },
    { _id: 'cart-name-only', customer: { name: 'Sara', phone: null } },
    { _id: 'cart-phone-only', customer: { name: '', phone: '01001234567' } }
  ];

  // 1. Prove the OLD duplicate-$ne query dropped $ne: null, leaking cart-nulls
  const oldBuggyQuery = {
    $or: [
      { 'customer.name': Object.assign({ $exists: true }, { $ne: null }, { $ne: '' }) },
      { 'customer.phone': Object.assign({ $exists: true }, { $ne: null }, { $ne: '' }) }
    ]
  };
  const oldIds = dataset.filter(d => matchesQuery(d, oldBuggyQuery)).map(d => d._id);
  assert.deepEqual(
    oldIds,
    ['cart-nulls', 'cart-name-only', 'cart-phone-only'],
    'Old duplicate-$ne query should wrongly include cart-nulls'
  );

  // 2. Prove the FIXED route in backend/routes/abandonedCarts.js excludes both null and empty
  let capturedQuery = null;
  const mockModelPath = require.resolve('../models/AbandonedCart');
  const mockAuthPath = require.resolve('../middleware/adminAuth');
  const origModel = require.cache[mockModelPath];
  const origAuth = require.cache[mockAuthPath];

  try {
    require.cache[mockModelPath] = {
      id: mockModelPath,
      filename: mockModelPath,
      loaded: true,
      exports: {
        find: (q) => {
          capturedQuery = q;
          const matched = dataset.filter(d => matchesQuery(d, q));
          return { sort: () => ({ skip: () => ({ limit: async () => matched }) }) };
        },
        countDocuments: async (q) => dataset.filter(d => matchesQuery(d, q)).length
      }
    };
    require.cache[mockAuthPath] = {
      id: mockAuthPath,
      filename: mockAuthPath,
      loaded: true,
      exports: (req, res, next) => next()
    };

    const routePath = require.resolve('../routes/abandonedCarts');
    delete require.cache[routePath];
    const router = require('../routes/abandonedCarts');

    const app = express();
    app.use('/api/abandoned-carts', router);
    const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api/abandoned-carts`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.deepEqual(capturedQuery, {
        $or: [
          { 'customer.name': { $exists: true, $nin: [null, ''] } },
          { 'customer.phone': { $exists: true, $nin: [null, ''] } }
        ]
      });
      assert.deepEqual(body.carts.map(c => c._id), ['cart-name-only', 'cart-phone-only']);
      assert.equal(body.totalCount, 2);
    } finally {
      server.close();
    }
  } finally {
    if (origModel) require.cache[mockModelPath] = origModel; else delete require.cache[mockModelPath];
    if (origAuth) require.cache[mockAuthPath] = origAuth; else delete require.cache[mockAuthPath];
    delete require.cache[require.resolve('../routes/abandonedCarts')];
  }

  console.log('  [PASS] abandonedCarts query fix excludes null & empty carts (old query leaked cart-nulls)');
}

async function run() {
  console.log('Running query bug unit tests...');
  await testAbandonedCartsQuery();
  console.log('All query bug unit tests PASSED.');
}

run().catch(err => {
  console.error('Query bug tests FAILED:', err);
  process.exit(1);
});
