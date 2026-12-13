/**
 * Zero-dependency backend & shared-helper smoke test suite.
 * Run via: npm test (from backend/)
 */
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

// Stub Redis & BullMQ before loading routes so tests run cleanly without external services
const redisPath = require.resolve('../utils/redis');
const queuePath = require.resolve('../utils/queue');
require.cache[redisPath] = {
  id: redisPath,
  filename: redisPath,
  loaded: true,
  exports: { on: () => {}, get: async () => null, set: async () => {}, del: async () => {}, keys: async () => [] }
};
require.cache[queuePath] = {
  id: queuePath,
  filename: queuePath,
  loaded: true,
  exports: { orderQueue: { add: async () => {} } }
};

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  [PASS] ${name}`);
}

console.log('Running smoke tests...');

// 1. All route modules load without error
test('All backend route modules load cleanly', () => {
  const routesDir = path.join(__dirname, '..', 'routes');
  const routeFiles = fs.readdirSync(routesDir).filter(f => f.endsWith('.js')).sort();
  assert.ok(routeFiles.length >= 16, `Expected >= 16 route files, found ${routeFiles.length}`);
  for (const f of routeFiles) {
    require(path.join(routesDir, f));
  }
});

// 2. Route parity checks
test('products.js registers all 11 routes', () => {
  const router = require('../routes/products');
  const routes = router.stack.filter(l => l.route).map(l => `${Object.keys(l.route.methods)[0].toUpperCase()} ${l.route.path}`);
  assert.equal(routes.length, 11);
});

test('orders.js registers all 21 routes', () => {
  const router = require('../routes/orders');
  const routes = router.stack.filter(l => l.route).map(l => `${Object.keys(l.route.methods)[0].toUpperCase()} ${l.route.path}`);
  assert.equal(routes.length, 21);
});

test('seed.js exposes only 3 admin-protected POST routes (no /test or /migrate-cloudinary)', () => {
  const router = require('../routes/seed');
  const routes = router.stack.filter(l => l.route).map(l => `${Object.keys(l.route.methods)[0].toUpperCase()} ${l.route.path}`);
  assert.deepEqual(routes, ['POST /collections', 'POST /', 'POST /shipping']);
});

// 3. Service unit checks
test('orderService normalizes Arabic digits and computes totals', () => {
  const { convertArabicDigitsToEnglish, calcTotals, buildOrderListQuery } = require('../services/orderService');
  assert.equal(convertArabicDigitsToEnglish('٠١٠٠١٢٣٤٥٦٧'), '01001234567');
  const items = [{ unitPrice: 150, quantity: 2, discount: 20 }];
  const totals = calcTotals(items, 65, 10);
  assert.equal(items[0].finalPrice, 280);
  assert.equal(totals.subtotal, 280);
  assert.equal(totals.totalPrice, 335);
  const q = buildOrderListQuery({ archived: 'false', status: 'ready', search: 'Order-1' });
  assert.equal(q.status, 'ready');
  assert.ok(Array.isArray(q.$or) && q.$or.length === 3);
});

test('productImportService cleans prices and normalizes Arabic', () => {
  const { cleanPrice, normalizeArabic } = require('../services/productImportService');
  assert.equal(cleanPrice('EGP 250.50'), 250.5);
  assert.equal(cleanPrice(''), null);
  assert.equal(normalizeArabic('ألعاب أطفال ة ى'), 'العاب اطفال ه ي');
});

test('whatsappNotificationService and httpWebhookService format payloads cleanly', () => {
  const { formatWaNumber } = require('../services/whatsappNotificationService');
  const { buildWebhookPayload } = require('../services/httpWebhookService');
  assert.equal(formatWaNumber('0100-123-4567'), '201001234567');
  const parsed = JSON.parse(buildWebhookPayload('order.created', {
    orderId: 'Order-1',
    customer: { name: 'Test', phone: '01001234567', government: 'القاهرة' },
    items: [{ name: 'Item', quantity: 2, finalPrice: 200, selectedOptions: [] }],
    shippingFee: 65,
    totalPrice: 265,
    paidAmount: 0
  }, { attempted: false, sent: false, phone: '', label: 'تفاصيل الطلب', statusText: '' }));
  assert.equal(parsed.event, 'order.created');
  assert.equal(parsed.data['Order ID'], 'Order-1');
  assert.equal(parsed.data.subamount, 200);
});

test('frontend/js/shared-helpers.js exports formatPrice, optimizeImageUrl, and SUNDURA_CONFIG', () => {
  require('../../frontend/js/shared-helpers.js');
  assert.ok(globalThis.SUNDURA_CONFIG && globalThis.SUNDURA_CONFIG.STORE_NAME === 'SunduraShop');
  assert.ok(globalThis.formatPrice(100).includes('ج.م'));
  assert.equal(
    globalThis.optimizeImageUrl('https://res.cloudinary.com/demo/image/upload/v1/a.jpg', 150),
    'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto:eco,w_150/v1/a.webp'
  );
  assert.equal(
    globalThis.optimizeImageUrl('https://pub-123.r2.dev/item.webp', 150),
    'https://pub-123.r2.dev/item.webp'
  );
});

console.log(`All ${passed} smoke tests PASSED.`);
process.exit(0);
