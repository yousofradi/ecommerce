/**
 * Order Service — pure relocation of digit normalization, totals calculation,
 * shipping resolution, query builders, and stock-diff reconciliation from routes/orders.js.
 */
const mongoose = require('mongoose');
const Setting = require('../models/Setting');
const Shipping = require('../models/Shipping');
const { adjustStock } = require('../utils/inventory');

function convertArabicDigitsToEnglish(str) {
  if (str === null || str === undefined) return '';
  return str.toString()
    .replace(/[٠-٩]/g, d => String.fromCharCode(d.charCodeAt(0) - 1632 + 48))
    .replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1776 + 48));
}

function normalizeCustomerDigits(cust) {
  if (!cust) return cust;
  if (cust.name) cust.name = convertArabicDigitsToEnglish(cust.name);
  if (cust.phone) cust.phone = convertArabicDigitsToEnglish(cust.phone);
  if (cust.secondPhone) cust.secondPhone = convertArabicDigitsToEnglish(cust.secondPhone);
  if (cust.address) cust.address = convertArabicDigitsToEnglish(cust.address);
  if (cust.zone) cust.zone = convertArabicDigitsToEnglish(cust.zone);
  if (cust.notes) cust.notes = convertArabicDigitsToEnglish(cust.notes);
  return cust;
}

// Helper: recalculate totals from items + shipping + discount
function calcTotals(items, shippingFee, orderDiscount = 0) {
  let subtotal = 0;
  for (const item of items) {
    // Standardized Pricing Model: finalPrice is the LINE TOTAL (unit * qty - disc)
    const unitPrice = Number(item.unitPrice) || Number(item.price) || Number(item.basePrice) || 0;
    const itemDiscount = Number(item.discount) || 0;

    const rowTotal = Math.max(0, (unitPrice * item.quantity) - itemDiscount);
    item.finalPrice = rowTotal;
    subtotal += rowTotal;
  }
  const totalPrice = Math.max(0, subtotal + (Number(shippingFee) || 0) - (Number(orderDiscount) || 0));
  return { subtotal, totalPrice };
}

// Helper: Resolve shipping fee and carrier
async function resolveShippingFeeAndCarrier(customer, inputCarrier, providedShippingFee) {
  let shippingFee = providedShippingFee !== undefined ? Number(providedShippingFee) : 0;

  try {
    const shippingOptionsRecord = await Setting.findOne({ key: 'shipping_options' });
    const shippingOptions = shippingOptionsRecord ? shippingOptionsRecord.value : [];

    const isCityEqual = (a, b) => {
      if (!a || !b) return false;
      const norm = (s) => s.replace(/[أإآا]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, '').toLowerCase().trim();
      return norm(a) === norm(b);
    };

    const record = await Shipping.findOne({ $or: [{ city: customer.government }, { cityOtherName: customer.government }] });

    if (providedShippingFee === undefined) {
      const cityName = record ? (record.cityOtherName || record.city) : customer.government;

      const postOption = (shippingOptions || []).find(o =>
        o.name.includes('البريد') || o.name.toLowerCase().includes('post')
      ) || (shippingOptions || [])[0];

      const cityObj = postOption ? (postOption.cities || []).find(c =>
        isCityEqual(c.city, cityName) ||
        (record && (isCityEqual(c.city, record.city) || isCityEqual(c.city, record.cityOtherName)))
      ) : null;

      if (cityObj && cityObj.fee !== undefined && !isNaN(Number(cityObj.fee))) {
        shippingFee = Number(cityObj.fee);
      } else if (record && record.fee !== undefined && !isNaN(Number(record.fee))) {
        shippingFee = Number(record.fee);
      } else {
        const defaultFees = require('../config/shipping');
        let matchedFee = null;
        for (const [gov, fee] of Object.entries(defaultFees)) {
          if (isCityEqual(gov, cityName) || (record && (isCityEqual(gov, record.city) || isCityEqual(gov, record.cityOtherName)))) {
            matchedFee = fee;
            break;
          }
        }
        shippingFee = matchedFee !== null ? matchedFee : (defaultFees[customer.government] || 85);
      }
    }
  } catch (e) {
    if (providedShippingFee === undefined) {
      const defaultFees = require('../config/shipping');
      shippingFee = defaultFees[customer.government] || 85;
    }
  }

  return { shippingFee, carrier: 'egyptpost' };
}

