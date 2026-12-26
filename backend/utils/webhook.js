/**
 * Webhook utility — orchestrates WhatsApp notifications and HTTP webhook delivery.
 * Fire-and-forget: logs errors but never blocks the response.
 */
const { sendWhatsAppNotifications } = require('../services/whatsappNotificationService');
const { dispatchHttpWebhooks } = require('../services/httpWebhookService');

async function sendWebhook(event, data, options = {}) {
  try {
    const skipHttp = options.whatsappOnly === true;
    const skipWa = options.webhookOnly === true;

    const hasTransferScreenshot = !!(data && data.transferScreenshot && typeof data.transferScreenshot === 'string' && data.transferScreenshot.trim());
    const messageLabel = (event === 'order.paid')
      ? 'الفاتورة'
      : (event === 'order.cancelled'
        ? 'إشعار إلغاء الطلب'
        : (hasTransferScreenshot ? 'رسالة التحويل' : 'تفاصيل الطلب'));

    const customerDeliveryStatus = {
      attempted: false,
      sent: false,
      phone: '',
      label: messageLabel,
      statusText: ''
    };

    // Phase 1 & 2: WhatsApp customer + merchant notifications (determines customer delivery status)
    if (!skipWa) {
      await sendWhatsAppNotifications(event, data, customerDeliveryStatus, hasTransferScreenshot);
    }

    // Phase 3: HTTP Webhook notifications (includes customer delivery status)
    if (!skipHttp) {
      await dispatchHttpWebhooks(event, data, customerDeliveryStatus);
    }
  } catch (err) {
    console.error('Webhook system error:', err.message);
  }
}

module.exports = sendWebhook;
