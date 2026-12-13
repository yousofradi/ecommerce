#!/usr/bin/env node
/**
 * Strictly READ-ONLY legacy data & environment audit script.
 *
 * Usage:
 *   DB_URI="mongodb+srv://..." node backend/scripts-tools/check-legacy-data.js
 *
 * Safety guarantees:
 *   - Never performs any write, update, insert, or delete operation.
 *   - Never prints DB_URI or any secret environment variable values.
 */
const path = require('path');
const mongoose = require(path.join(__dirname, '..', 'node_modules', 'mongoose'));

function isHiddenByShipmentBlocklist(name) {
  if (!name || typeof name !== 'string') return true;
  const lower = name.toLowerCase();
  return lower.includes('bosta') || name.includes('بوسطة');
}

function docContainsNeedle(value, needle) {
  if (value == null) return false;
  if (typeof value === 'string') return value.includes(needle);
  if (Array.isArray(value)) return value.some(item => docContainsNeedle(item, needle));
  if (typeof value === 'object') {
    if (value instanceof Date || value._bsontype) return false;
    return Object.values(value).some(v => docContainsNeedle(v, needle));
  }
  return false;
}

async function run() {
  const uri = process.env.DB_URI;
  if (!uri) {
    console.error('ERROR: DB_URI environment variable is required. Example:');
    console.error('  DB_URI="mongodb+srv://..." node backend/scripts-tools/check-legacy-data.js');
    process.exit(1);
  }

  // (f) Check R2 & Cloudinary env var presence (names/booleans ONLY — never print values)
  const r2Keys = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME', 'R2_PUBLIC_URL'];
  const cloudinaryKeys = ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'];
  const r2Status = Object.fromEntries(r2Keys.map(k => [k, Boolean(process.env[k])]));
  const cloudinaryStatus = Object.fromEntries(cloudinaryKeys.map(k => [k, Boolean(process.env[k])]));
  const isR2Ready = Boolean(
    process.env.R2_ACCOUNT_ID &&
    process.env.R2_ACCESS_KEY_ID &&
    process.env.R2_SECRET_ACCESS_KEY &&
    process.env.R2_BUCKET_NAME
  );

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  const db = mongoose.connection.db;

  try {
    // (a) Orders with legacy Bosta data
    const ordersCol = db.collection('orders');
    const bostaOrderQuery = {
      $or: [
        { bostaTrackingNumber: { $exists: true, $nin: [null, ''] } },
        { bostaDeliveryId: { $exists: true, $nin: [null, ''] } },
        { carrier: { $regex: /bosta/i } }
      ]
    };
    const bostaOrdersCount = await ordersCol.countDocuments(bostaOrderQuery);
    const bostaOrderSamples = await ordersCol
      .find(bostaOrderQuery, { projection: { orderId: 1, carrier: 1, _id: 0 } })
      .limit(5)
      .toArray();

    // (b) Shipping docs with any bosta* fields set
    const shippingCol = db.collection('shippings');
    const bostaShippingQuery = {
      $or: [
        { bostaCityId: { $exists: true, $nin: [null, ''] } },
        { 'zones.bostaZoneId': { $exists: true, $nin: [null, ''] } },
        { 'zones.bostaDistrictId': { $exists: true, $nin: [null, ''] } },
        { 'zones.bostaAvailable': { $exists: true } }
      ]
    };
    const bostaShippingCount = await shippingCol.countDocuments(bostaShippingQuery);

    // (c) All carrier names in settings.shipping_options & shipment.html blocklist impact
    const settingsCol = db.collection('settings');
    const shippingOptionsDoc = await settingsCol.findOne({ key: 'shipping_options' });
    const carrierList = Array.isArray(shippingOptionsDoc?.value)
      ? shippingOptionsDoc.value.map(o => (o && o.name ? String(o.name) : '(unnamed)'))
      : [];
    const hiddenByBlocklist = carrierList.filter(isHiddenByShipmentBlocklist);
    const visibleAfterBlocklist = carrierList.filter(name => !isHiddenByShipmentBlocklist(name));

    // (d) Settings documents named bosta_config (or matching /bosta/i)
    const bostaSettingsDocs = await settingsCol
      .find({ $or: [{ key: 'bosta_config' }, { key: { $regex: /bosta/i } }] }, { projection: { key: 1, _id: 0 } })
      .toArray();

    // (e) References to "/assets/collections" across products, collections, giftcollections, settings
    const needle = '/assets/collections';
    const assetCollectionsToScan = ['products', 'collections', 'giftcollections', 'settings'];
    const collectionAssetHits = {};
    for (const colName of assetCollectionsToScan) {
      const docs = await db.collection(colName).find({}).toArray();
      const matched = docs.filter(d => docContainsNeedle(d, needle));
      collectionAssetHits[colName] = {
        count: matched.length,
        samples: matched.slice(0, 5).map(d => d.name || d.key || String(d._id))
      };
    }

    const report = {
      databaseName: db.databaseName,
      a_bostaOrders: {
        count: bostaOrdersCount,
        sampleOrderIds: bostaOrderSamples.map(o => o.orderId || '(no orderId)')
      },
      b_bostaShippingDocs: {
        count: bostaShippingCount
      },
      c_shippingOptionsCarriers: {
        all: carrierList,
        visibleInShipmentPage: visibleAfterBlocklist,
        hiddenByBostaBlocklist: hiddenByBlocklist
      },
      d_bostaSettingsKeys: bostaSettingsDocs.map(d => d.key),
      e_assetsCollectionsReferences: collectionAssetHits,
      f_storageEnvVarsPresent: {
        r2Ready: isR2Ready,
        r2: r2Status,
        cloudinary: cloudinaryStatus
      }
    };

    console.log(JSON.stringify(report, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

run().catch(err => {
  console.error('Audit script failed:', err.message);
  process.exit(1);
});
