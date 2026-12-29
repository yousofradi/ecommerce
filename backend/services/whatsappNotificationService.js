/**
 * WhatsApp Notification Service — builds customer/merchant order messages,
 * prepares invoice/screenshot PNG media, and sends via Evolution API.
 */
const Setting = require('../models/Setting');
const { generateInvoiceInnerHtml } = require('../utils/invoice');
const { getImageAsPngBase64 } = require('../utils/imageHelper');
const { ensureOrderTrackingLink, shortenUrl } = require('./trackingService');

const FALLBACK_MERCHANT_PHONE = '201039317393';
const RENDER_API_URL = 'https://sundura-invoice-api.onrender.com/api/render';

function formatWaNumber(raw) {
  if (!raw) return '';
  let clean = String(raw).replace(/\D/g, '').replace(/^0+/, '');
  if (!clean) return '';
  if (!clean.startsWith('20')) clean = '20' + clean;
  return clean;
}

async function sendWaMessage(cleanBaseUrl, instance, apikey, targetNumber, messageText, mediaBase64, orderId, hasTransferScreenshot) {
  const waPayload = {
    number: targetNumber,
    delay: 1,
    linkPreview: false,
    mentionsEveryOne: false
  };

  let finalWaUrl;
  if (mediaBase64 && typeof mediaBase64 === 'string' && mediaBase64.trim()) {
    finalWaUrl = `${cleanBaseUrl}/message/sendMedia/${instance}`;
    waPayload.mediatype = 'image';
    waPayload.mediaType = 'image';
    waPayload.mimetype = 'image/png';
    waPayload.caption = messageText;
    waPayload.media = mediaBase64.replace(/\s/g, '');
    waPayload.fileName = `${hasTransferScreenshot ? 'screenshot' : 'invoice'}-${orderId || 'order'}.png`;
  } else {
    finalWaUrl = `${cleanBaseUrl}/message/sendText/${instance}`;
    waPayload.text = messageText;
  }

  const res = await fetch(finalWaUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': apikey
    },
    body: JSON.stringify(waPayload),
    signal: AbortSignal.timeout(15000)
  });

  const rawText = await res.text();
  let json = null;
  try {
    json = JSON.parse(rawText);
  } catch (e) { }

  // Fallback: If sendMedia failed but NOT because number is missing from WhatsApp, retry with sendText
  if (!res.ok && mediaBase64) {
    const isNoWa = res.status === 400 && (rawText.includes('"exists":false') || rawText.includes('"exists": false'));
    if (!isNoWa) {
      console.warn(`[WhatsApp] sendMedia failed (${res.status}): ${rawText} — trying sendText fallback for ${targetNumber}...`);
      try {
        const textRes = await fetch(`${cleanBaseUrl}/message/sendText/${instance}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'apikey': apikey },
          body: JSON.stringify({ number: targetNumber, delay: 1, text: messageText }),
          signal: AbortSignal.timeout(15000)
        });
        const textRaw = await textRes.text();
        let textJson = null;
        try { textJson = JSON.parse(textRaw); } catch (e) { }
        if (textRes.ok) {
          return { ok: true, status: textRes.status, json: textJson, text: textRaw };
        }
      } catch (textErr) {
        console.warn('[WhatsApp] sendText fallback error:', textErr.message);
      }
    }
  }

  return { ok: res.ok, status: res.status, json, text: rawText };
}

function buildCustomerMessage(event, data, settings, brandName, remainingText, hasTransferScreenshot, trackingLink = '') {
  const trackingLine = trackingLink ? `\n\nتتبع حالة طلبك:\n${trackingLink}` : '';

  if (event === 'order.created') {
    if (hasTransferScreenshot) {
      return `مرحباً ${data.customer.name}

رقم الطلب: ${data.orderId}
إجمالي المبلغ: ${data.totalPrice} EGP
جاري مراجعة الطلب وهنبعتلك الفاتورة اول ميتأكد${trackingLine}

شكراً لثقتك بنا ♡`;
    }

    const normPayment = (data.paymentMethod || '')
      .toLowerCase()
      .replace(/[أإآ]/g, 'ا');

    const selectedPaymentMethod = (settings.paymentMethods || []).find(m => {
      const normLabel = (m.label || '').toLowerCase().replace(/[أإآ]/g, 'ا');
      const normId = (m.id || '').toLowerCase();
      return m.label === data.paymentMethod ||
        m.id === data.paymentMethod ||
        (normPayment.includes('فودافون') && (normLabel.includes('فودافون') || normId.includes('vodafone'))) ||
        (normPayment.includes('vodafone') && (normLabel.includes('فودافون') || normId.includes('vodafone'))) ||
        (normPayment.includes('انستا') && (normLabel.includes('انستا') || normId.includes('insta'))) ||
        (normPayment.includes('insta') && (normLabel.includes('انستا') || normId.includes('insta')));
    });
    const paymentNumber = selectedPaymentMethod ? selectedPaymentMethod.number : '';
    const accountHolder = selectedPaymentMethod ? (selectedPaymentMethod.accountHolder || selectedPaymentMethod.recipientName || '') : '';

    return `مرحباً ${data.customer.name}

رقم الطلب: ${data.orderId}
إجمالي المبلغ: ${data.totalPrice} EGP
طريقة الدفع: ${data.paymentMethod}${paymentNumber ? `\nرقم الدفع: ${paymentNumber}` : ''}${accountHolder ? `\nب اسم : ${accountHolder}` : ''}

${settings.paymentNotes || ''}${trackingLine}

شكراً لثقتك بنا ♡`;
  }

  if (event === 'order.cancelled') {
    return `مرحباً ${data.customer.name}

تم إلغاء طلبك رقم: ${data.orderId}
إجمالي الطلب: ${data.totalPrice} EGP${Number(data.paidAmount) > 0 ? `\nالمبلغ المدفوع: ${data.paidAmount} EGP` : ''}${trackingLine}

إذا كان لديك أي استفسار تواصل معنا في أي وقت.`;
  }

  return `شكراً لشرائك من متجر ${brandName} ♡

رقم الأوردر : ${data.orderId} 
اسم العميل : ${data.customer.name} 
المبلغ الاجمالي : ${data.totalPrice} EGP
تم الدفع : ${data.paidAmount || 0} EGP
${remainingText}${trackingLine}

شكراً لثقتك بنا ♡`;
}

function buildOwnerMessage(event, data, remainingText, shortLink, confirmationText, hasTransferScreenshot) {
  let ownerMessage;
  if (event === 'order.created') {
    const transferDetails = hasTransferScreenshot ? [
      data.transferNumber ? `رقم التحويل: ${data.transferNumber}` : '',
      data.transferNotes ? `ملاحظات التحويل: ${data.transferNotes}` : ''
    ].filter(Boolean).join('\n') : '';

    ownerMessage = `${hasTransferScreenshot ? '📸 الطلب مرفق به اسكرين التحويل' : '🔔 طلب جديد'}
رقم الطلب: ${data.orderId}
اسم العميل: ${data.customer.name}
اجمالي الطلب: EGP ${data.totalPrice}${data.customer.notes ? `\nملاحظات: ${data.customer.notes}` : ''}${transferDetails ? `\n${transferDetails}` : ''}

رابط واتساب:
${shortLink}`;
    if (confirmationText) ownerMessage += confirmationText;
  } else if (event === 'order.paid') {
    ownerMessage = `✅ تم تأكيد الدفع 

رقم الطلب: ${data.orderId}
اسم العميل: ${data.customer.name}
اجمالي الطلب: EGP ${data.totalPrice}
${remainingText}

رابط واتساب للعميل:
${shortLink}`;
    if (confirmationText) ownerMessage += confirmationText;
  } else if (event === 'order.cancelled') {
    ownerMessage = `❌ تم إلغاء الطلب

رقم الطلب: ${data.orderId}
اسم العميل: ${data.customer.name}
اجمالي الطلب: EGP ${data.totalPrice}${Number(data.paidAmount) > 0 ? `\nالمبلغ المدفوع: EGP ${data.paidAmount}` : ''}

رابط واتساب للعميل:
${shortLink}`;
    if (confirmationText) ownerMessage += confirmationText;
  } else {
    ownerMessage = `إشعار طلب: ${event}\nرقم الطلب: ${data.orderId}\nالعميل: ${data.customer.name}`;
    if (confirmationText) ownerMessage += confirmationText;
  }
  return ownerMessage;
}

async function sendWhatsAppNotifications(event, data, customerDeliveryStatus, hasTransferScreenshot) {
  let cachedInvoiceMedia = null;
  let triedInvoiceGeneration = false;
  let cachedScreenshotMedia = null;
  let triedScreenshotGeneration = false;
  let fallbackSentToMerchant = false;

  try {
    const waConfigSetting = await Setting.findOne({ key: 'whatsapp_configs' });
    const globalSettings = await Setting.findOne({ key: 'sundura_global_settings' });
    const settings = globalSettings ? globalSettings.value : {};
    const brandName = settings.storeNameAr || settings.storeName || 'متجرنا';

    if (!waConfigSetting || !Array.isArray(waConfigSetting.value)) {
      return customerDeliveryStatus;
    }

    const configs = waConfigSetting.value;

    // Cache invoice media generation across configs (for order.paid)
    const getInvoiceMedia = async () => {
      if (triedInvoiceGeneration) return cachedInvoiceMedia;
      triedInvoiceGeneration = true;
      if (event !== 'order.paid') return null;
      try {
        const innerHtml = await generateInvoiceInnerHtml(data, settings, { includeImages: true });
        const fullHtml = `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
<meta charset="UTF-8">
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@500;600&display=swap" rel="stylesheet">
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 500px;
    background: #ffffff;
    font-family: 'Cairo', Arial, sans-serif !important;
    font-weight: 500;
    display: inline-block;
  }
  h1, h2, h3, h4, th, strong, b, .notes-title, .footer, .grand, .green, .red, .label-column { font-weight: 600 !important; }
  .invoice {
    width: 500px;
    margin: 0;
    direction: rtl;
    padding: 10px 5px;
    height: fit-content;
  }
  .customer-table { width: 100%; border-collapse: collapse; border: 1px solid #000; margin-bottom: 7px; }
  .customer-table td { border: 1px solid #000; font-size: 10px; font-weight: 600; text-align: center; padding: 4px; }
  .label-column { width: 25%; }
  .value-column { width: 75%; }
  .order-section { border: 1px solid #000; }
  .items-table { width: 100%; border-collapse: collapse; }
  .items-table thead { background: #f5ede0; }
  .items-table th, .items-table td { padding: 6px 6px; font-weight: 600; font-size: 12px; text-align: center; border-bottom: 1px solid #a6a5a5; }
  .items-table td:first-child, .items-table th:first-child { text-align: right; }
  .summary { background: #f5ede0; padding: 1px 6px; }
  .row { display: flex; justify-content: space-between; font-size: 13px; margin: 2px; }
  .grand { border-top: 2px solid #4a2c0a; font-weight: 700; margin-top: 4px; padding-top: 4px; }
  .paid-box { background: #e8f5ed; padding: 1px 6px; }
  .green { color: #1a7a45; font-weight: 700; }
  .red { color: #b84a20; font-weight: 700; }
  .notes-section { padding: 4px 6px; font-size: 11px; background: #f5ede0; }
  .notes-title { font-weight: 700; color: #b84a20; text-decoration: underline; padding-bottom: 2px; }
  .footer { background: #4a2c0a; color: #fff; text-align: center; padding: 7px; font-weight: 700; font-size: 13px; }
</style>
</head>
<body>${innerHtml}</body>
</html>`;

        const renderRes = await fetch(RENDER_API_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            html: fullHtml,
            width: 500,
            height: 200,
            fullPage: true,
            omitBackground: true,
            selector: '.invoice',
            deviceScaleFactor: 2
          }),
          signal: AbortSignal.timeout(30000)
        });

        if (renderRes.ok) {
          const buffer = await renderRes.arrayBuffer();
          cachedInvoiceMedia = Buffer.from(buffer).toString('base64');
        } else {
          const errorData = await renderRes.text();
          console.warn('[WhatsApp] Render API Rendering failed:', errorData);
        }
      } catch (err) {
        console.error('[WhatsApp] Image generation error:', err.message);
      }
      return cachedInvoiceMedia;
    };

    // Cache screenshot media preparation across configs (when transferScreenshot is present)
    const getScreenshotMedia = async () => {
      if (triedScreenshotGeneration) return cachedScreenshotMedia;
      triedScreenshotGeneration = true;
      if (!hasTransferScreenshot) return null;

      try {
        const screenshotUrl = String(data.transferScreenshot).trim();
        if (screenshotUrl) {
          cachedScreenshotMedia = await getImageAsPngBase64(screenshotUrl);
        }
      } catch (err) {
        console.error('[WhatsApp] Screenshot media preparation error:', err.message);
      }
      return cachedScreenshotMedia;
    };

    // Calculate amounts (unchanged business logic)
    const baseRemaining = (data.totalPrice || 0) - (data.paidAmount || 0);
    let codFee = 0;
    if (baseRemaining > 0) {
      codFee = Math.max(10, Math.ceil((baseRemaining * 0.01) / 5) * 5);
    }
    const displayRemaining = baseRemaining > 0 ? (baseRemaining + codFee) : 0;
    const remainingText = baseRemaining > 0 ? `الدفع عند الاستلام : ${displayRemaining} EGP` : `مدفوع بالكامل`;

    // Ensure order has a secure short tracking link (generated once and cached on Order)
    let trackingLink = '';
    try {
      const trackingInfo = await ensureOrderTrackingLink(data, settings);
      trackingLink = trackingInfo.trackingShortUrl || trackingInfo.trackingUrl || '';
      if (data && typeof data === 'object') {
        if (trackingInfo.trackingToken) data.trackingToken = trackingInfo.trackingToken;
        if (trackingLink) data.trackingShortUrl = trackingLink;
      }
    } catch (trackErr) {
      console.warn('[WhatsApp] Tracking link generation failed:', trackErr.message);
    }

    const customerMessage = buildCustomerMessage(event, data, settings, brandName, remainingText, hasTransferScreenshot, trackingLink);

    // Generate & shorten WhatsApp Link for the customer
    const cleanCustomerPhone = formatWaNumber(data.customer?.phone);
    const whatsappLink = `https://api.whatsapp.com/send?phone=${cleanCustomerPhone}&text=${encodeURIComponent(customerMessage)}`;
    const shortLink = await shortenUrl(whatsappLink);

    // ── Phase 1: Send to Customer if configured ──
    const customerConfigs = configs.filter(conf => {
      const triggers = Array.isArray(conf.triggers) ? conf.triggers : (conf.trigger ? [conf.trigger] : []);
      const isActive = conf.isActive !== false;
      return isActive && triggers.includes(event) && conf.baseUrl && conf.instance && conf.apikey && conf.recipientType === 'customer';
    });

    if (customerConfigs.length > 0) {
      customerDeliveryStatus.attempted = true;
      const customerConf = customerConfigs[0];
      let cleanBaseUrl = customerConf.baseUrl.trim().replace(/\/+$/, '');
      if (!cleanBaseUrl.startsWith('http')) cleanBaseUrl = `https://${cleanBaseUrl}`;

      const customerMedia = (event === 'order.paid')
        ? await getInvoiceMedia()
        : null;
      const primaryPhone = formatWaNumber(data.customer?.phone);
      const secondPhone = formatWaNumber(data.customer?.secondPhone);

      let sentSuccess = false;
      let successPhone = '';

      if (primaryPhone) {
        try {
          const res1 = await sendWaMessage(cleanBaseUrl, customerConf.instance, customerConf.apikey, primaryPhone, customerMessage, customerMedia, data.orderId, hasTransferScreenshot);
          if (res1.ok) {
            sentSuccess = true;
            successPhone = primaryPhone;
          } else {
            console.warn(`[WhatsApp] Primary phone ${primaryPhone} failed (${res1.status}):`, res1.text);
          }
        } catch (err) {
          console.warn(`[WhatsApp] Primary phone network failed:`, err.message);
        }
      }

      if (!sentSuccess && secondPhone && secondPhone !== primaryPhone) {
        try {
          const res2 = await sendWaMessage(cleanBaseUrl, customerConf.instance, customerConf.apikey, secondPhone, customerMessage, customerMedia, data.orderId, hasTransferScreenshot);
          if (res2.ok) {
            sentSuccess = true;
            successPhone = secondPhone;
          } else {
            console.warn(`[WhatsApp] Secondary phone ${secondPhone} failed (${res2.status}):`, res2.text);
          }
        } catch (err) {
          console.warn(`[WhatsApp] Secondary phone network failed:`, err.message);
        }
      }

      const cleanOrderId = String(data.orderId || '').replace(/^(?:order|ord)[-_]?/i, '').trim();
      const customerName = data.customer?.name || '';

      if (sentSuccess) {
        customerDeliveryStatus.sent = true;
        customerDeliveryStatus.phone = successPhone;
        if (event === 'order.paid') {
          customerDeliveryStatus.statusText = `✅ تم إرسال الفاتورة للعميل `;
        } else if (event === 'order.cancelled') {
          customerDeliveryStatus.statusText = `✅ تم إرسال إشعار إلغاء الطلب للعميل `;
        } else if (hasTransferScreenshot) {
          customerDeliveryStatus.statusText = `✅ تم إرسال رسالة جاري مراجعة الدفع للعميل `;
        } else {
          customerDeliveryStatus.statusText = `✅ تم إرسال تأكيد الطلب للعميل `;
        }
      } else {
        customerDeliveryStatus.sent = false;
        const failLabel = hasTransferScreenshot
          ? 'رسالة التحويل'
          : (event === 'order.paid' ? 'الفاتورة' : 'تفاصيل الطلب');
        customerDeliveryStatus.statusText = `⚠️ تعذر إرسال ${failLabel} للعميل : ${customerName}\nرقم الاوردر : ${cleanOrderId} (أرقام العميل ليس عليها واتساب)`;

        const fallbackMedia = (event === 'order.paid')
          ? await getInvoiceMedia()
          : (hasTransferScreenshot ? await getScreenshotMedia() : null);
        const fallbackNotice = `${customerDeliveryStatus.statusText}\n\n`;
        const transferDetails = hasTransferScreenshot ? [
          data.transferNumber ? `رقم التحويل: ${data.transferNumber}` : '',
          data.transferNotes ? `ملاحظات التحويل: ${data.transferNotes}` : ''
        ].filter(Boolean).join('\n') : '';

        const fallbackOldMessage = (event === 'order.paid'
          ? `✅ تم تأكيد الدفع 

رقم الطلب: ${data.orderId}
اسم العميل: ${data.customer.name}
اجمالي الطلب: EGP ${data.totalPrice}
${remainingText}

رابط واتساب للعميل:
${shortLink}`
          : `${hasTransferScreenshot ? '📸 الطلب مرفق به اسكرين التحويل' : '🔔 طلب جديد'}
رقم الطلب: ${data.orderId}
اسم العميل: ${data.customer.name}
اجمالي الطلب: EGP ${data.totalPrice}${data.customer.notes ? `\nملاحظات: ${data.customer.notes}` : ''}${transferDetails ? `\n${transferDetails}` : ''}

رابط واتساب:
${shortLink}`);

        const fallbackMessage = fallbackNotice + fallbackOldMessage;

        try {
          const resFallback = await sendWaMessage(cleanBaseUrl, customerConf.instance, customerConf.apikey, FALLBACK_MERCHANT_PHONE, fallbackMessage, fallbackMedia, data.orderId, hasTransferScreenshot);
          if (resFallback.ok) {
            fallbackSentToMerchant = true;
          } else {
            console.error(`[WhatsApp] Fallback to merchant failed (${resFallback.status}):`, resFallback.text);
          }
        } catch (err) {
          console.error(`[WhatsApp] Fallback to merchant network failed:`, err.message);
        }
      }
    }

    // ── Phase 2: Send Merchant WhatsApp Notifications ──
    const confirmationText = customerDeliveryStatus.statusText ? `\n\n${customerDeliveryStatus.statusText}` : '';
    const ownerMessage = buildOwnerMessage(event, data, remainingText, shortLink, confirmationText, hasTransferScreenshot);

    const merchantConfigs = configs.filter(conf => {
      const triggers = Array.isArray(conf.triggers) ? conf.triggers : (conf.trigger ? [conf.trigger] : []);
      const isActive = conf.isActive !== false;
      return isActive && triggers.includes(event) && conf.baseUrl && conf.instance && conf.apikey && conf.recipientType !== 'customer' && conf.number;
    });

    for (const conf of merchantConfigs) {
      const cleanNumber = formatWaNumber(conf.number);
      if (!cleanNumber) continue;

      if (cleanNumber === FALLBACK_MERCHANT_PHONE && fallbackSentToMerchant) {
        continue;
      }

      let cleanBaseUrl = conf.baseUrl.trim().replace(/\/+$/, '');
      if (!cleanBaseUrl.startsWith('http')) cleanBaseUrl = `https://${cleanBaseUrl}`;

      const shouldSendInvoiceToMerchant = (!customerDeliveryStatus.sent && event === 'order.paid');
      let merchantMedia = null;
      if (shouldSendInvoiceToMerchant) {
        merchantMedia = await getInvoiceMedia();
      } else if (hasTransferScreenshot) {
        merchantMedia = await getScreenshotMedia();
      }

      try {
        const resOwner = await sendWaMessage(cleanBaseUrl, conf.instance, conf.apikey, cleanNumber, ownerMessage, merchantMedia, data.orderId, hasTransferScreenshot);
        if (!resOwner.ok) {
          console.error(`[WhatsApp] Merchant message failed (${resOwner.status}):`, resOwner.text);
        }
      } catch (err) {
        console.error(`[WhatsApp] Network failed for merchant ${cleanNumber}:`, err.message);
      }
    }
  } catch (waErr) {
    console.error('[WhatsApp] System error:', waErr.message);
  }

  return customerDeliveryStatus;
}

module.exports = {
  formatWaNumber,
  sendWaMessage,
  buildCustomerMessage,
  buildOwnerMessage,
  sendWhatsAppNotifications
};