function buildOrderLookupQuery(orderId) {
  if (mongoose.Types.ObjectId.isValid(orderId)) {
    return { $or: [{ orderId: orderId }, { _id: orderId }] };
  }
  return { orderId: orderId };
}

function buildOrderListQuery({ archived, status, search }) {
  const query = {};
  if (archived === 'true') {
    query.archived = true;
  } else {
    query.archived = { $ne: true };
  }

  if (status === 'pending') {
    query.status = 'pending';
    query.$or = [{ paid: true }, { paidAmount: { $gt: 0 } }];
  } else if (status === 'ready') {
    query.status = 'ready';
  } else if (status === 'shipped') {
    query.status = 'shipped';
  } else if (status === 'unpaid') {
    query.$or = [{ paid: false }, { paid: { $exists: false } }];
    query.$and = [{ paidAmount: { $eq: 0 } }, { status: { $ne: 'shipped' } }];
  }

  if (search) {
    const searchRegex = new RegExp(search, 'i');
    const orConditions = [
      { orderId: searchRegex },
      { 'customer.name': searchRegex },
      { 'customer.phone': searchRegex }
    ];

    if (query.$or && status !== 'pending') {
      if (query.$and) {
        query.$and.push({ $or: orConditions });
      } else {
        query.$and = [{ $or: query.$or }, { $or: orConditions }];
        delete query.$or;
      }
    } else if (status === 'pending') {
      query.$and = [{ $or: query.$or }, { $or: orConditions }];
      delete query.$or;
    } else {
      query.$or = orConditions;
    }
  }

  return query;
}

async function reconcileOrderItemStockDiff(oldItems, newItems) {
  const getItemKey = (item) => {
    const prodId = String(item.productId || '');
    const opts = (item.selectedOptions || [])
      .map(o => `${(o.groupName || '').trim().toLowerCase()}:${(o.label || '').trim().toLowerCase()}`)
      .sort()
      .join('|');
    return `${prodId}__${opts}`;
  };

  const oldMap = new Map();
  for (const item of (oldItems || [])) {
    const key = getItemKey(item);
    const existing = oldMap.get(key) || { item, quantity: 0 };
    existing.quantity += Number(item.quantity) || 0;
    oldMap.set(key, existing);
  }

  const newMap = new Map();
  for (const item of (newItems || [])) {
    const key = getItemKey(item);
    const existing = newMap.get(key) || { item, quantity: 0 };
    existing.quantity += Number(item.quantity) || 0;
    newMap.set(key, existing);
  }

  const allKeys = new Set([...oldMap.keys(), ...newMap.keys()]);
  for (const key of allKeys) {
    const oldEntry = oldMap.get(key);
    const newEntry = newMap.get(key);
    const oldQty = oldEntry ? oldEntry.quantity : 0;
    const newQty = newEntry ? newEntry.quantity : 0;
    const diff = newQty - oldQty;

    if (diff !== 0) {
      const sampleItem = (newEntry && newEntry.item) || (oldEntry && oldEntry.item);
      await adjustStock(sampleItem.productId, sampleItem.selectedOptions, -diff);
    }
  }
}

function buildMonthlyOrdersQuery({ month, dateField = 'createdAt', includeArchived = true, includeCancelled = true }) {
  const match = typeof month === 'string' && /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month.trim());
  if (!match) {
    const err = new Error('Invalid month format. Expected YYYY-MM');
    err.status = 400;
    throw err;
  }

  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const field = dateField === 'paidAt' ? 'paidAt' : 'createdAt';
  const start = new Date(Date.UTC(year, monthIdx, 1));
  const end = new Date(Date.UTC(year, monthIdx + 1, 1));

  const query = {
    [field]: { $gte: start, $lt: end }
  };

  if (!includeArchived) {
    query.archived = { $ne: true };
  }
  if (!includeCancelled) {
    query.status = { $ne: 'cancelled' };
  }

  return { query, field, start, end, month: match[0] };
}

function resolveNewOrderWebhookEvent(order) {
  return (Number(order && order.paidAmount) > 0) ? 'order.paid' : 'order.created';
}

module.exports = {
  convertArabicDigitsToEnglish,
  normalizeCustomerDigits,
  calcTotals,
  resolveShippingFeeAndCarrier,
  buildOrderLookupQuery,
  buildOrderListQuery,
  buildMonthlyOrdersQuery,
  reconcileOrderItemStockDiff,
  resolveNewOrderWebhookEvent
};
