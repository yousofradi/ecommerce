#!/usr/bin/env node
/**
 * Staging Database Anonymizer & Notification Sandbox Script.
 *
 * Usage:
 *   CONFIRM_STAGING=true DB_URI="mongodb+srv://.../sundura_staging" node backend/scripts-tools/anonymize-staging.js
 *
 * Hard safety guards (BOTH must pass before any write occurs):
 *   1. CONFIRM_STAGING environment variable must equal "true".
 *   2. Connected MongoDB database name must contain "staging" (case-insensitive).
 *
 * Actions performed on the staging database:
 *   - Replaces customer phone / secondPhone numbers in orders, abandonedcarts, and customers with synthetic 01099XXXXXX numbers.
 *   - Deactivates all HTTP webhooks (webhooks.active = false).
 *   - Deactivates all WhatsApp configs (settings.whatsapp_configs[].isActive = false).
 */
const path = require('path');
const mongoose = require(path.join(__dirname, '..', 'node_modules', 'mongoose'));

function fakePhone(index) {
  return '01099' + String(100000 + (index % 899999));
}

async function run() {
  if (process.env.CONFIRM_STAGING !== 'true') {
    console.error('REFUSED: Set CONFIRM_STAGING=true to confirm you intend to modify a staging database.');
    process.exit(1);
  }

  const uri = process.env.DB_URI;
  if (!uri) {
    console.error('REFUSED: DB_URI environment variable is required.');
    process.exit(1);
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  const db = mongoose.connection.db;

  try {
    const dbName = String(db.databaseName || '');
    if (!dbName.toLowerCase().includes('staging')) {
      console.error(`REFUSED: Connected database "${dbName}" does not contain "staging" in its name. Aborting with zero writes.`);
      process.exit(1);
    }

    let orderPhoneUpdates = 0;
    let cartPhoneUpdates = 0;
    let customerPhoneUpdates = 0;

    // 1. Anonymize orders customer phone numbers
    const orders = await db.collection('orders').find({}, { projection: { _id: 1, customer: 1 } }).toArray();
    for (let i = 0; i < orders.length; i++) {
      const o = orders[i];
      if (!o.customer) continue;
      const setFields = { 'customer.phone': fakePhone(i + 1) };
      if (o.customer.secondPhone) {
        setFields['customer.secondPhone'] = fakePhone(i + 500001);
      }
      await db.collection('orders').updateOne({ _id: o._id }, { $set: setFields });
      orderPhoneUpdates++;
    }

    // 2. Anonymize abandoned carts phone numbers
    const carts = await db.collection('abandonedcarts').find({}, { projection: { _id: 1, customer: 1 } }).toArray();
    for (let i = 0; i < carts.length; i++) {
      const c = carts[i];
      if (!c.customer || !c.customer.phone) continue;
      await db.collection('abandonedcarts').updateOne(
        { _id: c._id },
        { $set: { 'customer.phone': fakePhone(i + 200001) } }
      );
      cartPhoneUpdates++;
    }

    // 3. Anonymize standalone customers collection (if present)
    const customers = await db.collection('customers').find({}, { projection: { _id: 1, phone: 1 } }).toArray();
    for (let i = 0; i < customers.length; i++) {
      const c = customers[i];
      if (!c.phone) continue;
      await db.collection('customers').updateOne(
        { _id: c._id },
        { $set: { phone: fakePhone(i + 400001) } }
      );
      customerPhoneUpdates++;
    }

    // 4. Disable all outbound HTTP webhooks
    const webhookRes = await db.collection('webhooks').updateMany({}, { $set: { active: false } });

    // 5. Disable all WhatsApp notification configs
    const waDoc = await db.collection('settings').findOne({ key: 'whatsapp_configs' });
    let waDisabledCount = 0;
    if (waDoc && Array.isArray(waDoc.value)) {
      const disabledConfigs = waDoc.value.map(cfg => ({ ...cfg, isActive: false }));
      await db.collection('settings').updateOne(
        { _id: waDoc._id },
        { $set: { value: disabledConfigs } }
      );
      waDisabledCount = disabledConfigs.length;
    }

    console.log(JSON.stringify({
      databaseName: dbName,
      orderPhoneUpdates,
      cartPhoneUpdates,
      customerPhoneUpdates,
      webhooksDisabled: webhookRes.modifiedCount,
      whatsappConfigsDisabled: waDisabledCount
    }, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

run().catch(err => {
  console.error('Staging anonymization failed:', err.message);
  process.exit(1);
});
