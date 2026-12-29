/**
 * Order Tracking Service — cryptographically random tracking tokens,
 * cached short links, privacy-safe public payload projection, and status timeline.
 */
const crypto = require('crypto');
const Order = require('../models/Order');

const DEFAULT_STORE_URL = 'https://sundura.pages.dev';
const DEFAULT_SHORTENER_URL = 'https://url.sundura.workers.dev/api/shorten';
const TOKEN_REGEX = /^[A-Za-z0-9_-]{16,64}$/;

function generateTrackingToken() {
  // 128 bits of CSPRNG entropy, URL-safe (~22 chars) — unguessable and non-enumerable
  return crypto.randomBytes(16).toString('base64url');
}

function isValidTrackingToken(token) {
  return typeof token === 'string' && TOKEN_REGEX.test(token.trim());
}

function maskPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length <= 6) return '*'.repeat(digits.length);
  return `${digits.slice(0, 3)}${'*'.repeat(digits.length - 6)}${digits.slice(-3)}`;
}

function normalizeStoreUrl(settings) {
  const raw = settings && typeof settings.storeUrl === 'string' ? settings.storeUrl.trim() : '';
  const base = (raw && /^https?:\/\//i.test(raw)) ? raw : DEFAULT_STORE_URL;
  return base.replace(/\/+$/, '');
}

function buildFullTrackingUrl(trackingToken, settings) {
  if (!trackingToken) return '';
  return `${normalizeStoreUrl(settings)}/track/${encodeURIComponent(trackingToken)}`;
}

async function shortenUrl(longUrl) {
  if (!longUrl) return '';
  try {
    const shortenerUrl = process.env.URL_SHORTENER_URL || DEFAULT_SHORTENER_URL;
    const res = await fetch(shortenerUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: longUrl }),
      signal: AbortSignal.timeout(8000)
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.shortUrl && typeof data.shortUrl === 'string') {
        return data.shortUrl.trim();
      }
    }
  } catch (err) {
    console.warn('[Tracking] URL shortening failed:', err.message);
  }
  return longUrl;
}

/**
 * Ensures an order has a persistent trackingToken and a cached trackingShortUrl.
 * Safe to call for both new orders and historical orders created before tracking existed.
 */
async function ensureOrderTrackingLink(order, settings) {
  if (!order) return { trackingToken: '', trackingUrl: '', trackingShortUrl: '' };

  let trackingToken = isValidTrackingToken(order.trackingToken) ? order.trackingToken.trim() : '';
  let trackingShortUrl = (order.trackingShortUrl && typeof order.trackingShortUrl === 'string')
    ? order.trackingShortUrl.trim()
    : '';

  // Persist token atomically if missing (avoids race when two requests run concurrently)
  if (!trackingToken && order._id) {
    const candidate = generateTrackingToken();
    const updated = await Order.findOneAndUpdate(
      { _id: order._id, $or: [{ trackingToken: { $exists: false } }, { trackingToken: null }, { trackingToken: '' }] },
      { $set: { trackingToken: candidate } },
      { returnDocument: 'after' }
    ).select('trackingToken trackingShortUrl').lean();

    if (updated && updated.trackingToken) {
      trackingToken = updated.trackingToken;
      if (!trackingShortUrl && updated.trackingShortUrl) {
        trackingShortUrl = updated.trackingShortUrl;
      }
    } else {
      const fresh = await Order.findById(order._id).select('trackingToken trackingShortUrl').lean();
      trackingToken = (fresh && fresh.trackingToken) || candidate;
      if (!trackingShortUrl && fresh && fresh.trackingShortUrl) {
        trackingShortUrl = fresh.trackingShortUrl;
      }
    }
  } else if (!trackingToken) {
    trackingToken = generateTrackingToken();
  }

  const trackingUrl = buildFullTrackingUrl(trackingToken, settings);

  // Only call external shortener if we haven't cached a shortened link yet
  if (!trackingShortUrl && trackingUrl) {
    const shortened = await shortenUrl(trackingUrl);
    if (shortened && shortened !== trackingUrl && order._id) {
      trackingShortUrl = shortened;
      await Order.findByIdAndUpdate(order._id, { $set: { trackingShortUrl } }).catch(err => {
        console.warn('[Tracking] Failed to cache short URL:', err.message);
      });
    } else {
      trackingShortUrl = shortened || trackingUrl;
    }
  }

  return {
    trackingToken,
    trackingUrl,
    trackingShortUrl: trackingShortUrl || trackingUrl
  };
}

