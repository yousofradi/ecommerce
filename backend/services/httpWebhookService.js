/**
 * HTTP Webhook Dispatcher Service — builds JSON payloads and POSTs
 * to all active registered Webhook endpoints for a given event.
 */
const Webhook = require('../models/Webhook');
const cityMap = require('../utils/cityMap');

function buildWebhookPayload(event, data, customerDeliveryStatus) {
  const subamount = (data.totalPrice || 0) - (data.shippingFee || 0);

  const products = (data.items || []).map(item => ({
    "name": item.name,
    "count": item.quantity,
    "price": item.quantity ? (item.finalPrice / item.quantity) : item.finalPrice,
    "value option": (item.selectedOptions || []).map(o => o.label).join(' / ') || ""
  }));

  const rawPayload = {
    "Order ID": data.orderId,
    "Name": data.customer?.name || "",
    "Phone": data.customer?.phone || "",
    "Second Phone": data.customer?.secondPhone || "",
    "Address": data.customer?.address || "",
    "Gov-ar": data.customer?.government || "",
    "Gov-en": cityMap[data.customer?.government] || data.customer?.government || "",
    "notes": data.customer?.notes || "",
    "subamount": subamount,
    "shipment-amount": data.shippingFee || 0,
    "total amount": data.totalPrice || 0,
    "paid amount": data.paidAmount || 0,
    "remaining amount": (data.totalPrice || 0) - (data.paidAmount || 0),
    "status": data.status || "",
    "products": products,
    "Month": new Date().toLocaleString('en-US', { month: 'long' }),
    "month_number": new Date().getMonth() + 1,
    "Transfer Screenshot": data.transferScreenshot || "",
    "Transfer Number": data.transferNumber || "",
    "Tracking Link": data.trackingShortUrl || "",
    "Customer Notified": customerDeliveryStatus.sent ? "نعم" : (customerDeliveryStatus.attempted ? "لا" : "غير مفعل"),
    "Customer Notification Status": customerDeliveryStatus.statusText || (customerDeliveryStatus.attempted ? "تعذر الإرسال" : "غير مفعل"),
    "Customer Phone Contacted": customerDeliveryStatus.phone || "",
    "customer_notified": customerDeliveryStatus.sent,
    "customer_notification_type": customerDeliveryStatus.label || "",
    "customer_notification_status": customerDeliveryStatus.statusText || ""
  };

  return JSON.stringify({
    event,
    timestamp: new Date().toISOString(),
    data: rawPayload
  });
}

async function dispatchHttpWebhooks(event, data, customerDeliveryStatus) {
  const webhooks = await Webhook.find({ active: true, events: event });
  if (webhooks.length === 0) return;

  const payload = buildWebhookPayload(event, data, customerDeliveryStatus);

  const promises = webhooks.map(wh => {
    return fetch(wh.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      signal: AbortSignal.timeout(5000)
    }).catch(err => {
      console.error(`Failed to send webhook to ${wh.url}:`, err.message);
    });
  });

  await Promise.all(promises);
}

module.exports = {
  buildWebhookPayload,
  dispatchHttpWebhooks
};
