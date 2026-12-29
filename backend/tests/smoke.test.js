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

test('orders.js registers all 24 routes', () => {
  const router = require('../routes/orders');
  const routes = router.stack.filter(l => l.route).map(l => `${Object.keys(l.route.methods)[0].toUpperCase()} ${l.route.path}`);
  assert.equal(routes.length, 24);
  assert.ok(routes.includes('GET /export'));
  assert.ok(routes.includes('GET /track/:token'));
  assert.ok(routes.includes('POST /:orderId/tracking-link'));
});

test('seed.js exposes only 3 admin-protected POST routes (no /test or /migrate-cloudinary)', () => {
  const router = require('../routes/seed');
  const routes = router.stack.filter(l => l.route).map(l => `${Object.keys(l.route.methods)[0].toUpperCase()} ${l.route.path}`);
  assert.deepEqual(routes, ['POST /collections', 'POST /', 'POST /shipping']);
});

// 3. Service unit checks
test('orderService normalizes Arabic digits, computes totals, picks webhook event, and builds monthly export query', () => {
  const { convertArabicDigitsToEnglish, calcTotals, buildOrderListQuery, buildMonthlyOrdersQuery, resolveNewOrderWebhookEvent } = require('../services/orderService');
  assert.equal(convertArabicDigitsToEnglish('٠١٠٠١٢٣٤٥٦٧'), '01001234567');
  const items = [{ unitPrice: 150, quantity: 2, discount: 20 }];
  const totals = calcTotals(items, 65, 10);
  assert.equal(items[0].finalPrice, 280);
  assert.equal(totals.subtotal, 280);
  assert.equal(totals.totalPrice, 335);
  const q = buildOrderListQuery({ archived: 'false', status: 'ready', search: 'Order-1' });
  assert.equal(q.status, 'ready');
  assert.ok(Array.isArray(q.$or) && q.$or.length === 3);
  assert.equal(resolveNewOrderWebhookEvent({ paidAmount: 0 }), 'order.created');
  assert.equal(resolveNewOrderWebhookEvent({ paidAmount: -5 }), 'order.created');
  assert.equal(resolveNewOrderWebhookEvent({}), 'order.created');
  assert.equal(resolveNewOrderWebhookEvent(null), 'order.created');
  assert.equal(resolveNewOrderWebhookEvent({ paidAmount: 200, totalPrice: 500 }), 'order.paid');
  assert.equal(resolveNewOrderWebhookEvent({ paidAmount: '350', totalPrice: 350 }), 'order.paid');

  const mq = buildMonthlyOrdersQuery({ month: '2026-12', dateField: 'paidAt', includeArchived: false, includeCancelled: false });
  assert.equal(mq.field, 'paidAt');
  assert.equal(mq.query.paidAt.$gte.toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(mq.query.paidAt.$lt.toISOString(), '2027-01-01T00:00:00.000Z');
  assert.deepEqual(mq.query.archived, { $ne: true });
  assert.deepEqual(mq.query.status, { $ne: 'cancelled' });

  const mqDefault = buildMonthlyOrdersQuery({ month: '2026-02', dateField: 'invalid' });
  assert.equal(mqDefault.field, 'createdAt');
  assert.equal(mqDefault.query.createdAt.$gte.toISOString(), '2026-02-01T00:00:00.000Z');
  assert.equal(mqDefault.query.createdAt.$lt.toISOString(), '2026-03-01T00:00:00.000Z');
  assert.equal(mqDefault.query.archived, undefined);
  assert.equal(mqDefault.query.status, undefined);

  assert.throws(() => buildMonthlyOrdersQuery({ month: '2026-13' }), err => err.status === 400);
  assert.throws(() => buildMonthlyOrdersQuery({ month: 'bad' }), err => err.status === 400);
});

test('productImportService cleans prices and normalizes Arabic', () => {
  const { cleanPrice, normalizeArabic } = require('../services/productImportService');
  assert.equal(cleanPrice('EGP 250.50'), 250.5);
  assert.equal(cleanPrice(''), null);
  assert.equal(normalizeArabic('ألعاب أطفال ة ى'), 'العاب اطفال ه ي');
});

test('whatsappNotificationService and httpWebhookService format payloads cleanly', () => {
  const { formatWaNumber, buildCustomerMessage, buildOwnerMessage } = require('../services/whatsappNotificationService');
  const { buildWebhookPayload } = require('../services/httpWebhookService');
  assert.equal(formatWaNumber('0100-123-4567'), '201001234567');
  const parsed = JSON.parse(buildWebhookPayload('order.created', {
    orderId: 'Order-1',
    customer: { name: 'Test', phone: '01001234567', government: 'القاهرة' },
    items: [{ name: 'Item', quantity: 2, finalPrice: 200, selectedOptions: [] }],
    shippingFee: 65,
    totalPrice: 265,
    paidAmount: 0,
    status: 'pending'
  }, { attempted: false, sent: false, phone: '', label: 'تفاصيل الطلب', statusText: '' }));
  assert.equal(parsed.event, 'order.created');
  assert.equal(parsed.data['Order ID'], 'Order-1');
  assert.equal(parsed.data.subamount, 200);
  assert.equal(parsed.data.status, 'pending');

  const cancelled = JSON.parse(buildWebhookPayload('order.cancelled', {
    orderId: 'Order-2',
    customer: { name: 'Ali', phone: '01001234567', government: 'القاهرة' },
    items: [{ name: 'Item', quantity: 1, finalPrice: 100, selectedOptions: [] }],
    shippingFee: 65,
    totalPrice: 165,
    paidAmount: 100,
    status: 'cancelled'
  }, { attempted: false, sent: false, phone: '', label: 'إشعار إلغاء الطلب', statusText: '' }));
  assert.equal(cancelled.event, 'order.cancelled');
  assert.equal(cancelled.data.status, 'cancelled');
  assert.equal(cancelled.data['paid amount'], 100);
  assert.equal(cancelled.data['remaining amount'], 65);

  const custCancelMsg = buildCustomerMessage('order.cancelled', { orderId: 'Order-2', customer: { name: 'Ali' }, totalPrice: 165, paidAmount: 100 }, {}, 'Sundura', '', false);
  assert.ok(custCancelMsg.includes('تم إلغاء طلبك'));
  assert.ok(!custCancelMsg.includes('شكراً لشرائك'));
  const ownerCancelMsg = buildOwnerMessage('order.cancelled', { orderId: 'Order-2', customer: { name: 'Ali' }, totalPrice: 165, paidAmount: 100 }, '', 'https://short.link', '', false);
  assert.ok(ownerCancelMsg.includes('تم إلغاء الطلب'));
  assert.ok(ownerCancelMsg.includes('المبلغ المدفوع'));

  const custWithTrack = buildCustomerMessage('order.paid', { orderId: 'Order-2', customer: { name: 'Ali' }, totalPrice: 165, paidAmount: 165 }, {}, 'Sundura', 'مدفوع بالكامل', false, 'https://url.sundura.workers.dev/abc');
  assert.ok(custWithTrack.includes('https://url.sundura.workers.dev/abc'));
});

test('trackingService generates secure tokens, masks phones, and redacts sensitive fields', () => {
  const {
    generateTrackingToken,
    isValidTrackingToken,
    maskPhone,
    buildFullTrackingUrl,
    buildTrackingTimeline,
    buildPublicTrackingPayload
  } = require('../services/trackingService');

  const t1 = generateTrackingToken();
  const t2 = generateTrackingToken();
  assert.notEqual(t1, t2);
  assert.equal(isValidTrackingToken(t1), true);
  assert.equal(isValidTrackingToken('Order-123'), false);
  assert.equal(isValidTrackingToken({ $ne: '' }), false);
  assert.equal(maskPhone('01001234567'), '010*****567');
  assert.equal(buildFullTrackingUrl(t1, { storeUrl: 'https://sundura.pages.dev/' }), `https://sundura.pages.dev/track/${t1}`);

  const cancelledSteps = buildTrackingTimeline({ status: 'cancelled', createdAt: new Date() });
  assert.equal(cancelledSteps.length, 2);
  assert.equal(cancelledSteps[1].cancelled, true);

  const unpaidSteps = buildTrackingTimeline({ status: 'pending', paid: false, paidAmount: 0 });
  assert.equal(unpaidSteps[0].done, true);
  assert.equal(unpaidSteps[1].active, true);
  assert.equal(unpaidSteps[1].done, false);
  assert.equal(unpaidSteps[1].label, 'تأكيد الدفع');

  const paidSteps = buildTrackingTimeline({ status: 'pending', paid: true, paidAmount: 500 });
  assert.equal(paidSteps[1].done, true);
  assert.equal(paidSteps[1].label, 'تم تأكيد الدفع');
  assert.equal(paidSteps[2].active, true);
  assert.equal(paidSteps[2].done, false);
  assert.equal(paidSteps[2].label, 'جاري التجهيز');

  const readySteps = buildTrackingTimeline({ status: 'ready', paid: true, paidAmount: 500 });
  assert.equal(readySteps[2].done, true);
  assert.equal(readySteps[2].label, 'تم التجهيز');
  assert.equal(readySteps[3].active, true);
  assert.equal(readySteps[3].done, false);
  assert.equal(readySteps[3].label, 'جاري الشحن');

  const shippedSteps = buildTrackingTimeline({ status: 'shipped', paid: true, paidAmount: 500 });
  assert.equal(shippedSteps.length, 4);
  assert.ok(shippedSteps.every(s => s.done === true));
  assert.equal(shippedSteps[3].label, 'تم الشحن');
  assert.equal(shippedSteps[3].active, true);

  const payload = buildPublicTrackingPayload({
    _id: 'secret-id',
    orderId: 'Order-99',
    status: 'ready',
    paid: false,
    paidAmount: 200,
    totalPrice: 500,
    shippingFee: 65,
    discount: 0,
    trackingToken: t1,
    transferScreenshot: 'https://private/receipt.png',
    transferNumber: '01234567890',
    bostaDeliveryId: 'legacy-secret',
    customer: { name: 'Sara', phone: '01001234567', secondPhone: '01111111111', government: 'القاهرة', address: '12 St', notes: 'internal' },
    items: [{ name: 'Cup', quantity: 1, finalPrice: 435, selectedOptions: [{ groupName: 'اللون', label: 'أبيض' }] }]
  });
  assert.equal(payload.orderId, 'Order-99');
  assert.equal(payload.customer.phoneMasked, '010*****567');
  assert.equal(payload.remainingAmount, 300);
  assert.equal(payload._id, undefined);
  assert.equal(payload.trackingToken, undefined);
  assert.equal(payload.transferScreenshot, undefined);
  assert.equal(payload.transferNumber, undefined);
  assert.equal(payload.bostaDeliveryId, undefined);
  assert.equal(payload.customer.phone, undefined);
  assert.equal(payload.customer.secondPhone, undefined);
  assert.equal(payload.customer.notes, undefined);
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