function buildTrackingTimeline(order) {
  const status = (order && order.status) || 'pending';
  const paidAmount = Number(order && order.paidAmount) || 0;
  const isPaid = Boolean((order && order.paid) || paidAmount > 0);
  const createdAt = order && order.createdAt ? order.createdAt : null;
  const paidAt = order && order.paidAt ? order.paidAt : null;
  const updatedAt = order && order.updatedAt ? order.updatedAt : null;

  if (status === 'cancelled') {
    return [
      { key: 'created', label: 'تم استلام الطلب', done: true, active: false, date: createdAt },
      { key: 'cancelled', label: 'تم إلغاء الطلب', done: true, active: true, cancelled: true, date: updatedAt }
    ];
  }

  const isReady = status === 'ready' || status === 'shipped';
  const isShipped = status === 'shipped';

  let activeKey = 'paid';
  if (isShipped) activeKey = 'shipped';
  else if (isReady) activeKey = 'shipped';
  else if (isPaid) activeKey = 'ready';

  return [
    { key: 'created', label: 'تم استلام الطلب', done: true, active: false, date: createdAt },
    { key: 'paid', label: isPaid ? 'تم تأكيد الدفع' : 'تأكيد الدفع', done: isPaid, active: activeKey === 'paid', date: paidAt },
    { key: 'ready', label: isReady ? 'تم التجهيز' : (isPaid ? 'جاري التجهيز' : 'التجهيز'), done: isReady, active: activeKey === 'ready', date: isReady ? updatedAt : null },
    { key: 'shipped', label: isShipped ? 'تم الشحن' : (isReady ? 'جاري الشحن' : 'الشحن'), done: isShipped, active: activeKey === 'shipped', date: isShipped ? updatedAt : null }
  ];
}

function buildPublicTrackingPayload(order) {
  const totalPrice = Number(order.totalPrice) || 0;
  const paidAmount = Number(order.paidAmount) || 0;
  const shippingFee = Number(order.shippingFee) || 0;
  const discount = Number(order.discount) || 0;
  const items = Array.isArray(order.items) ? order.items : [];
  const subtotal = order.subtotal !== undefined
    ? Number(order.subtotal) || 0
    : items.reduce((sum, it) => sum + (Number(it.finalPrice) || 0), 0);

  const remainingAmount = Math.max(0, totalPrice - paidAmount);
  const codFee = remainingAmount > 0 ? Math.max(10, Math.ceil((remainingAmount * 0.01) / 5) * 5) : 0;
  const displayRemaining = remainingAmount > 0 ? (remainingAmount + codFee) : 0;

  return {
    orderId: order.orderId,
    status: order.status || 'pending',
    paid: Boolean(order.paid) || (totalPrice > 0 && paidAmount >= totalPrice),
    paidAmount,
    hasTransferScreenshot: Boolean(order.transferScreenshot && String(order.transferScreenshot).trim()),
    remainingAmount,
    codFee,
    displayRemaining,
    subtotal,
    discount,
    appliedPromotionName: order.appliedPromotionName || '',
    shippingFee,
    totalPrice,
    paymentMethod: order.paymentMethod || '',
    carrier: order.carrier || 'egyptpost',
    createdAt: order.createdAt || null,
    paidAt: order.paidAt || null,
    updatedAt: order.updatedAt || null,
    customer: {
      name: order.customer?.name || '',
      phoneMasked: maskPhone(order.customer?.phone),
      government: order.customer?.government || '',
      zone: order.customer?.zone || '',
      address: order.customer?.address || ''
    },
    items: items.map(item => ({
      name: item.name || '',
      imageUrl: item.imageUrl || '',
      quantity: Number(item.quantity) || 1,
      selectedOptions: (item.selectedOptions || []).map(o => ({
        groupName: o.groupName || '',
        label: o.label || ''
      })),
      finalPrice: Number(item.finalPrice) || 0,
      isFreeGift: Boolean(item.isFreeGift)
    })),
    timeline: buildTrackingTimeline(order)
  };
}

module.exports = {
  generateTrackingToken,
  isValidTrackingToken,
  maskPhone,
  normalizeStoreUrl,
  buildFullTrackingUrl,
  shortenUrl,
  ensureOrderTrackingLink,
  buildTrackingTimeline,
  buildPublicTrackingPayload
};
